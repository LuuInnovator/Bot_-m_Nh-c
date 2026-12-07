const {
  EmbedBuilder,
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  StringSelectMenuBuilder,
  PermissionFlagsBits,
} = require('discord.js');
const { AudioPlayerStatus } = require('@discordjs/voice');
const {
  guildStates,
  AUDIO_FILTERS,
  getGuildState,
  formatDuration,
  cleanupGuild,
  playNext,
  ensureVoiceConnection,
} = require('./musicState');
const {
  resolveInput,
  searchTopYouTube,
  fetchLyrics,
} = require('./musicResolvers');
const {
  buildMusicControlPanel,
  buildQueueEmbed,
  syncMusicControlPanel,
} = require('./musicPanel');
const {
  getMusicGuildSettings,
  updateMusicGuildSettings,
  getUserPlaylists,
  saveUserPlaylist,
  deleteUserPlaylist,
} = require('../utils/storage');

const PREFIX = process.env.COMMAND_PREFIX || '!';

// Lưu tạm kết quả tìm kiếm 5 bài để người dùng chọn từ menu
const pendingSearches = new Map();

// Kiểm tra quyền DJ / Chủ phòng nhạc
function hasDjPrivilege(guild, member, state) {
  if (!member) return false;
  if (member.permissions.has(PermissionFlagsBits.ManageChannels)) return true;
  if (state.sessionOwnerId && state.sessionOwnerId === member.id) return true;
  return member.roles.cache.some((r) => r.name.toLowerCase() === 'dj');
}

// Xử lý Vote Skip khi phòng có >= 3 thành viên
function evaluateSkipPermission(guild, member, state) {
  const settings = getMusicGuildSettings(guild.id);
  const botChannelId = state.connection?.joinConfig?.channelId;
  const voiceChannel = botChannelId ? guild.channels.cache.get(botChannelId) : null;
  const listeners = voiceChannel ? voiceChannel.members.filter((m) => !m.user.bot) : null;

  if (
    !settings.voteSkipEnabled ||
    !listeners ||
    listeners.size < 3 ||
    hasDjPrivilege(guild, member, state)
  ) {
    return { allowed: true };
  }

  state.skipVotes.add(member.id);
  // Xóa phiếu của người đã rời khỏi phòng
  for (const voterId of state.skipVotes) {
    if (!listeners.has(voterId)) {
      state.skipVotes.delete(voterId);
    }
  }

  const required = Math.ceil(listeners.size / 2);
  const currentVotes = state.skipVotes.size;

  if (currentVotes >= required) {
    return { allowed: true };
  }

  return {
    allowed: false,
    message: `🗳️ Đã ghi nhận phiếu bỏ qua của bạn (**${currentVotes}/${required}** phiếu cần thiết để qua bài).`,
  };
}

// Áp dụng bộ lọc FFmpeg ngay lập tức
async function applyAudioFilter(guild, filterKey) {
  const state = getGuildState(guild.id);
  if (!AUDIO_FILTERS[filterKey]) return false;

  state.filterMode = filterKey;

  if (state.current && state.connection) {
    const songToRestart = state.current;
    state.current = null; // Tránh bị nhân đôi nếu đang bật chế độ lặp
    state.queue.unshift(songToRestart);
    state.player.stop();
  } else {
    await syncMusicControlPanel(guild);
  }
  return true;
}

async function enqueueAndPlay(guild, member, channel, query, replyFn) {
  const state = getGuildState(guild.id);
  const connection = await ensureVoiceConnection(guild, member);
  if (!connection) {
    return replyFn('Bạn cần vào một kênh thoại (Voice Channel) trước khi dùng lệnh này.');
  }

  state.textChannel = channel;

  let resolved;
  try {
    resolved = await resolveInput(query, member.user);
  } catch (err) {
    return replyFn(`Không thể tìm hoặc tải nhạc: \`${err.message}\``);
  }

  const { playlistTitle, songs } = resolved;
  const wasIdle = !state.current && state.player.state.status === AudioPlayerStatus.Idle;

  state.queue.push(...songs);

  if (playlistTitle) {
    await replyFn(
      `📑 Đã nạp **${songs.length} bài hát** từ danh sách **${playlistTitle}** vào hàng đợi!`
    );
    if (wasIdle) {
      await playNext(guild);
    } else {
      await syncControlPanelSafe(guild);
    }
    return;
  }

  const song = songs[0];
  if (wasIdle) {
    await replyFn(`🎶 Đã tìm thấy: **${song.title}**`);
    await playNext(guild);
  } else {
    await syncControlPanelSafe(guild);
    const embed = new EmbedBuilder()
      .setTitle('Đã thêm vào hàng đợi')
      .setDescription(`**[${song.title}](${song.url})**`)
      .addFields(
        { name: 'Thời lượng', value: formatDuration(song.duration), inline: true },
        { name: 'Vị trí trong hàng đợi', value: `#${state.queue.length}`, inline: true }
      )
      .setColor(0x5865f2);
    if (song.thumbnail) embed.setThumbnail(song.thumbnail);
    return replyFn({ embeds: [embed] });
  }
}

