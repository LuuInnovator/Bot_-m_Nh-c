const {
  ChannelType,
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const {
  setGuildHub,
  getGuildHub,
  registerTempChannel,
  getTempChannel,
  getGuildTempChannels,
  setTempChannelOwner,
  removeTempChannel,
  getAllTempChannelIds,
  getUserRoomPreset,
  updateUserRoomPreset,
} = require('../utils/storage');
const { buildTempVoicePanel } = require('./tempVoicePanel');

// Chống spam nút Gõ cửa xin vào (30 giây / lần)
const knockCooldowns = new Map();

async function cleanupOrphanedTempChannels(client) {
  const channelIds = getAllTempChannelIds();
  for (const channelId of channelIds) {
    const channel = client.channels.cache.get(channelId);
    if (!channel) {
      removeTempChannel(channelId);
      continue;
    }
    const nonBotMembers = channel.members.filter((m) => !m.user.bot);
    if (nonBotMembers.size === 0) {
      await channel.delete('Dọn dẹp phòng thoại tạm thời trống').catch(() => {});
      removeTempChannel(channelId);
    }
  }
}

// Khóa kênh văn bản chứa bảng điều khiển: chỉ cho bấm nút, cấm nhắn tin/thả cảm xúc/tạo thread
async function lockInterfaceChannel(guild, textChannel) {
  if (!textChannel || !textChannel.permissionOverwrites) return;

  await textChannel.permissionOverwrites
    .edit(guild.roles.everyone, {
      ViewChannel: true,
      ReadMessageHistory: true,
      SendMessages: false,
      SendMessagesInThreads: false,
      CreatePublicThreads: false,
      CreatePrivateThreads: false,
      AddReactions: false,
      UseApplicationCommands: false,
    })
    .catch(() => {});

  if (guild.members.me) {
    await textChannel.permissionOverwrites
      .edit(guild.members.me.id, {
        ViewChannel: true,
        SendMessages: true,
        EmbedLinks: true,
        ReadMessageHistory: true,
        ManageMessages: true,
      })
      .catch(() => {});
  }
}

async function handleTempVoiceCommand({ guild, member, channel, reply }, commandName) {
  if (commandName === 'phongthoai') {
    const hub = getGuildHub(guild.id);
    return reply(buildTempVoicePanel(hub?.hubChannelId || null));
  }

  if (commandName === 'thietlapthoai') {
    if (!member.permissions.has(PermissionFlagsBits.ManageChannels)) {
      return reply('Bạn cần quyền **Quản lý kênh (Manage Channels)** để thiết lập hệ thống tạo thoại.');
    }

    const botMember = guild.members.me;
    if (
      !botMember.permissions.has([
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.ManageRoles,
        PermissionFlagsBits.MoveMembers,
      ])
    ) {
      return reply(
        'Bot đang thiếu quyền **Quản lý kênh**, **Quản lý vai trò** hoặc **Di chuyển thành viên**. Vui lòng cấp đủ quyền cho bot.'
      );
    }

    // Tái sử dụng kênh gốc nếu đã tồn tại để tránh tạo trùng lặp
    const existingHub = getGuildHub(guild.id);
    let hubChannelId = existingHub?.hubChannelId;
    const existingVoice = hubChannelId ? guild.channels.cache.get(hubChannelId) : null;

    if (!existingVoice) {
      const category = await guild.channels.create({
        name: '🎙️ KÊNH THOẠI TẠM THỜI',
        type: ChannelType.GuildCategory,
      });

      const hubChannel = await guild.channels.create({
        name: '➕ Tạo Phòng Thoại',
        type: ChannelType.GuildVoice,
        parent: category.id,
      });

      hubChannelId = hubChannel.id;
      setGuildHub(guild.id, category.id, hubChannel.id);
    }

    // Tự động khóa kênh văn bản hiện tại thành kênh chỉ dùng bảng điều khiển
    await lockInterfaceChannel(guild, channel);

    return reply(buildTempVoicePanel(hubChannelId));
  }
}

async function handleTempVoiceStateUpdate(oldState, newState) {
  const guild = newState.guild || oldState.guild;
  if (!guild) return;

  // 1. Khi người dùng tham gia kênh gốc "➕ Tạo Phòng Thoại"
  if (newState.channelId && !newState.member?.user?.bot) {
    const hub = getGuildHub(guild.id);
    if (hub && newState.channelId === hub.hubChannelId) {
      try {
        const displayName = newState.member.displayName || newState.member.user.username;
        const preset = getUserRoomPreset(newState.member.id);

        const roomName = preset.name || `🔊 Phòng của ${displayName}`;
        const userLimit = typeof preset.limit === 'number' ? preset.limit : 0;
        const maxBitrate = guild.maximumBitrate || 96000;
        const bitrate = preset.bitrate ? Math.min(preset.bitrate, maxBitrate) : undefined;

        const parentCategory = guild.channels.cache.get(hub.categoryId)
          ? hub.categoryId
          : newState.channel?.parentId || null;

        const channelOptions = {
          name: roomName,
          type: ChannelType.GuildVoice,
          parent: parentCategory,
          userLimit,
          permissionOverwrites: [
            {
              id: newState.member.id,
              allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.Connect,
                PermissionFlagsBits.Speak,
                PermissionFlagsBits.ManageChannels,
                PermissionFlagsBits.MoveMembers,
              ],
            },
          ],
        };
        if (bitrate) {
          channelOptions.bitrate = bitrate;
        }

        const createdChannel = await guild.channels.create(channelOptions);
        registerTempChannel(createdChannel.id, guild.id, newState.member.id);

        try {
          await newState.member.voice.setChannel(createdChannel);
        } catch (_) {
          removeTempChannel(createdChannel.id);
          await createdChannel.delete().catch(() => {});
          return;
        }
      } catch (err) {
        console.error('Lỗi tạo phòng thoại tạm thời:', err.message);
      }
    }
  }

  // 2. Khi người dùng rời khỏi phòng thoại tạm thời -> tự xóa nếu trống
  if (oldState.channelId && oldState.channelId !== newState.channelId) {
    const tempInfo = getTempChannel(oldState.channelId);
    if (tempInfo) {
      const leftChannel = guild.channels.cache.get(oldState.channelId);
      if (!leftChannel) {
        removeTempChannel(oldState.channelId);
        return;
      }

      const nonBotMembers = leftChannel.members.filter((m) => !m.user.bot);
      if (nonBotMembers.size === 0) {
        removeTempChannel(oldState.channelId);
        await leftChannel.delete('Phòng thoại tạm thời không còn thành viên').catch(() => {});
      }
    }
  }
}

