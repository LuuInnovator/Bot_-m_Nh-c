const { execFile } = require('child_process');
const { YTDLP_BIN, NODE_RUNTIME_ARG } = require('../utils/binaries');

function runYtDlpJson(args) {
  return new Promise((resolve, reject) => {
    execFile(YTDLP_BIN, args, { maxBuffer: 25 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        return reject(new Error(stderr?.trim() || err.message));
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (_) {
        reject(new Error('Không thể phân tích dữ liệu từ YouTube.'));
      }
    });
  });
}

function isSpotifyUrl(query) {
  return /^https?:\/\/open\.spotify\.com\/(intl-[a-z-]+\/)?(track|playlist|album)\/[a-zA-Z0-9]+/i.test(
    query.trim()
  );
}

function isYouTubePlaylistUrl(query) {
  const q = query.trim();
  if (!/^https?:\/\/(www\.|music\.|m\.)?(youtube\.com|youtu\.be)\//i.test(q)) {
    return false;
  }
  return q.includes('/playlist?') || (q.includes('list=') && !q.includes('list=RD'));
}

// Giải mã 1 bài hát từ tên tìm kiếm hoặc link YouTube đơn
async function resolveSingleYouTube(query, requester) {
  const searchTarget = /^https?:\/\//i.test(query) ? query : `ytsearch1:${query}`;
  const rawInfo = await runYtDlpJson([
    searchTarget,
    '--js-runtimes',
    NODE_RUNTIME_ARG,
    '--dump-single-json',
    '--no-playlist',
    '--quiet',
    '--no-warnings',
  ]);

  const info = Array.isArray(rawInfo.entries) ? rawInfo.entries[0] : rawInfo;
  if (!info || !info.webpage_url) {
    throw new Error('Không tìm thấy bài hát phù hợp.');
  }

  return {
    title: info.title || 'Không rõ tiêu đề',
    url: info.webpage_url,
    searchQuery: query,
    duration: Number(info.duration) || 0,
    thumbnail: info.thumbnail || null,
    requester,
  };
}

// Giải mã danh sách phát YouTube (tối đa 50 bài)
async function resolveYouTubePlaylist(url, requester) {
  const rawInfo = await runYtDlpJson([
    url,
    '--js-runtimes',
    NODE_RUNTIME_ARG,
    '--flat-playlist',
    '--dump-single-json',
    '--playlist-end',
    '50',
    '--quiet',
    '--no-warnings',
  ]);

  const entries = (rawInfo.entries || []).filter((e) => e && (e.url || e.id));
  if (entries.length === 0) {
    throw new Error('Danh sách phát YouTube trống hoặc ở chế độ riêng tư.');
  }

  return {
    playlistTitle: rawInfo.title || 'Danh sách phát YouTube',
    songs: entries.map((entry) => {
      const videoUrl = entry.url?.startsWith('http')
        ? entry.url
        : `https://www.youtube.com/watch?v=${entry.id}`;
      return {
        title: entry.title || 'Bài hát trong danh sách',
        url: videoUrl,
        searchQuery: entry.title || videoUrl,
        duration: Number(entry.duration) || 0,
        thumbnail: Array.isArray(entry.thumbnails) ? entry.thumbnails.at(-1)?.url || null : null,
        requester,
      };
    }),
  };
}

// Giải mã link Spotify (bài đơn, playlist hoặc album) sang hàng đợi phát nhạc
async function resolveSpotify(url, requester) {
  const match = url.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|playlist|album)\/([a-zA-Z0-9]+)/i);
  if (!match) {
    throw new Error('Đường dẫn Spotify không hợp lệ.');
  }

  const [, type, id] = match;
  const embedUrl = `https://open.spotify.com/embed/${type}/${id}`;

  const res = await fetch(embedUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    },
  });

  if (!res.ok) {
    throw new Error('Không thể kết nối tới Spotify để lấy thông tin bài hát.');
  }

  const html = await res.text();
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);

  if (nextDataMatch) {
    const parsed = JSON.parse(nextDataMatch[1]);
    const entity = parsed?.props?.pageProps?.state?.data?.entity;

    if (entity) {
      if (type === 'track') {
        const artist =
          entity.subtitle ||
          (Array.isArray(entity.artists) ? entity.artists.map((a) => a.name).join(', ') : '');
        const query = `${entity.name} - ${artist}`.trim();
        const song = await resolveSingleYouTube(query, requester);
        return { playlistTitle: null, songs: [song] };
      }

      const trackList = (entity.trackList || []).slice(0, 40);
      if (trackList.length === 0) {
        throw new Error('Danh sách Spotify này hiện đang trống.');
      }

      // Giải mã ngay bài đầu tiên để phát tức thì, các bài sau tự động tìm khi tới lượt
      const firstTrack = trackList[0];
      const firstQuery = `${firstTrack.title} - ${firstTrack.subtitle || ''}`.trim();
      const resolvedFirst = await resolveSingleYouTube(firstQuery, requester);

      const remainingSongs = trackList.slice(1).map((t) => {
        const q = `${t.title} - ${t.subtitle || ''}`.trim();
        return {
          title: q,
          url: null, // Sẽ tự động tìm link YouTube khi tới lượt phát
          searchQuery: q,
          duration: Math.round((Number(t.duration) || 0) / 1000),
          thumbnail: null,
          requester,
        };
      });

      return {
        playlistTitle: entity.name || 'Spotify Playlist',
        songs: [resolvedFirst, ...remainingSongs],
      };
    }
  }

  // Phương án dự phòng đọc tiêu đề trang Spotify
  const titleMatch = html.match(/<title>(.*?)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    const cleanTitle = titleMatch[1].replace(/\s*\|\s*Spotify.*$/i, '').trim();
    const song = await resolveSingleYouTube(cleanTitle, requester);
    return { playlistTitle: null, songs: [song] };
  }

  throw new Error('Không thể đọc thông tin từ đường dẫn Spotify này.');
}

