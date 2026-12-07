require('dotenv').config();

const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  ActivityType,
} = require('discord.js');

const {
  slashCommands,
  MUSIC_PREFIX_ALIASES,
  TEMPVOICE_PREFIX_ALIASES,
  LEVEL_PREFIX_ALIASES,
} = require('./src/commands/slashCommands');
const {
  handleMusicCommand,
  handleMusicButton,
  handleMusicModal,
  handleMusicSelectMenu,
  handleMusicVoiceStateUpdate,
} = require('./src/music/musicHandlers');
const {
  handleTempVoiceCommand,
  handleTempVoiceButton,
  handleTempVoiceModal,
  handleTempVoiceSelectMenu,
  handleTempVoiceStateUpdate,
  cleanupOrphanedTempChannels,
} = require('./src/tempVoice/tempVoiceHandlers');
const {
  handleLevelCommand,
  handleMessageExp,
  startVoiceExpLoop,
} = require('./src/leveling/levelHandlers');
const { getMusicGuildSettings, getAllTempChannelIds } = require('./src/utils/storage');
const { guildStates } = require('./src/music/musicState');

const TOKEN = process.env.DISCORD_TOKEN;
const PREFIX = process.env.COMMAND_PREFIX || '!';

if (!TOKEN || TOKEN === 'YOUR_DISCORD_BOT_TOKEN_HERE') {
  throw new Error('Vui lòng điền DISCORD_TOKEN hợp lệ vào file .env trước khi chạy bot.');
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// Danh sách câu trạng thái sinh động xoay vòng dưới tên bot
function startDynamicPresence(botClient) {
  let step = 0;

  const updateStatus = () => {
    let activeSongs = 0;
    for (const state of guildStates.values()) {
      if (state.current) activeSongs++;
    }
    const activeRooms = getAllTempChannelIds().length;

    const statusPool = [
      '🎧 Chill nhạc & tạo phòng thoại 24/7',
      '⚡ Trò chuyện & treo thoại để cày cấp (/capdo)',
      activeSongs > 0
        ? `🎶 Đang phát nhạc tại ${activeSongs} phòng thoại`
        : '🎵 Gõ /phat để lên nhạc cùng anh em',
      activeRooms > 0
        ? `🎙️ Đang mở ${activeRooms} phòng thoại riêng`
        : '✨ Bấm ➕ Tạo Phòng Thoại để lập nhóm',
      '🏆 Đua top cảnh giới server với /bxh',
    ];

    const text = statusPool[step % statusPool.length];
    step++;

    // Dùng ActivityType.Custom để hiển thị trạng thái tự nhiên không kèm chữ "Đang nghe..."
    botClient.user.setPresence({
      activities: [{ name: text, type: ActivityType.Custom, state: text }],
      status: 'online',
    });
  };

  updateStatus();
  setInterval(updateStatus, 15_000);
}

client.once('ready', async () => {
  console.log(`Bot đã đăng nhập với tên: ${client.user.tag} (ID: ${client.user.id})`);

  startDynamicPresence(client);
  startVoiceExpLoop(client);
  await cleanupOrphanedTempChannels(client);

  const rest = new REST({ version: '10' }).setToken(TOKEN);
  try {
    await rest.put(Routes.applicationCommands(client.user.id), {
      body: slashCommands,
    });
    console.log('Đã đồng bộ toàn bộ lệnh Âm Nhạc, Phòng Thoại & Cày Cấp thành công!');
  } catch (err) {
    console.error('Lỗi đồng bộ Slash Commands:', err);
  }
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.guild) return;

  try {
    if (interaction.isButton()) {
      if (interaction.customId.startsWith('music_')) {
        return await handleMusicButton(interaction);
      }
      if (interaction.customId.startsWith('tv_')) {
        return await handleTempVoiceButton(interaction);
      }
      return;
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId.startsWith('music_')) {
        return await handleMusicModal(interaction);
      }
      if (interaction.customId.startsWith('tv_')) {
        return await handleTempVoiceModal(interaction);
      }
      return;
    }

    if (interaction.isAnySelectMenu()) {
      if (interaction.customId.startsWith('music_')) {
        return await handleMusicSelectMenu(interaction);
      }
      if (interaction.customId.startsWith('tv_')) {
        return await handleTempVoiceSelectMenu(interaction);
      }
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    const cmd = interaction.commandName;

    // 1. Nhóm lệnh Cày Cấp
    if (['capdo', 'bxh', 'diemdanh', 'kenhlencap'].includes(cmd)) {
      await interaction.deferReply();
      const targetUser = cmd === 'capdo' ? interaction.options.getUser('thanhvien') : null;
      const targetCh = cmd === 'kenhlencap' ? interaction.options.getChannel('kenh') : null;
      return await handleLevelCommand(
        {
          guild: interaction.guild,
          member: interaction.member,
          channel: interaction.channel,
          reply: (payload) => interaction.editReply(payload),
        },
        cmd,
        { targetUser, targetChannelId: targetCh?.id || null }
      );
    }

    // 2. Nhóm lệnh Phòng Thoại Tạm Thời
    if (cmd === 'thietlapthoai' || cmd === 'phongthoai') {
      await interaction.deferReply();
      return await handleTempVoiceCommand(
        {
          guild: interaction.guild,
          member: interaction.member,
          channel: interaction.channel,
          reply: (payload) => interaction.editReply(payload),
        },
        cmd
      );
    }

    // 3. Nhóm lệnh Âm Nhạc
    await interaction.deferReply();
    const args = [];
    if (cmd === 'phat') args.push(interaction.options.getString('baihat'));
    if (cmd === 'timnhac') args.push(interaction.options.getString('tukhoa'));
    if (cmd === 'amluong') args.push(interaction.options.getInteger('muc'));
    if (cmd === 'lap') args.push(interaction.options.getString('chedo'));
    if (cmd === 'boloc') args.push(interaction.options.getString('hieuung'));
    if (cmd === 'xoa') args.push(interaction.options.getInteger('vitri'));
    if (cmd === 'luuplaylist' || cmd === 'moplaylist' || cmd === 'xoaplaylist') {
      args.push(interaction.options.getString('ten'));
    }
    if (cmd === 'kenhnhac') {
      const targetCh = interaction.options.getChannel('kenh');
      if (targetCh) args.push(targetCh.id);
    }

    await handleMusicCommand(
      {
        guild: interaction.guild,
        member: interaction.member,
        channel: interaction.channel,
        reply: (payload) => interaction.editReply(payload),
      },
      cmd,
      args
    );
  } catch (err) {
    console.error('Lỗi xử lý tương tác:', err);
  }
});