function validateTempVoiceAccess(guild, member, requireOwner = true) {
  const hub = getGuildHub(guild.id);
  const hubMention = hub?.hubChannelId ? `<#${hub.hubChannelId}>` : '**➕ Tạo Phòng Thoại**';

  const voiceChannel = member?.voice?.channel;
  if (!voiceChannel) {
    return {
      error: `Bạn cần bấm vào kênh ${hubMention} để tạo phòng thoại riêng trước khi sử dụng bảng điều khiển này.`,
    };
  }

  const tempInfo = getTempChannel(voiceChannel.id);
  if (!tempInfo) {
    return {
      error: `Kênh thoại bạn đang đứng không phải là phòng thoại tạm thời. Hãy vào ${hubMention} để tạo phòng của bạn.`,
    };
  }

  if (requireOwner && tempInfo.ownerId !== member.id) {
    return {
      error: `Chỉ chủ phòng hiện tại (<@${tempInfo.ownerId}>) mới có thể chỉnh sửa phòng này.`,
    };
  }

  return { voiceChannel, tempInfo };
}

// Gửi thông báo Gõ cửa xin vào phòng tới chủ phòng
async function sendKnockRequest(interaction, voiceChannel, tempInfo) {
  const requester = interaction.member;

  const userOverwrite = voiceChannel.permissionOverwrites.cache.get(requester.id);
  if (userOverwrite?.deny.has(PermissionFlagsBits.Connect)) {
    return {
      ok: false,
      message: '⛔ Bạn đã bị chủ phòng chặn khỏi phòng thoại này.',
    };
  }

  const cdKey = `${requester.id}_${voiceChannel.id}`;
  const now = Date.now();
  if (knockCooldowns.has(cdKey) && now - knockCooldowns.get(cdKey) < 30_000) {
    return {
      ok: false,
      message: '⏳ Bạn vừa gửi yêu cầu xin vào phòng này rồi. Vui lòng chờ 30 giây.',
    };
  }
  knockCooldowns.set(cdKey, now);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`tv_knock_allow_${voiceChannel.id}_${requester.id}`)
      .setLabel('Cho vào phòng')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`tv_knock_deny_${voiceChannel.id}_${requester.id}`)
      .setLabel('Từ chối')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Danger)
  );

  await voiceChannel.send({
    content: `🚪 <@${tempInfo.ownerId}> ơi, ${requester} đang **gõ cửa xin vào phòng** **${voiceChannel.name}**!`,
    components: [row],
  });

  return {
    ok: true,
    message: `🚪 Đã gửi tiếng gõ cửa tới chủ phòng **${voiceChannel.name}** (<@${tempInfo.ownerId}>). Vui lòng chờ duyệt!`,
  };
}

