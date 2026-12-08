const fs = require('fs');
const { execSync } = require('child_process');

const isTermux =
  Boolean(process.env.TERMUX_VERSION) || fs.existsSync('/data/data/com.termux');

if (isTermux) {
  const termuxBin = '/data/data/com.termux/files/usr/bin';
  const currentPath = process.env.PATH || '';
  if (!currentPath.split(':').includes(termuxBin)) {
    process.env.PATH = `${termuxBin}:${currentPath}`;
  }
}

function resolveBinary(candidates, fallback) {
  for (const bin of candidates) {
    if (!bin) continue;
    try {
      if (fs.existsSync(bin)) return bin;
      const checkCmd = process.platform === 'win32' ? `where ${bin}` : `command -v ${bin}`;
      execSync(checkCmd, { stdio: 'ignore' });
      return bin;
    } catch (_) {}
  }
  return fallback;
}

let ffmpegStaticPath = null;
if (!isTermux) {
  try {
    ffmpegStaticPath = require('ffmpeg-static');
  } catch (_) {}
}

const FFMPEG_BIN = resolveBinary(
  isTermux
    ? ['/data/data/com.termux/files/usr/bin/ffmpeg', 'ffmpeg']
    : [ffmpegStaticPath, 'ffmpeg'],
  'ffmpeg'
);

const YTDLP_BIN = resolveBinary(
  isTermux
    ? ['/data/data/com.termux/files/usr/bin/yt-dlp', 'yt-dlp']
    : ['yt-dlp'],
  'yt-dlp'
);

// Ép prism-media / @discordjs/voice dùng đúng FFmpeg đã xác định
process.env.FFMPEG_PATH = FFMPEG_BIN;

const NODE_RUNTIME_ARG = `node:${process.execPath}`;

module.exports = {
  isTermux,
  FFMPEG_BIN,
  YTDLP_BIN,
  NODE_RUNTIME_ARG,
};