client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.guild) return;

  // Cộng EXP khi thành viên nhắn tin
  await handleMessageExp(message);

  const content = message.content.trim();
  if (!content) return;

  // 1. Kiểm tra nếu tin nhắn nằm trong Kênh Yêu Cầu Nhạc chuyên biệt
  const guildMusicCfg = getMusicGuildSettings(message.guild.id);
  if (
    guildMusicCfg.dedicatedChannelId &&
    message.channel.id === guildMusicCfg.dedicatedChannelId &&
    !content.startsWith(PREFIX) &&
    !content.startsWith('/')
  ) {
    setTimeout(() => {
      message.delete().catch(() => {});
    }, 2000);

    return handleMusicCommand(
      {
        guild: message.guild,
        member: message.member,
        channel: message.channel,
        reply: async (payload) => {
          const msg = await message.channel.send(payload);
          setTimeout(() => msg.delete().catch(() => {}), 15000);
          return msg;
        },
      },
      'phat',
      [content]
    );
  }

  // 2. Xử lý lệnh Prefix (!) thông thường
  if (!content.startsWith(PREFIX)) return;

  const parts = content.slice(PREFIX.length).trim().split(/\s+/);
  const rawCommand = parts.shift()?.toLowerCase();
  if (!rawCommand) return;

  if (LEVEL_PREFIX_ALIASES[rawCommand]) {
    const targetUser = message.mentions.users.first() || null;
    return handleLevelCommand(
      {
        guild: message.guild,
        member: message.member,
        channel: message.channel,
        reply: (payload) => message.reply(payload),
      },
      LEVEL_PREFIX_ALIASES[rawCommand],
      { targetUser }
    );
  }

  if (TEMPVOICE_PREFIX_ALIASES[rawCommand]) {
    return handleTempVoiceCommand(
      {
        guild: message.guild,
        member: message.member,
        channel: message.channel,
        reply: (payload) => message.reply(payload),
      },
      TEMPVOICE_PREFIX_ALIASES[rawCommand]
    );
  }

  if (MUSIC_PREFIX_ALIASES[rawCommand]) {
    return handleMusicCommand(
      {
        guild: message.guild,
        member: message.member,
        channel: message.channel,
        reply: (payload) => message.reply(payload),
      },
      MUSIC_PREFIX_ALIASES[rawCommand],
      parts
    );
  }
});

client.on('voiceStateUpdate', async (oldState, newState) => {
  await handleTempVoiceStateUpdate(oldState, newState);
  await handleMusicVoiceStateUpdate(oldState);
});

client.login(TOKEN);