async function handleTempVoiceButton(interaction) {
  const { guild, member, customId } = interaction;

  // Xử lý nút Duyệt / Từ chối gõ cửa xin vào phòng
  if (customId.startsWith('tv_knock_allow_') || customId.startsWith('tv_knock_deny_')) {
    const isAllow = customId.startsWith('tv_knock_allow_');
    const parts = customId.split('_');
    const roomId = parts[3];
    const targetUserId = parts[4];

    const tempInfo = getTempChannel(roomId);
    if (!tempInfo) {
      return interaction.update({ content: 'Phòng thoại này đã đóng.', components: [] });
    }

    if (tempInfo.ownerId !== member.id) {
      return interaction.reply({
        content: `Chỉ chủ phòng (<@${tempInfo.ownerId}>) mới có thể duyệt yêu cầu này.`,
        ephemeral: true,
      });
    }

    const voiceChannel = guild.channels.cache.get(roomId);
    if (!voiceChannel) {
      return interaction.update({ content: 'Phòng thoại không còn tồn tại.', components: [] });
    }

    if (!isAllow) {
      return interaction.update({
        content: `❌ Chủ phòng đã từ chối yêu cầu xin vào phòng của <@${targetUserId}>.`,
        components: [],
      });
    }

    await voiceChannel.permissionOverwrites.edit(targetUserId, {
      ViewChannel: true,
      Connect: true,
      Speak: true,
    });

    const targetMember = await guild.members.fetch(targetUserId).catch(() => null);
    if (targetMember?.voice?.channel) {
      await targetMember.voice.setChannel(voiceChannel).catch(() => {});
    }

    return interaction.update({
      content: `✅ Đã duyệt cho <@${targetUserId}> vào phòng **${voiceChannel.name}**!`,
      components: [],
    });
  }

  // Nút Gõ cửa xin vào phòng
  if (customId === 'tv_knock') {
    if (member.voice?.channel && getTempChannel(member.voice.channel.id)) {
      return interaction.reply({
        content: 'Bạn đang ở trong một phòng thoại tạm thời rồi.',
        ephemeral: true,
      });
    }

    const activeRecords = getGuildTempChannels(guild.id);
    const activeChannels = activeRecords
      .map((rec) => ({
        channel: guild.channels.cache.get(rec.channelId),
        info: rec,
      }))
      .filter((item) => Boolean(item.channel));

    if (activeChannels.length === 0) {
      return interaction.reply({
        content: 'Hiện chưa có phòng thoại tạm thời nào đang mở trong server.',
        ephemeral: true,
      });
    }

    if (activeChannels.length === 1) {
      const result = await sendKnockRequest(
        interaction,
        activeChannels[0].channel,
        activeChannels[0].info
      );
      return interaction.reply({ content: result.message, ephemeral: true });
    }

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('tv_sel_knock_room')
      .setPlaceholder('Chọn phòng thoại bạn muốn gõ cửa xin vào...')
      .addOptions(
        activeChannels.slice(0, 25).map(({ channel, info }) => ({
          label: channel.name.slice(0, 100),
          description: `Hiện có ${channel.members.size} người trong phòng`,
          value: `${channel.id}_${info.ownerId}`,
        }))
      );

    return interaction.reply({
      content: '🚪 Chọn phòng thoại muốn xin vào bên dưới:',
      components: [new ActionRowBuilder().addComponents(selectMenu)],
      ephemeral: true,
    });
  }

  // Nút Nhận chủ phòng
  if (customId === 'tv_claim') {
    const check = validateTempVoiceAccess(guild, member, false);
    if (check.error) {
      return interaction.reply({ content: check.error, ephemeral: true });
    }

    const { voiceChannel, tempInfo } = check;
    if (tempInfo.ownerId === member.id) {
      return interaction.reply({
        content: '👑 Bạn đang là chủ phòng thoại này rồi.',
        ephemeral: true,
      });
    }

    if (voiceChannel.members.has(tempInfo.ownerId)) {
      return interaction.reply({
        content: `Chủ phòng hiện tại (<@${tempInfo.ownerId}>) vẫn đang ở trong phòng nên chưa thể nhận quyền.`,
        ephemeral: true,
      });
    }

    setTempChannelOwner(voiceChannel.id, member.id);
    await voiceChannel.permissionOverwrites
      .edit(member.id, {
        ViewChannel: true,
        Connect: true,
        Speak: true,
        ManageChannels: true,
        MoveMembers: true,
      })
      .catch(() => {});

    return interaction.reply({
      content: `👑 ${member} đã trở thành **chủ phòng mới** của **${voiceChannel.name}**!`,
      ephemeral: true,
    });
  }

  // Tất cả các nút chỉnh sửa phòng đều bắt buộc người dùng đã tạo/vào phòng và là chủ phòng
  const check = validateTempVoiceAccess(guild, member, true);
  if (check.error) {
    return interaction.reply({ content: check.error, ephemeral: true });
  }
  const { voiceChannel } = check;

  if (customId === 'tv_name') {
    const modal = new ModalBuilder()
      .setCustomId('tv_modal_name')
      .setTitle('Đổi Tên Phòng Thoại');

    const nameInput = new TextInputBuilder()
      .setCustomId('room_name')
      .setLabel('Nhập tên phòng mới (tự lưu cho lần sau)')
      .setPlaceholder('Ví dụ: 🔊 Phòng Leo Rank')
      .setStyle(TextInputStyle.Short)
      .setMaxLength(50)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(nameInput));
    return interaction.showModal(modal);
  }

  if (customId === 'tv_limit') {
    const modal = new ModalBuilder()
      .setCustomId('tv_modal_limit')
      .setTitle('Giới Hạn Số Người Trong Phòng');

    const limitInput = new TextInputBuilder()
      .setCustomId('room_limit')
      .setLabel('Nhập số người tối đa (0 = không giới hạn, 1-99)')
      .setPlaceholder(`Hiện tại: ${voiceChannel.userLimit || 'Không giới hạn'}`)
      .setStyle(TextInputStyle.Short)
      .setMaxLength(2)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(limitInput));
    return interaction.showModal(modal);
  }

  if (customId === 'tv_bitrate') {
    const maxKbps = Math.floor((guild.maximumBitrate || 96000) / 1000);
    const options = [
      { label: '64 kbps (Tiêu chuẩn)', value: '64000' },
      { label: '96 kbps (Cao - Khuyên dùng nghe nhạc)', value: '96000' },
      { label: '128 kbps (Yêu cầu Server Boost cấp 1+)', value: '128000' },
      { label: '256 kbps (Yêu cầu Server Boost cấp 2+)', value: '256000' },
      { label: '384 kbps (Yêu cầu Server Boost cấp 3)', value: '384000' },
    ].filter((opt) => Number(opt.value) <= maxKbps * 1000);

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('tv_sel_bitrate')
      .setPlaceholder(`Chọn chất lượng âm thanh (Tối đa server: ${maxKbps} kbps)`)
      .addOptions(options);

    return interaction.reply({
      content: '🎧 Chọn chất lượng âm thanh (Bitrate) cho phòng thoại của bạn:',
      components: [new ActionRowBuilder().addComponents(selectMenu)],
      ephemeral: true,
    });
  }

  if (customId === 'tv_invite') {
    const invite = await voiceChannel
      .createInvite({ maxAge: 3600, maxUses: 10, unique: true })
      .catch(() => null);

    if (!invite) {
      return interaction.reply({
        content: 'Không thể tạo link mời vào phòng lúc này (thiếu quyền Create Invite).',
        ephemeral: true,
      });
    }

    return interaction.reply({
      content: `📩 Link mời trực tiếp vào phòng **${voiceChannel.name}** (hiệu lực 1 giờ):\n${invite.url}`,
      ephemeral: true,
    });
  }

  if (customId === 'tv_privacy') {
    const everyoneOverwrite = voiceChannel.permissionOverwrites.cache.get(guild.roles.everyone.id);
    const isCurrentlyLocked = everyoneOverwrite?.deny.has(PermissionFlagsBits.Connect) || false;

    await voiceChannel.permissionOverwrites.edit(guild.roles.everyone, {
      Connect: isCurrentlyLocked ? null : false,
    });

    return interaction.reply({
      content: isCurrentlyLocked
        ? '🔓 Đã **mở khóa** phòng thoại. Mọi người có thể tham gia bình thường.'
        : '🔒 Đã **khóa** phòng thoại. Người ngoài phải bấm **Gõ cửa xin vào** hoặc được bạn bấm **Tin cậy** mới vào được.',
      ephemeral: true,
    });
  }

  if (customId === 'tv_hide') {
    const everyoneOverwrite = voiceChannel.permissionOverwrites.cache.get(guild.roles.everyone.id);
    const isCurrentlyHidden = everyoneOverwrite?.deny.has(PermissionFlagsBits.ViewChannel) || false;

    await voiceChannel.permissionOverwrites.edit(guild.roles.everyone, {
      ViewChannel: isCurrentlyHidden ? null : false,
    });

    return interaction.reply({
      content: isCurrentlyHidden
        ? '👁️ Đã **hiển thị** phòng thoại với mọi người.'
        : '🙈 Đã **ẩn** phòng thoại khỏi danh sách kênh của người lạ.',
      ephemeral: true,
    });
  }

  const selectMenuConfigs = {
    tv_trust: {
      id: 'tv_sel_trust',
      placeholder: 'Chọn thành viên được phép vào phòng kể cả khi khóa...',
    },
    tv_untrust: {
      id: 'tv_sel_untrust',
      placeholder: 'Chọn thành viên muốn gỡ quyền tin cậy...',
    },
    tv_kick: {
      id: 'tv_sel_kick',
      placeholder: 'Chọn thành viên muốn đuổi khỏi phòng thoại...',
    },
    tv_block: {
      id: 'tv_sel_block',
      placeholder: 'Chọn thành viên muốn chặn khỏi phòng thoại...',
    },
    tv_unblock: {
      id: 'tv_sel_unblock',
      placeholder: 'Chọn thành viên muốn bỏ chặn...',
    },
    tv_transfer: {
      id: 'tv_sel_transfer',
      placeholder: 'Chọn thành viên để chuyển quyền chủ phòng...',
    },
  };

  if (selectMenuConfigs[customId]) {
    const cfg = selectMenuConfigs[customId];
    const userSelect = new UserSelectMenuBuilder()
      .setCustomId(cfg.id)
      .setPlaceholder(cfg.placeholder)
      .setMinValues(1)
      .setMaxValues(1);

    return interaction.reply({
      content: 'Chọn một thành viên bên dưới:',
      components: [new ActionRowBuilder().addComponents(userSelect)],
      ephemeral: true,
    });
  }

  if (customId === 'tv_delete') {
    await interaction.reply({
      content: '🗑️ Đang xóa phòng thoại tạm thời...',
      ephemeral: true,
    });
    removeTempChannel(voiceChannel.id);
    await voiceChannel.delete('Chủ phòng bấm nút xóa phòng').catch(() => {});
  }
}

