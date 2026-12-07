const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'bot_data.json');
const LEGACY_TV_FILE = path.join(DATA_DIR, 'tempvoice.json');

let store = {
  tempVoiceGuilds: {},
  tempVoiceChannels: {},
  userRoomPresets: {},
  musicGuildSettings: {},
  userPlaylists: {},
  // `${guildId}_${userId}` -> { exp, level, messages, voiceMinutes, lastDailyDate, dailyStreak }
  userLevels: {},
  // guildId -> { levelUpChannelId?: string|null }
  levelGuildSettings: {},
};

function loadStore() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        store.tempVoiceGuilds = parsed.tempVoiceGuilds || {};
        store.tempVoiceChannels = parsed.tempVoiceChannels || {};
        store.userRoomPresets = parsed.userRoomPresets || {};
        store.musicGuildSettings = parsed.musicGuildSettings || {};
        store.userPlaylists = parsed.userPlaylists || {};
        store.userLevels = parsed.userLevels || {};
        store.levelGuildSettings = parsed.levelGuildSettings || {};
      }
      return;
    }

    if (fs.existsSync(LEGACY_TV_FILE)) {
      const legacy = JSON.parse(fs.readFileSync(LEGACY_TV_FILE, 'utf8'));
      store.tempVoiceGuilds = legacy.guilds || {};
      store.tempVoiceChannels = legacy.channels || {};
      saveStore();
    }
  } catch (err) {
    console.error('Lỗi đọc dữ liệu lưu trữ:', err.message);
  }
}

function saveStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.error('Lỗi ghi dữ liệu lưu trữ:', err.message);
  }
}

loadStore();

// --- Quản lý TempVoice ---
function setGuildHub(guildId, categoryId, hubChannelId) {
  store.tempVoiceGuilds[guildId] = { categoryId, hubChannelId };
  saveStore();
}

function getGuildHub(guildId) {
  return store.tempVoiceGuilds[guildId] || null;
}

function registerTempChannel(channelId, guildId, ownerId) {
  store.tempVoiceChannels[channelId] = { guildId, ownerId };
  saveStore();
}

function getTempChannel(channelId) {
  return store.tempVoiceChannels[channelId] || null;
}

function getGuildTempChannels(guildId) {
  return Object.entries(store.tempVoiceChannels)
    .filter(([, info]) => info.guildId === guildId)
    .map(([channelId, info]) => ({ channelId, ...info }));
}

function setTempChannelOwner(channelId, newOwnerId) {
  if (store.tempVoiceChannels[channelId]) {
    store.tempVoiceChannels[channelId].ownerId = newOwnerId;
    saveStore();
  }
}

function removeTempChannel(channelId) {
  if (store.tempVoiceChannels[channelId]) {
    delete store.tempVoiceChannels[channelId];
    saveStore();
  }
}

function getAllTempChannelIds() {
  return Object.keys(store.tempVoiceChannels);
}

// --- Cấu hình phòng nhớ theo người dùng ---
function getUserRoomPreset(userId) {
  return store.userRoomPresets[userId] || {};
}

function updateUserRoomPreset(userId, partialPreset) {
  store.userRoomPresets[userId] = {
    ...(store.userRoomPresets[userId] || {}),
    ...partialPreset,
  };
  saveStore();
}

// --- Cấu hình Kênh Nhạc & Vote Skip ---
function getMusicGuildSettings(guildId) {
  const current = store.musicGuildSettings[guildId] || {};
  return {
    dedicatedChannelId: current.dedicatedChannelId || null,
    voteSkipEnabled: current.voteSkipEnabled !== false,
  };
}

function updateMusicGuildSettings(guildId, partialSettings) {
  store.musicGuildSettings[guildId] = {
    ...getMusicGuildSettings(guildId),
    ...partialSettings,
  };
  saveStore();
}

// --- Playlist cá nhân ---
function getUserPlaylists(userId) {
  return store.userPlaylists[userId] || {};
}

function saveUserPlaylist(userId, playlistName, songs) {
  const key = playlistName.trim().toLowerCase();
  if (!store.userPlaylists[userId]) {
    store.userPlaylists[userId] = {};
  }
  store.userPlaylists[userId][key] = {
    displayName: playlistName.trim(),
    songs: songs.map((s) => ({
      title: s.title,
      url: s.url,
      searchQuery: s.searchQuery || s.title,
      duration: s.duration || 0,
      thumbnail: s.thumbnail || null,
    })),
  };
  saveStore();
}

function deleteUserPlaylist(userId, playlistName) {
  const key = playlistName.trim().toLowerCase();
  if (store.userPlaylists[userId]?.[key]) {
    delete store.userPlaylists[userId][key];
    saveStore();
    return true;
  }
  return false;
}

// --- Hệ thống Cày Cấp (Leveling) ---
function getUserLevelRecord(guildId, userId) {
  const key = `${guildId}_${userId}`;
  if (!store.userLevels[key]) {
    store.userLevels[key] = {
      guildId,
      userId,
      exp: 0,
      level: 1,
      messages: 0,
      voiceMinutes: 0,
      lastDailyDate: null,
      dailyStreak: 0,
    };
  }
  return store.userLevels[key];
}

function updateUserLevelRecord(guildId, userId, updaterFn) {
  const rec = getUserLevelRecord(guildId, userId);
  updaterFn(rec);
  saveStore();
  return rec;
}

function getGuildLeaderboard(guildId) {
  return Object.values(store.userLevels)
    .filter((item) => item.guildId === guildId)
    .sort((a, b) => {
      if (b.level !== a.level) return b.level - a.level;
      return b.exp - a.exp;
    });
}

function getLevelGuildSettings(guildId) {
  return store.levelGuildSettings[guildId] || { levelUpChannelId: null };
}

function updateLevelGuildSettings(guildId, partial) {
  store.levelGuildSettings[guildId] = {
    ...getLevelGuildSettings(guildId),
    ...partial,
  };
  saveStore();
}

module.exports = {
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
  getMusicGuildSettings,
  updateMusicGuildSettings,
  getUserPlaylists,
  saveUserPlaylist,
  deleteUserPlaylist,
  getUserLevelRecord,
  updateUserLevelRecord,
  getGuildLeaderboard,
  getLevelGuildSettings,
  updateLevelGuildSettings,
};