async function syncControlPanelSafe(guild) {
  await syncMusicControlPanel(guild).catch(() => {});
}

async function handleMusicCommand({ guild, member, channel, reply }, commandName, args) {
  const state = getGuildState(guild.id);

  switch (commandName) {
    case 'bangdieukhien': {
      state.textChannel = channel;
      const sentMsg = await reply(buildMusicControlPanel(guild));
      if (sentMsg) {
        state.panelMessage = sentMsg;
      }
      return sentMsg;
    }

    case 'phat': {
      const query = args.join(' ').trim();
      if (!query) {
        return reply('Vui lòng nhập tên bài hát, link YouTube hoặc Spotify.');
      }
      return enqueueAndPlay(guild, member, channel, query, reply);
    }

    case 'timnhac': {
      const keyword = args.join(' ').trim();
      if (!keyword) {
        return reply('Vui lòng nhập từ khóa tên bài hát cần tìm.');
      }

      if (!member?.voice?.channel) {
        return reply('Bạn cần vào một kênh thoại (Voice Channel) trước khi tìm nhạc.');
      }

      let results;
      try {
        results = await searchTopYouTube(keyword, 5);
      } catch (err) {
        return reply(`Không tìm thấy kết quả phù hợp: \`${err.message}\``);
      }

      pendingSearches.set(member.id, { results, channelId: channel.id });

      const selectMenu = new StringSelectMenuBuilder()
        .setCustomId('music_sel_search')
        .setPlaceholder('Chọn 1 trong 5 kết quả bên dưới để phát...')
        .addOptions(
          results.map((item, idx) => ({
            label: `${idx + 1}. ${item.title}`.slice(0, 100),
            description: `${item.channel} • Thời lượng: ${formatDuration(item.duration)}`.slice(0, 100),
            value: String(idx),
          }))
        );

      return reply({
        content: `🔍 Kết quả tìm kiếm cho **${keyword}**:`,
        components: [new ActionRowBuilder().addComponents(selectMenu)],
      });
    }

    case 'tamdung': {
      if (state.player.state.status === AudioPlayerStatus.Playing) {
        state.player.pause();
        await syncControlPanelSafe(guild);
        return reply('⏸️ Đã tạm dừng phát nhạc.');
      }
      return reply('Hiện không có bài hát nào đang phát.');
    }

    case 'tieptuc': {
      if (state.player.state.status === AudioPlayerStatus.Paused) {
        state.player.unpause();
        await syncControlPanelSafe(guild);
        return reply('▶️ Đã tiếp tục phát nhạc.');
      }
      return reply('Nhạc hiện không ở trạng thái tạm dừng.');
    }

    case 'boqua': {
      if (!state.current) {
        return reply('Không có bài hát nào để bỏ qua.');
      }

      const check = evaluateSkipPermission(guild, member, state);
      if (!check.allowed) {
        return reply(check.message);
      }

      if (state.loopMode === 'bai') state.loopMode = 'tat';
      state.player.stop();
      return reply('⏭️ Đã bỏ qua bài hát hiện tại.');
    }

    case 'dung': {
      if (!state.connection) {
        return reply('Bot hiện không ở trong kênh thoại nào.');
      }

      const settings = getMusicGuildSettings(guild.id);
      const botChannelId = state.connection.joinConfig.channelId;
      const vc = guild.channels.cache.get(botChannelId);
      const listeners = vc ? vc.members.filter((m) => !m.user.bot).size : 0;

      if (settings.voteSkipEnabled && listeners >= 3 && !hasDjPrivilege(guild, member, state)) {
        return reply(
          `🛡️ Phòng đang có **${listeners} người nghe**. Chỉ chủ phiên nhạc (<@${state.sessionOwnerId}>), vai trò **@DJ** hoặc Quản trị viên mới có quyền dừng hẳn bot.`
        );
      }

      await cleanupGuild(guild);
      return reply('⏹️ Đã dừng phát nhạc, xóa hàng đợi và rời khỏi kênh thoại.');
    }

    case 'hangdoi': {
      if (!state.current && state.queue.length === 0) {
        return reply('Hàng đợi hiện đang trống.');
      }
      return reply({ embeds: [buildQueueEmbed(state)] });
    }

    case 'dangphat': {
      if (!state.current) {
        return reply('Hiện không có bài hát nào đang phát.');
      }
      const song = state.current;
      const loopLabels = { tat: 'Tắt', bai: 'Lặp 1 bài', danhsach: 'Lặp cả danh sách' };
      const filterInfo = AUDIO_FILTERS[state.filterMode] || AUDIO_FILTERS.tat;
      const embed = new EmbedBuilder()
        .setTitle('Thông tin bài hát đang phát')
        .setDescription(`**[${song.title}](${song.url})**`)
        .addFields(
          { name: 'Thời lượng', value: formatDuration(song.duration), inline: true },
          { name: 'Yêu cầu bởi', value: `${song.requester}`, inline: true },
          { name: 'Chế độ lặp', value: loopLabels[state.loopMode], inline: true },
          { name: 'Bộ lọc âm', value: filterInfo.label, inline: true },
          { name: 'Âm lượng', value: `${Math.round(state.volume * 100)}%`, inline: true }
        )
        .setColor(0x2ecc71);
      if (song.thumbnail) embed.setThumbnail(song.thumbnail);
      return reply({ embeds: [embed] });
    }

    case 'loibaihat': {
      if (!state.current) {
        return reply('Hiện không có bài hát nào đang phát để tra cứu lời.');
      }

      try {
        const data = await fetchLyrics(state.current.title);
        if (!data) {
          return reply(`Không tìm thấy lời bài hát cho **${state.current.title}**.`);
        }

        const clipped =
          data.lyrics.length > 3800
            ? `${data.lyrics.slice(0, 3800)}\n\n*... (đã rút gọn do quá dài)*`
            : data.lyrics;

        const embed = new EmbedBuilder()
          .setTitle(`🎤 Lời bài hát: ${data.trackName}`)
          .setDescription(clipped)
          .setFooter({ text: `Nghệ sĩ: ${data.artistName}` })
          .setColor(0x1abc9c);

        return reply({ embeds: [embed] });
      } catch (err) {
        return reply(`Không thể lấy lời bài hát: \`${err.message}\``);
      }
    }

    case 'amluong': {
      const level = Number(args[0]);
      if (Number.isNaN(level) || level < 0 || level > 100) {
        return reply('Vui lòng nhập mức âm lượng hợp lệ từ `0` đến `100`.');
      }
      state.volume = level / 100;
      if (state.currentResource?.volume) {
        state.currentResource.volume.setVolume(state.volume);
      }
      await syncControlPanelSafe(guild);
      return reply(`🔊 Đã đặt âm lượng thành **${level}%**.`);
    }

    case 'boloc': {
      const rawKey = (args[0] || '').toLowerCase().trim();
      if (!AUDIO_FILTERS[rawKey]) {
        return reply(
          'Bộ lọc không hợp lệ. Hãy chọn: `tat`, `bassboost`, `nightcore`, `slowed`, hoặc `8d`.'
        );
      }
      await applyAudioFilter(guild, rawKey);
      return reply(`🎛️ Đã chuyển bộ lọc âm thanh sang: **${AUDIO_FILTERS[rawKey].label}**.`);
    }

    case 'lap': {
      const rawMode = (args[0] || '').toLowerCase().trim();
      const modeMap = {
        tat: 'tat',
        tắt: 'tat',
        off: 'tat',
        bai: 'bai',
        bài: 'bai',
        '1': 'bai',
        song: 'bai',
        danhsach: 'danhsach',
        'danh-sach': 'danhsach',
        all: 'danhsach',
        queue: 'danhsach',
      };
      const mode = modeMap[rawMode];
      if (!mode) {
        return reply('Chế độ không hợp lệ. Hãy chọn: `tat`, `bai`, hoặc `danhsach`.');
      }
      state.loopMode = mode;
      await syncControlPanelSafe(guild);
      const messages = {
        tat: '🔁 Đã **tắt** chế độ lặp lại.',
        bai: '🔂 Đã bật chế độ **lặp lại bài hát hiện tại**.',
        danhsach: '🔁 Đã bật chế độ **lặp lại toàn bộ hàng đợi**.',
      };
      return reply(messages[mode]);
    }

    case 'tudongphat': {
      state.autoplay = !state.autoplay;
      await syncControlPanelSafe(guild);
      return reply(
        state.autoplay
          ? '♾️ Đã **BẬT** chế độ tự động phát nhạc tương tự khi hết hàng đợi.'
          : '♾️ Đã **TẮT** chế độ tự động phát.'
      );
    }

    case 'xaotron': {
      if (state.queue.length < 2) {
        return reply('Cần ít nhất 2 bài hát trong hàng đợi để xáo trộn.');
      }
      for (let i = state.queue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [state.queue[i], state.queue[j]] = [state.queue[j], state.queue[i]];
      }
      await syncControlPanelSafe(guild);
      return reply(`🔀 Đã xáo trộn **${state.queue.length}** bài hát trong hàng đợi.`);
    }

    case 'xoa': {
      const index = Number(args[0]);
      if (Number.isNaN(index) || index < 1 || index > state.queue.length) {
        return reply(`Số thứ tự không hợp lệ. Hiện có \`${state.queue.length}\` bài trong hàng đợi.`);
      }
      const [removed] = state.queue.splice(index - 1, 1);
      await syncControlPanelSafe(guild);
      return reply(`🗑️ Đã xóa **${removed.title}** khỏi hàng đợi.`);
    }

    case 'luuplaylist': {
      const name = args.join(' ').trim();
      if (!name) {
        return reply('Vui lòng nhập tên playlist muốn lưu (ví dụ: `/luuplaylist nhacchill`).');
      }
      const songsToSave = [];
      if (state.current) songsToSave.push(state.current);
      songsToSave.push(...state.queue);

      if (songsToSave.length === 0) {
        return reply('Hiện không có bài hát nào đang phát hoặc trong hàng đợi để lưu.');
      }

      saveUserPlaylist(member.id, name, songsToSave);
      return reply(
        `💾 Đã lưu **${songsToSave.length} bài hát** vào playlist cá nhân **${name}**! Dùng \`/moplaylist ${name}\` để phát lại bất cứ lúc nào.`
      );
    }

    case 'moplaylist': {
      const name = args.join(' ').trim();
      if (!name) {
        return reply('Vui lòng nhập tên playlist đã lưu.');
      }
      const userPls = getUserPlaylists(member.id);
      const found = userPls[name.toLowerCase()];
      if (!found || !found.songs?.length) {
        return reply(`Không tìm thấy playlist nào có tên **${name}**. Dùng \`/dsplaylist\` để kiểm tra.`);
      }

      const connection = await ensureVoiceConnection(guild, member);
      if (!connection) {
        return reply('Bạn cần vào một kênh thoại (Voice Channel) trước khi mở playlist.');
      }

      state.textChannel = channel;
      const wasIdle = !state.current && state.player.state.status === AudioPlayerStatus.Idle;

      const hydratedList = found.songs.map((s) => ({
        ...s,
        requester: member.user,
      }));
      state.queue.push(...hydratedList);

      await reply(
        `📂 Đã nạp **${hydratedList.length} bài hát** từ playlist cá nhân **${found.displayName}** vào hàng đợi!`
      );

      if (wasIdle) {
        await playNext(guild);
      } else {
        await syncControlPanelSafe(guild);
      }
      return;
    }

    case 'dsplaylist': {
      const userPls = getUserPlaylists(member.id);
      const keys = Object.keys(userPls);
      if (keys.length === 0) {
        return reply('Bạn chưa lưu playlist cá nhân nào. Hãy phát nhạc rồi dùng `/luuplaylist <tên>`.');
      }

      const lines = keys.map(
        (k, idx) => `\`${idx + 1}.\` **${userPls[k].displayName}** (${userPls[k].songs.length} bài)`
      );
      const embed = new EmbedBuilder()
        .setTitle(`📂 Playlist cá nhân của ${member.displayName}`)
        .setDescription(lines.join('\n'))
        .setFooter({ text: 'Dùng /moplaylist <tên> để phát hoặc /xoaplaylist <tên> để xóa' })
        .setColor(0x9b59b6);
      return reply({ embeds: [embed] });
    }

    case 'xoaplaylist': {
      const name = args.join(' ').trim();
      if (!name) {
        return reply('Vui lòng nhập tên playlist cần xóa.');
      }
      const deleted = deleteUserPlaylist(member.id, name);
      if (!deleted) {
        return reply(`Không tìm thấy playlist **${name}** trong danh sách của bạn.`);
      }
      return reply(`🗑️ Đã xóa playlist cá nhân **${name}**.`);
    }

    case 'kenhnhac': {
      if (!member.permissions.has(PermissionFlagsBits.ManageChannels)) {
        return reply('Bạn cần quyền **Quản lý kênh (Manage Channels)** để thiết lập kênh nhạc chuyên biệt.');
      }

      const targetChannelId = args[0] || channel.id;
      const currentSettings = getMusicGuildSettings(guild.id);

      if (currentSettings.dedicatedChannelId === targetChannelId) {
        updateMusicGuildSettings(guild.id, { dedicatedChannelId: null });
        return reply(`✅ Đã **tắt** chế độ Kênh Yêu Cầu Nhạc chuyên biệt tại <#${targetChannelId}>.`);
      }

      updateMusicGuildSettings(guild.id, { dedicatedChannelId: targetChannelId });
      const targetCh = guild.channels.cache.get(targetChannelId) || channel;
      const panelPayload = buildMusicControlPanel(guild);
      const sentPanel = await targetCh.send({
        content:
          '🎵 **Kênh Yêu Cầu Nhạc Chuyên Biệt đã được kích hoạt!**\nTại kênh này, bạn chỉ cần gõ thẳng **tên bài hát** hoặc dán link **YouTube / Spotify** mà **không cần gõ `/` hay `!`**.',
        ...panelPayload,
      });
      state.textChannel = targetCh;
      state.panelMessage = sentPanel;

      return reply(`✅ Đã đặt <#${targetChannelId}> làm **Kênh Yêu Cầu Nhạc chuyên biệt**.`);
    }

    case 'chedodj': {
      if (!member.permissions.has(PermissionFlagsBits.ManageChannels)) {
        return reply('Bạn cần quyền **Quản lý kênh (Manage Channels)** để bật/tắt chế độ bảo vệ DJ.');
      }
      const current = getMusicGuildSettings(guild.id);
      const nextVal = !current.voteSkipEnabled;
      updateMusicGuildSettings(guild.id, { voteSkipEnabled: nextVal });
      return reply(
        nextVal
          ? '🛡️ Đã **BẬT** chế độ bảo vệ DJ & Vote Skip (yêu cầu trên 50% phiếu đồng ý khi phòng có từ 3 người).'
          : '🛡️ Đã **TẮT** chế độ bảo vệ DJ & Vote Skip.'
      );
    }

    case 'trogiup': {
      const embed = new EmbedBuilder()
        .setTitle('Danh sách lệnh Bot Âm Nhạc & Phòng Thoại')
        .setDescription(`Hỗ trợ lệnh gạch chéo (\`/\`), tiền tố (\`${PREFIX}\`) và bảng nút bấm tương tác:`)
        .addFields(
          {
            name: '🎛️ Bảng điều khiển nút bấm',
            value:
              '`/bangdieukhien` (`!bdk`) — Bảng điều khiển nhạc 16 nút\n' +
              '`/thietlapthoai` (`!tlt`) — Tạo kênh thoại gốc & bảng quản lý phòng\n' +
              '`/phongthoai` (`!pt`) — Mở bảng quản lý phòng thoại tạm thời',
          },
          {
            name: '🎶 Phát nhạc & Tìm kiếm',
            value:
              '`/phat <tên/YouTube/Spotify>` • `/timnhac <từ khóa>` • `/loibaihat` • `/dangphat` • `/hangdoi`',
          },
          {
            name: '🎚️ Điều khiển & Hiệu ứng âm thanh',
            value:
              '`/tamdung` • `/tieptuc` • `/boqua` • `/dung` • `/amluong <0-100>` • `/boloc` • `/lap` • `/tudongphat` • `/xaotron` • `/xoa <vị trí>`',
          },
          {
            name: '📂 Playlist cá nhân & Quản trị',
            value:
              '`/luuplaylist <tên>` • `/moplaylist <tên>` • `/dsplaylist` • `/xoaplaylist <tên>` • `/kenhnhac` • `/chedodj`',
          }
        )
        .setColor(0x5865f2);
      return reply({ embeds: [embed] });
    }

    default:
      break;
  }
}