async function handleTempVoiceModal(interaction) {
  const { guild, member, customId } = interaction;
  const check = validateTempVoiceAccess(guild, member, true);
  if (check.error) {
    return interaction.reply({ content: check.error, ephemeral: true });
  }
  const { voiceChannel } = check;

  if (customId === 'tv_modal_name') {
    const newName = interaction.fields.getTextInputValue('room_name').trim();
    await voiceChannel.setName(newName);
    updateUserRoomPreset(member.id, { name: newName });
    return interaction.reply({
      content: `✏️ Đã đổi tên phòng thoại thành **${newName}** *(đã lưu mặc định cho lần tạo phòng sau)*.`,
      ephemeral: true,
    });
  }

  if (customId === 'tv_modal_limit') {
    const rawLimit = interaction.fields.getTextInputValue('room_limit').trim();
    const limit = Number(rawLimit);
    if (Number.isNaN(limit) || limit < 0 || limit > 99) {
      return interaction.reply({
        content: 'Vui lòng nhập số hợp lệ từ `0` (không giới hạn) đến `99`.',
        ephemeral: true,
      });
    }

    await voiceChannel.setUserLimit(limit);
    updateUserRoomPreset(member.id, { limit });
    return interaction.reply({
      content:
        limit === 0
          ? '👥 Đã gỡ bỏ giới hạn số người trong phòng *(đã lưu cho lần sau)*.'
          : `👥 Đã đặt giới hạn tối đa **${limit} người** trong phòng *(đã lưu cho lần sau)*.`,
      ephemeral: true,
    });
  }
}

