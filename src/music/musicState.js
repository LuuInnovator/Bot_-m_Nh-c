const { spawn } = require('child_process');
const { EmbedBuilder } = require('discord.js');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
  NoSubscriberBehavior,
  StreamType,
} = require('@discordjs/voice');
const { FFMPEG_BIN, YTDLP_BIN, NODE_RUNTIME_ARG } = require('../utils/binaries');
const { hydrateSongIfNeeded, resolveRelatedTrack } = require('./musicResolvers');

const AUDIO_FILTERS = {
  tat: { label: 'Tắt bộ lọc', af: null },
  bassboost: { label: 'Bassboost (Tăng trầm)', af: 'bass=g=10:f=110:w=0.6' },
  nightcore: { label: 'Nightcore (Nhanh & Cao)', af: 'asetrate=48000*1.2,aresample=48000,atempo=1.05' },
  slowed: {
    label: 'Slowed + Reverb',
    af: 'asetrate=48000*0.86,aresample=48000,aecho=0.8:0.88:60:0.4',
  },
  '8d': { label: 'Âm thanh 8D', af: 'apulsator=hz=0.125' },
};

const guildStates = new Map();

let uiCallbacks = {
  onSyncPanel: async () => {},
  onSendNowPlaying: async () => null,
};

function registerMusicUiCallbacks(callbacks) {
  uiCallbacks = { ...uiCallbacks, ...callbacks };
}