async function handleMusicButton(interaction) {
  const { guild, member, channel, customId } = interaction;
  const state = getGuildState(guild.id);

  if (customId === 'music_add_song') {
    if (!member?.voice?.channel) {
      return interaction.reply({
        content: 'Bạn cần vào một kênh thoại (Voice Channel) trước khi thêm bài hát.',
        ephemeral: true,
      });
    }

    const modal = new ModalBuilder()
      .setCustomId('music_modal_add')
      .setTitle('Thêm Bài Hát / Playlist');

    const songInput = new TextInputBuilder()
      .setCustomId('song_query')
      .setLabel('Tên bài hát, YouTube Playlist hoặc Spotify')
      .setPlaceholder('Nhập tên bài hát hoặc dán link YouTube / Spotify...')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(songInput));
    return interaction.showModal(modal);
  }

  if (customId === 'music_set_vol') {
    const modal = new ModalBuilder()
      .setCustomId('music_modal_vol')
      .setTitle('Điều Chỉnh Âm Lượng');

    const volInput = new TextInputBuilder()
      .setCustomId('vol_level')
      .setLabel('Nhập mức âm lượng (từ 0 đến 100)')
      .setPlaceholder(`Hiện tại: ${Math.round(state.volume * 100)}%`)
      .setStyle(TextInputStyle.Short)
      .setMaxLength(3)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(volInput));
    return interaction.showModal(modal);
  }

  if (customId === 'music_remove_song') {
    if (state.queue.length === 0) {
      return interaction.reply({
        content: 'Hàng đợi hiện đang trống, không có bài nào để xóa.',
        ephemeral: true,
      });
    }

    const modal = new ModalBuilder()
      .setCustomId('music_modal_remove')
      .setTitle('Xóa Bài Khỏi Hàng Đợi');

    const idxInput = new TextInputBuilder()
      .setCustomId('song_index')
      .setLabel('Nhập số thứ tự bài muốn xóa')
      .setPlaceholder(`Nhập số từ 1 đến ${state.queue.length}`)
      .setStyle(TextInputStyle.Short)
      .setMaxLength(3)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(idxInput));
    return interaction.showModal(modal);
  }

  if (customId === 'music_save_pl') {
    if (!state.current && state.queue.length === 0) {
      return interaction.reply({
        content: 'Hiện không có bài hát nào đang phát hoặc trong hàng đợi để lưu.',
        ephemeral: true,
      });
    }

    const modal = new ModalBuilder()
      .setCustomId('music_modal_save_pl')
      .setTitle('Lưu Playlist Cá Nhân');

    const nameInput = new TextInputBuilder()
      .setCustomId('pl_name')
      .setLabel('Đặt tên cho playlist của bạn')
      .setPlaceholder('Ví dụ: Nhạc Chill Đêm Khuya')
      .setStyle(TextInputStyle.Short)
      .setMaxLength(40)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(nameInput));
    return interaction.showModal(modal);
  }

  if (customId === 'music_filter_menu') {
    const select = new StringSelectMenuBuilder()
      .setCustomId('music_sel_filter')
      .setPlaceholder('Chọn hiệu ứng âm thanh FFmpeg...')
      .addOptions(
        Object.entries(AUDIO_FILTERS).map(([key, info]) => ({
          label: info.label,
          value: key,
          default: state.filterMode === key,
        }))
      );

    return interaction.reply({
      content: '🎛️ Chọn bộ lọc âm thanh muốn áp dụng:',
      components: [new ActionRowBuilder().addComponents(select)],
      ephemeral: true,
    });
  }

  if (customId === 'music_open_panel') {
    state.textChannel = channel;
    const sentMsg = await interaction.reply({
      ...buildMusicControlPanel(guild),
      fetchReply: true,
    });
    state.panelMessage = sentMsg;
    return;
  }

  await interaction.deferUpdate();

  const isFromMainPanel =
    state.panelMessage && interaction.message.id === state.panelMessage.id;

  switch (customId) {
    case 'music_toggle_pause': {
      if (state.player.state.status === AudioPlayerStatus.Playing) {
        state.player.pause();
        if (isFromMainPanel) await interaction.editReply(buildMusicControlPanel(guild));
        else await syncControlPanelSafe(guild);
        return interaction.followUp({ content: '⏸️ Đã tạm dừng phát nhạc.', ephemeral: true });
      }
      if (state.player.state.status === AudioPlayerStatus.Paused) {
        state.player.unpause();
        if (isFromMainPanel) await interaction.editReply(buildMusicControlPanel(guild));
        else await syncControlPanelSafe(guild);
        return interaction.followUp({ content: '▶️ Đã tiếp tục phát nhạc.', ephemeral: true });
      }
      return interaction.followUp({
        content: 'Hiện không có bài hát nào đang phát.',
        ephemeral: true,
      });
    }

    case 'music_skip': {
      if (!state.current) {
        return interaction.followUp({
          content: 'Không có bài hát nào để bỏ qua.',
          ephemeral: true,
        });
      }

      const check = evaluateSkipPermission(guild, member, state);
      if (!check.allowed) {
        return interaction.followUp({ content: check.message, ephemeral: true });
      }

      if (state.loopMode === 'bai') state.loopMode = 'tat';
      state.player.stop();
      return interaction.followUp({ content: '⏭️ Đã bỏ qua bài hát hiện tại.', ephemeral: true });
    }

    case 'music_stop': {
      if (!state.connection) {
        return interaction.followUp({
          content: 'Bot hiện không ở trong kênh thoại nào.',
          ephemeral: true,
        });
      }

      const settings = getMusicGuildSettings(guild.id);
      const botChannelId = state.connection.joinConfig.channelId;
      const vc = guild.channels.cache.get(botChannelId);
      const listeners = vc ? vc.members.filter((m) => !m.user.bot).size : 0;

      if (settings.voteSkipEnabled && listeners >= 3 && !hasDjPrivilege(guild, member, state)) {
        return interaction.followUp({
          content: `🛡️ Phòng đang có **${listeners} người nghe**. Chỉ chủ phiên nhạc (<@${state.sessionOwnerId}>), vai trò **@DJ** hoặc Quản trị viên mới có quyền dừng hẳn bot.`,
          ephemeral: true,
        });
      }

      await cleanupGuild(guild);
      if (isFromMainPanel) await interaction.editReply(buildMusicControlPanel(guild));
      return interaction.followUp({
        content: '⏹️ Đã dừng nhạc, xóa hàng đợi và rời khỏi kênh thoại.',
        ephemeral: true,
      });
    }

    case 'music_vol_down': {
      const nextVol = Math.max(0, Math.round(state.volume * 100) - 10);
      state.volume = nextVol / 100;
      if (state.currentResource?.volume) {
        state.currentResource.volume.setVolume(state.volume);
      }
      if (isFromMainPanel) await interaction.editReply(buildMusicControlPanel(guild));
      else await syncControlPanelSafe(guild);
      return interaction.followUp({
        content: `🔉 Âm lượng hiện tại: **${nextVol}%**.`,
        ephemeral: true,
      });
    }

    case 'music_vol_up': {
      const nextVol = Math.min(100, Math.round(state.volume * 100) + 10);
      state.volume = nextVol / 100;
      if (state.currentResource?.volume) {
        state.currentResource.volume.setVolume(state.volume);
      }
      if (isFromMainPanel) await interaction.editReply(buildMusicControlPanel(guild));
      else await syncControlPanelSafe(guild);
      return interaction.followUp({
        content: `🔊 Âm lượng hiện tại: **${nextVol}%**.`,
        ephemeral: true,
      });
    }

    case 'music_loop': {
      const order = ['tat', 'bai', 'danhsach'];
      const nextIdx = (order.indexOf(state.loopMode) + 1) % order.length;
      state.loopMode = order[nextIdx];

      const labels = {
        tat: '🔁 Đã **tắt** chế độ lặp lại.',
        bai: '🔂 Đã bật **lặp lại 1 bài**.',
        danhsach: '🔁 Đã bật **lặp lại toàn bộ hàng đợi**.',
      };

      if (isFromMainPanel) await interaction.editReply(buildMusicControlPanel(guild));
      else await syncControlPanelSafe(guild);
      return interaction.followUp({ content: labels[state.loopMode], ephemeral: true });
    }

    case 'music_autoplay': {
      state.autoplay = !state.autoplay;
      if (isFromMainPanel) await interaction.editReply(buildMusicControlPanel(guild));
      else await syncControlPanelSafe(guild);
      return interaction.followUp({
        content: state.autoplay
          ? '♾️ Đã **BẬT** tự động phát nhạc tương tự khi hết hàng đợi.'
          : '♾️ Đã **TẮT** tự động phát.',
        ephemeral: true,
      });
    }

    case 'music_shuffle': {
      if (state.queue.length < 2) {
        return interaction.followUp({
          content: 'Cần ít nhất 2 bài hát trong hàng đợi để xáo trộn.',
          ephemeral: true,
        });
      }
      for (let i = state.queue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [state.queue[i], state.queue[j]] = [state.queue[j], state.queue[i]];
      }
      if (isFromMainPanel) await interaction.editReply(buildMusicControlPanel(guild));
      else await syncControlPanelSafe(guild);
      return interaction.followUp({
        content: `🔀 Đã xáo trộn **${state.queue.length}** bài hát trong hàng đợi.`,
        ephemeral: true,
      });
    }

    case 'music_queue': {
      if (!state.current && state.queue.length === 0) {
        return interaction.followUp({ content: 'Hàng đợi hiện đang trống.', ephemeral: true });
      }
      return interaction.followUp({ embeds: [buildQueueEmbed(state)], ephemeral: true });
    }

    case 'music_lyrics': {
      if (!state.current) {
        return interaction.followUp({
          content: 'Hiện không có bài hát nào đang phát để xem lời.',
          ephemeral: true,
        });
      }
      try {
        const data = await fetchLyrics(state.current.title);
        if (!data) {
          return interaction.followUp({
            content: `Không tìm thấy lời bài hát cho **${state.current.title}**.`,
            ephemeral: true,
          });
        }
        const clipped =
          data.lyrics.length > 3800
            ? `${data.lyrics.slice(0, 3800)}\n\n*... (đã rút gọn do quá dài)*`
            : data.lyrics;
        const embed = new EmbedBuilder()
          .setTitle(`🎤 Lời bài hát: ${data.trackName}`)
          .setDescription(clipped)
          .setFooter({ text: `Nghệ sĩ: ${data.artistName}` })
          .setColor(0x1abc9c);
        return interaction.followUp({ embeds: [embed], ephemeral: true });
      } catch (err) {
        return interaction.followUp({
          content: `Lỗi tra cứu lời bài hát: \`${err.message}\``,
          ephemeral: true,
        });
      }
    }

    case 'music_refresh': {
      state.panelMessage = interaction.message;
      await interaction.editReply(buildMusicControlPanel(guild));
      return interaction.followUp({
        content: '🔄 Đã làm mới trạng thái bảng điều khiển.',
        ephemeral: true,
      });
    }

    default:
      break;
  }
}

