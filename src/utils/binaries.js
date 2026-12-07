const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

function findSystemBinary(exeName, wingetPkgPrefix) {
  try {
    execSync(`${exeName} --version`, { stdio: 'ignore' });
    return exeName;
  } catch (_) {}

  const localAppData = process.env.LOCALAPPDATA || '';
  const wingetLink = path.join(localAppData, 'Microsoft', 'WinGet', 'Links', `${exeName}.exe`);
  if (fs.existsSync(wingetLink)) {
    return wingetLink;
  }

  const packagesDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  if (fs.existsSync(packagesDir)) {
    const pkgFolder = fs.readdirSync(packagesDir).find((name) => name.startsWith(wingetPkgPrefix));
    if (pkgFolder) {
      const pkgPath = path.join(packagesDir, pkgFolder);
      const directExe = path.join(pkgPath, `${exeName}.exe`);
      if (fs.existsSync(directExe)) {
        return directExe;
      }
      for (const sub of fs.readdirSync(pkgPath)) {
        const nestedExe = path.join(pkgPath, sub, 'bin', `${exeName}.exe`);
        if (fs.existsSync(nestedExe)) {
          return nestedExe;
        }
      }
    }
  }

  return exeName;
}

const FFMPEG_BIN = findSystemBinary('ffmpeg', 'Gyan.FFmpeg');
const YTDLP_BIN = findSystemBinary('yt-dlp', 'yt-dlp.yt-dlp');
const NODE_RUNTIME_ARG = `node:${process.execPath}`;

process.env.FFMPEG_PATH = FFMPEG_BIN;

module.exports = {
  FFMPEG_BIN,
  YTDLP_BIN,
  NODE_RUNTIME_ARG,
};