function getGuildState(guildId) {
  if (!guildStates.has(guildId)) {
    const player = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Pause,
      },
    });

    const state = {
      queue: [],
      current: null,
      lastPlayed: null,
      playedHistory: new Set(),
      volume: 0.5,
      loopMode: 'tat',
      filterMode: 'tat',
      autoplay: false,
      sessionOwnerId: null,
      skipVotes: new Set(),
      textChannel: null,
      connection: null,
      player,
      currentResource: null,
      currentProcess: null,
      currentFfmpegProcess: null,
      idleTimer: null,
      panelMessage: null,
      nowPlayingMessage: null,
    };

    player.on(AudioPlayerStatus.Idle, () => {
      const guild = player._guildRef;
      if (guild) {
        playNext(guild);
      }
    });

    player.on('error', (error) => {
      console.error(`Lỗi phát nhạc tại server ${guildId}:`, error.message);
      const guild = player._guildRef;
      if (guild) {
        playNext(guild);
      }
    });

    guildStates.set(guildId, state);
  }
  return guildStates.get(guildId);
}

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return 'Trực tiếp (Live)';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function clearIdleTimer(state) {
  if (state.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
}

function killCurrentProcess(state) {
  if (state.currentProcess) {
    try {
      state.currentProcess.kill('SIGKILL');
    } catch (_) {}
    state.currentProcess = null;
  }
  if (state.currentFfmpegProcess) {
    try {
      state.currentFfmpegProcess.kill('SIGKILL');
    } catch (_) {}
    state.currentFfmpegProcess = null;
  }
}

async function cleanupGuild(guild) {
  const state = guildStates.get(guild.id);
  if (!state) return;

  clearIdleTimer(state);
  killCurrentProcess(state);
  state.queue = [];
  state.current = null;
  state.lastPlayed = null;
  state.playedHistory.clear();
  state.currentResource = null;
  state.loopMode = 'tat';
  state.filterMode = 'tat';
  state.autoplay = false;
  state.sessionOwnerId = null;
  state.skipVotes.clear();
  state.player.stop(true);

  if (state.nowPlayingMessage) {
    state.nowPlayingMessage.edit({ components: [] }).catch(() => {});
    state.nowPlayingMessage = null;
  }

  if (state.connection) {
    try {
      state.connection.destroy();
    } catch (_) {}
    state.connection = null;
  }

  await uiCallbacks.onSyncPanel(guild);
}

function createFilteredOrDirectResource(songUrl, state) {
  const ytdlpProc = spawn(
    YTDLP_BIN,
    [
      songUrl,
      '--js-runtimes',
      NODE_RUNTIME_ARG,
      '-f',
      'bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio/best',
      '-o',
      '-',
      '--no-warnings',
      '--no-playlist',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  ytdlpProc.on('error', (err) => {
    console.error('Lỗi tiến trình yt-dlp:', err.message);
  });
  ytdlpProc.stderr.on('data', (chunk) => {
    const msg = chunk.toString().trim();
    if (msg && msg.toLowerCase().includes('error')) {
      console.error('yt-dlp stderr:', msg);
    }
  });
  ytdlpProc.stdout.on('error', () => {});
  state.currentProcess = ytdlpProc;

  const filterObj = AUDIO_FILTERS[state.filterMode] || AUDIO_FILTERS.tat;
  const ffmpegArgs = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    'pipe:0',
  ];

  if (filterObj.af) {
    ffmpegArgs.push('-af', filterObj.af);
  }

  ffmpegArgs.push(
    '-f',
    's16le',
    '-ar',
    '48000',
    '-ac',
    '2',
    'pipe:1'
  );

  const ffmpegProc = spawn(FFMPEG_BIN, ffmpegArgs, {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  ffmpegProc.on('error', (err) => {
    console.error('Lỗi tiến trình FFmpeg:', err.message);
  });
  ffmpegProc.stderr.on('data', (chunk) => {
    const msg = chunk.toString().trim();
    if (msg) console.error('FFmpeg stderr:', msg);
  });
  ffmpegProc.stdin.on('error', () => {});
  ffmpegProc.stdout.on('error', () => {});

  ytdlpProc.stdout.pipe(ffmpegProc.stdin);
  state.currentFfmpegProcess = ffmpegProc;

  const resource = createAudioResource(ffmpegProc.stdout, {
    inputType: StreamType.Raw,
    inlineVolume: true,
  });
  resource.volume.setVolume(state.volume);
  return resource;
}

async function playNext(guild) {
  const state = getGuildState(guild.id);
  state.player._guildRef = guild;
  state.skipVotes.clear();

  if (!state.connection) {
    await cleanupGuild(guild);
    return;
  }

  if (state.current) {
    state.lastPlayed = state.current;
    if (state.loopMode === 'bai') {
      state.queue.unshift(state.current);
    } else if (state.loopMode === 'danhsach') {
      state.queue.push(state.current);
    }
  }

  if (state.queue.length === 0 && state.autoplay && state.lastPlayed) {
    try {
      const related = await resolveRelatedTrack(
        state.lastPlayed,
        state.playedHistory,
        state.lastPlayed.requester
      );
      if (related) {
        related.isAutoplay = true;
        state.queue.push(related);
      }
    } catch (err) {
      console.error('Lỗi tự động phát (Autoplay):', err.message);
    }
  }

  if (state.queue.length === 0) {
    state.current = null;
    state.currentResource = null;
    killCurrentProcess(state);
    clearIdleTimer(state);

    if (state.nowPlayingMessage) {
      state.nowPlayingMessage.edit({ components: [] }).catch(() => {});
      state.nowPlayingMessage = null;
    }

    await uiCallbacks.onSyncPanel(guild);

    state.idleTimer = setTimeout(async () => {
      if (state.connection && !state.current) {
        if (state.textChannel) {
          const embed = new EmbedBuilder()
            .setDescription('Đã tự động rời kênh thoại do không hoạt động trong 3 phút.')
            .setColor(0xe67e22);
          state.textChannel.send({ embeds: [embed] }).catch(() => {});
        }
        await cleanupGuild(guild);
      }
    }, 3 * 60 * 1000);
    return;
  }

  clearIdleTimer(state);
  killCurrentProcess(state);

  const nextSong = state.queue.shift();

  try {
    await hydrateSongIfNeeded(nextSong);
    state.current = nextSong;
    state.lastPlayed = nextSong;

    if (nextSong.url) {
      state.playedHistory.add(nextSong.url);
      if (state.playedHistory.size > 30) {
        const oldest = state.playedHistory.values().next().value;
        state.playedHistory.delete(oldest);
      }
    }

    const resource = createFilteredOrDirectResource(nextSong.url, state);
    state.currentResource = resource;

    state.player.play(resource);
    await uiCallbacks.onSyncPanel(guild);

    if (state.textChannel) {
      if (state.nowPlayingMessage) {
        state.nowPlayingMessage.edit({ components: [] }).catch(() => {});
        state.nowPlayingMessage = null;
      }
      state.nowPlayingMessage = await uiCallbacks.onSendNowPlaying(state.textChannel, nextSong, state);
    }
  } catch (error) {
    if (state.textChannel) {
      await state.textChannel
        .send(`Không thể phát bài **${nextSong.title}**: \`${error.message}\``)
        .catch(() => {});
    }
    state.current = null;
    await playNext(guild);
  }
}

async function ensureVoiceConnection(guild, member) {
  const voiceChannel = member?.voice?.channel;
  if (!voiceChannel) {
    return null;
  }

  const state = getGuildState(guild.id);
  state.player._guildRef = guild;

  if (!state.sessionOwnerId) {
    state.sessionOwnerId = member.id;
  }

  if (
    state.connection &&
    state.connection.joinConfig.channelId === voiceChannel.id &&
    state.connection.state.status !== VoiceConnectionStatus.Destroyed
  ) {
    return state.connection;
  }

  if (state.connection) {
    try {
      state.connection.destroy();
    } catch (_) {}
  }

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: true,
  });

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch (_) {
      await cleanupGuild(guild);
    }
  });

  connection.subscribe(state.player);
  state.connection = connection;
  state.sessionOwnerId = member.id;
  return connection;
}

module.exports = {
  guildStates,
  AUDIO_FILTERS,
  getGuildState,
  formatDuration,
  cleanupGuild,
  playNext,
  ensureVoiceConnection,
  registerMusicUiCallbacks,
};