async function handleMusicModal(interaction) {
  const { guild, member, channel, customId } = interaction;
  const state = getGuildState(guild.id);

  await interaction.deferReply({ ephemeral: true });

  if (customId === 'music_modal_add') {
    const query = interaction.fields.getTextInputValue('song_query').trim();
    return enqueueAndPlay(guild, member, channel, query, (payload) =>
      interaction.editReply(payload)
    );
  }

  if (customId === 'music_modal_vol') {
    const rawVal = interaction.fields.getTextInputValue('vol_level').trim();
    const level = Number(rawVal);
    if (Number.isNaN(level) || level < 0 || level > 100) {
      return interaction.editReply('Vui lòng nhập số hợp lệ từ `0` đến `100`.');
    }

    state.volume = level / 100;
    if (state.currentResource?.volume) {
      state.currentResource.volume.setVolume(state.volume);
    }
    await syncControlPanelSafe(guild);
    return interaction.editReply(`🎚️ Đã đặt âm lượng thành **${level}%**.`);
  }

  if (customId === 'music_modal_remove') {
    const rawIdx = interaction.fields.getTextInputValue('song_index').trim();
    const index = Number(rawIdx);
    if (Number.isNaN(index) || index < 1 || index > state.queue.length) {
      return interaction.editReply(
        `Số thứ tự không hợp lệ. Hiện có \`${state.queue.length}\` bài trong hàng đợi.`
      );
    }

    const [removed] = state.queue.splice(index - 1, 1);
    await syncControlPanelSafe(guild);
    return interaction.editReply(`🗑️ Đã xóa **${removed.title}** khỏi hàng đợi.`);
  }

  if (customId === 'music_modal_save_pl') {
    const name = interaction.fields.getTextInputValue('pl_name').trim();
    const songsToSave = [];
    if (state.current) songsToSave.push(state.current);
    songsToSave.push(...state.queue);

    if (songsToSave.length === 0) {
      return interaction.editReply('Hiện không có bài hát nào để lưu.');
    }

    saveUserPlaylist(member.id, name, songsToSave);
    return interaction.editReply(
      `💾 Đã lưu **${songsToSave.length} bài hát** vào playlist **${name}**!`
    );
  }
}