// Hàm tổng hợp: tự động nhận diện link Spotify, YouTube Playlist hoặc tên bài hát
async function resolveInput(query, requester) {
  const trimmed = query.trim();

  if (isSpotifyUrl(trimmed)) {
    return resolveSpotify(trimmed, requester);
  }

  if (isYouTubePlaylistUrl(trimmed)) {
    return resolveYouTubePlaylist(trimmed, requester);
  }

  const single = await resolveSingleYouTube(trimmed, requester);
  return { playlistTitle: null, songs: [single] };
}

// Hoàn thiện thông tin YouTube cho các bài nạp từ Spotify / Playlist cá nhân khi tới lượt phát
async function hydrateSongIfNeeded(song) {
  if (song.url) return song;
  const resolved = await resolveSingleYouTube(song.searchQuery || song.title, song.requester);
  song.title = resolved.title;
  song.url = resolved.url;
  song.duration = resolved.duration;
  song.thumbnail = resolved.thumbnail;
  return song;
}

// Tìm 5 kết quả trên YouTube để hiển thị menu lựa chọn
async function searchTopYouTube(query, limit = 5) {
  const rawInfo = await runYtDlpJson([
    `ytsearch${limit}:${query}`,
    '--js-runtimes',
    NODE_RUNTIME_ARG,
    '--flat-playlist',
    '--dump-single-json',
    '--quiet',
    '--no-warnings',
  ]);

  const entries = (rawInfo.entries || []).filter((e) => e && (e.url || e.id));
  if (entries.length === 0) {
    throw new Error('Không tìm thấy kết quả phù hợp trên YouTube.');
  }

  return entries.slice(0, limit).map((entry) => ({
    title: entry.title || 'Không rõ tiêu đề',
    url: entry.url?.startsWith('http')
      ? entry.url
      : `https://www.youtube.com/watch?v=${entry.id}`,
    duration: Number(entry.duration) || 0,
    channel: entry.channel || entry.uploader || 'YouTube',
  }));
}

// Tìm bài hát tương tự cho chế độ Tự động phát (Autoplay)
async function resolveRelatedTrack(lastSong, playedUrlsSet, requester) {
  const vidMatch = lastSong.url?.match(/(?:v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  if (vidMatch) {
    try {
      const mixUrl = `https://www.youtube.com/watch?v=${vidMatch[1]}&list=RD${vidMatch[1]}`;
      const rawMix = await runYtDlpJson([
        mixUrl,
        '--js-runtimes',
        NODE_RUNTIME_ARG,
        '--flat-playlist',
        '--dump-single-json',
        '--playlist-end',
        '10',
        '--quiet',
        '--no-warnings',
      ]);

      const candidates = (rawMix.entries || []).filter((e) => e && e.id && e.id !== vidMatch[1]);
      for (const item of candidates) {
        const candidateUrl = `https://www.youtube.com/watch?v=${item.id}`;
        if (!playedUrlsSet.has(candidateUrl)) {
          return resolveSingleYouTube(candidateUrl, requester);
        }
      }
    } catch (_) {}
  }

  const cleanKeyword = lastSong.title
    .replace(/\(official.*?\)|\[official.*?\]|\(mv\)|\[mv\]|\(lyrics?\)|\[lyrics?\]/gi, '')
    .trim();

  const candidates = await searchTopYouTube(`${cleanKeyword} audio`, 5);
  const picked = candidates.find((c) => !playedUrlsSet.has(c.url)) || candidates[0];
  return resolveSingleYouTube(picked.url, requester);
}

// Tìm lời bài hát từ kho dữ liệu mở LRCLIB
async function fetchLyrics(rawTitle) {
  const cleanTitle = rawTitle
    .replace(/\(official.*?\)|\[official.*?\]|\(mv\)|\[mv\]|\(audio\)|\[audio\]|\(lyrics?\)|\[lyrics?\]|\|.*$/gi, '')
    .trim();

  const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(cleanTitle)}`, {
    headers: { 'User-Agent': 'DiscordMusicBot/1.0' },
  });

  if (!res.ok) {
    throw new Error('Dịch vụ tra cứu lời bài hát tạm thời không phản hồi.');
  }

  const list = await res.json();
  if (!Array.isArray(list) || list.length === 0) {
    return null;
  }

  const best = list.find((item) => item.plainLyrics) || list.find((item) => item.syncedLyrics);
  if (!best) return null;

  const text =
    best.plainLyrics ||
    best.syncedLyrics.replace(/\[\d{2}:\d{2}(?:\.\d{2,3})?\]\s*/g, '').trim();

  return {
    trackName: best.trackName || cleanTitle,
    artistName: best.artistName || 'Không rõ nghệ sĩ',
    lyrics: text,
  };
}

module.exports = {
  resolveInput,
  hydrateSongIfNeeded,
  searchTopYouTube,
  resolveRelatedTrack,
  fetchLyrics,
};