async function handleTempVoiceSelectMenu(interaction) {
  const { guild, member, customId, values } = interaction;

  if (customId === 'tv_sel_knock_room') {
    const [roomId, ownerId] = values[0].split('_');
    const voiceChannel = guild.channels.cache.get(roomId);
    if (!voiceChannel) {
      return interaction.update({ content: 'Phòng thoại này không còn tồn tại.', components: [] });
    }
    const result = await sendKnockRequest(interaction, voiceChannel, { ownerId });
    return interaction.update({ content: result.message, components: [] });
  }

  const check = validateTempVoiceAccess(guild, member, true);
  if (check.error) {
    return interaction.update({ content: check.error, components: [] });
  }
  const { voiceChannel } = check;

  if (customId === 'tv_sel_bitrate') {
    const bitrate = Number(values[0]);
    await voiceChannel.setBitrate(bitrate);
    updateUserRoomPreset(member.id, { bitrate });
    return interaction.update({
      content: `🎧 Đã đặt chất lượng âm thanh phòng thành **${bitrate / 1000} kbps** *(đã lưu cho lần sau)*.`,
      components: [],
    });
  }

  const targetUserId = values[0];
  if (targetUserId === member.id) {
    return interaction.update({
      content: 'Bạn không thể thực hiện thao tác này lên chính mình.',
      components: [],
    });
  }

  const targetMember = await guild.members.fetch(targetUserId).catch(() => null);
  if (!targetMember) {
    return interaction.update({
      content: 'Không tìm thấy thành viên này trong server.',
      components: [],
    });
  }

  switch (customId) {
    case 'tv_sel_trust': {
      await voiceChannel.permissionOverwrites.edit(targetUserId, {
        ViewChannel: true,
        Connect: true,
        Speak: true,
      });
      return interaction.update({
        content: `✅ Đã thêm ${targetMember} vào danh sách **Tin cậy** của phòng.`,
        components: [],
      });
    }

    case 'tv_sel_untrust': {
      await voiceChannel.permissionOverwrites.delete(targetUserId).catch(() => {});
      return interaction.update({
        content: `🚫 Đã gỡ quyền **Tin cậy** của ${targetMember}.`,
        components: [],
      });
    }

    case 'tv_sel_kick': {
      if (targetMember.voice?.channelId === voiceChannel.id) {
        await targetMember.voice.disconnect('Bị chủ phòng thoại mời ra ngoài').catch(() => {});
        return interaction.update({
          content: `👢 Đã đuổi ${targetMember} khỏi phòng thoại.`,
          components: [],
        });
      }
      return interaction.update({
        content: `${targetMember} hiện không ở trong phòng thoại này.`,
        components: [],
      });
    }

    case 'tv_sel_block': {
      await voiceChannel.permissionOverwrites.edit(targetUserId, {
        ViewChannel: false,
        Connect: false,
      });
      if (targetMember.voice?.channelId === voiceChannel.id) {
        await targetMember.voice.disconnect('Bị chủ phòng thoại chặn').catch(() => {});
      }
      return interaction.update({
        content: `⛔ Đã **chặn** ${targetMember} khỏi phòng thoại này.`,
        components: [],
      });
    }

    case 'tv_sel_unblock': {
      await voiceChannel.permissionOverwrites.delete(targetUserId).catch(() => {});
      return interaction.update({
        content: `🔓 Đã **bỏ chặn** cho ${targetMember}.`,
        components: [],
      });
    }

    case 'tv_sel_transfer': {
      if (targetMember.voice?.channelId !== voiceChannel.id) {
        return interaction.update({
          content: `${targetMember} cần phải đang ở trong phòng thoại này thì bạn mới chuyển quyền được.`,
          components: [],
        });
      }

      setTempChannelOwner(voiceChannel.id, targetUserId);
      await voiceChannel.permissionOverwrites.delete(member.id).catch(() => {});
      await voiceChannel.permissionOverwrites.edit(targetUserId, {
        ViewChannel: true,
        Connect: true,
        Speak: true,
        ManageChannels: true,
        MoveMembers: true,
      });

      return interaction.update({
        content: `🤝 Đã chuyển quyền chủ phòng thoại cho ${targetMember}.`,
        components: [],
      });
    }

    default:
      break;
  }
}

module.exports = {
  cleanupOrphanedTempChannels,
  handleTempVoiceCommand,
  handleTempVoiceStateUpdate,
  handleTempVoiceButton,
  handleTempVoiceModal,
  handleTempVoiceSelectMenu,
};