async function handleMusicSelectMenu(interaction) {
  const { guild, member, channel, customId, values } = interaction;

  if (customId === 'music_sel_filter') {
    const filterKey = values[0];
    await applyAudioFilter(guild, filterKey);
    return interaction.update({
      content: `🎛️ Đã áp dụng bộ lọc âm thanh: **${AUDIO_FILTERS[filterKey].label}**.`,
      components: [],
    });
  }

  if (customId === 'music_sel_search') {
    const pending = pendingSearches.get(member.id);
    if (!pending) {
      return interaction.update({
        content: 'Phiên tìm kiếm đã hết hạn. Vui lòng gõ lại lệnh `/timnhac`.',
        components: [],
      });
    }

    const chosen = pending.results[Number(values[0])];
    pendingSearches.delete(member.id);

    if (!chosen) {
      return interaction.update({ content: 'Lựa chọn không hợp lệ.', components: [] });
    }

    await interaction.update({
      content: `⏳ Đang tải bài đã chọn: **${chosen.title}**...`,
      components: [],
    });

    return enqueueAndPlay(guild, member, channel, chosen.url, (payload) =>
      interaction.editReply(payload)
    );
  }
}

async function handleMusicVoiceStateUpdate(oldState) {
  const guild = oldState.guild;
  const state = guildStates.get(guild.id);
  if (!state || !state.connection) return;

  const botChannelId = state.connection.joinConfig.channelId;
  const channel = guild.channels.cache.get(botChannelId);
  if (!channel) return;

  const nonBotMembers = channel.members.filter((m) => !m.user.bot);
  if (nonBotMembers.size === 0) {
    await cleanupGuild(guild);
    return;
  }

  // Nếu chủ phiên nhạc rời phòng thì tự động chuyển quyền chủ phiên cho người tiếp theo trong phòng
  if (state.sessionOwnerId && !nonBotMembers.has(state.sessionOwnerId)) {
    state.sessionOwnerId = nonBotMembers.first().id;
  }
}

module.exports = {
  handleMusicCommand,
  handleMusicButton,
  handleMusicModal,
  handleMusicSelectMenu,
  handleMusicVoiceStateUpdate,
};