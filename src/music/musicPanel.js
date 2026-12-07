const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { AudioPlayerStatus } = require('@discordjs/voice');
const {
  AUDIO_FILTERS,
  getGuildState,
  formatDuration,
  registerMusicUiCallbacks,
} = require('./musicState');

const PREFIX = process.env.COMMAND_PREFIX || '!';

function buildMusicControlPanel(guild) {
  const state = getGuildState(guild.id);
  const isPaused = state.player.state.status === AudioPlayerStatus.Paused;
  const isPlaying = state.player.state.status === AudioPlayerStatus.Playing;

  const loopLabels = {
    tat: 'Tắt',
    bai: 'Lặp 1 bài',
    danhsach: 'Lặp danh sách',
  };

  const filterInfo = AUDIO_FILTERS[state.filterMode] || AUDIO_FILTERS.tat;

  let statusText = 'Chờ lệnh';
  if (isPlaying) statusText = 'Đang phát';
  else if (isPaused) statusText = 'Đang tạm dừng';

  const nowPlayingText = state.current
    ? `**[${state.current.title}](${state.current.url})** (\`${formatDuration(state.current.duration)}\`)\nYêu cầu bởi: ${state.current.requester}${state.current.isAutoplay ? ' *(Tự động phát)*' : ''}`
    : '*Hiện chưa có bài hát nào đang phát.*';

  const embed = new EmbedBuilder()
    .setTitle('🎛️ Bảng Điều Khiển Âm Nhạc')
    .setDescription(
      `Hỗ trợ tên bài hát, **YouTube Playlist**, link **Spotify**, bộ lọc âm thanh và lưu playlist cá nhân.\n\n` +
        `**🎶 Bài hát hiện tại:**\n${nowPlayingText}`
    )
    .addFields(
      { name: 'Trạng thái', value: statusText, inline: true },
      { name: 'Âm lượng', value: `${Math.round(state.volume * 100)}%`, inline: true },
      { name: 'Bộ lọc âm', value: filterInfo.label, inline: true },
      { name: 'Chế độ lặp', value: loopLabels[state.loopMode], inline: true },
      { name: 'Tự động phát', value: state.autoplay ? 'Đang bật' : 'Đang tắt', inline: true },
      { name: 'Hàng đợi', value: `${state.queue.length} bài đang chờ`, inline: true }
    )
    .setColor(isPlaying ? 0x2ecc71 : isPaused ? 0xf1c40f : 0x5865f2)
    .setFooter({ text: `Gõ /trogiup hoặc ${PREFIX}trogiup để xem toàn bộ lệnh nâng cao` });

  if (state.current?.thumbnail) {
    embed.setThumbnail(state.current.thumbnail);
  }

  // Hàng 1: Phát & Điều khiển chính
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music_add_song')
      .setLabel('Thêm bài / Playlist')
      .setEmoji('➕')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('music_toggle_pause')
      .setLabel(isPaused ? 'Tiếp tục' : 'Tạm dừng')
      .setEmoji(isPaused ? '▶️' : '⏸️')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('music_skip')
      .setLabel('Bỏ qua')
      .setEmoji('⏭️')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_stop')
      .setLabel('Dừng hẳn')
      .setEmoji('⏹️')
      .setStyle(ButtonStyle.Danger)
  );

  // Hàng 2: Âm lượng & Bộ lọc âm thanh FFmpeg
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music_vol_down')
      .setLabel('Giảm -10%')
      .setEmoji('🔉')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_vol_up')
      .setLabel('Tăng +10%')
      .setEmoji('🔊')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_set_vol')
      .setLabel('Mức âm')
      .setEmoji('🎚️')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_filter_menu')
      .setLabel('Bộ lọc âm')
      .setEmoji('🎛️')
      .setStyle(state.filterMode === 'tat' ? ButtonStyle.Secondary : ButtonStyle.Primary)
  );

  // Hàng 3: Chế độ lặp, Tự động phát, Xáo trộn, Xóa bài
  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music_loop')
      .setLabel(`Lặp: ${loopLabels[state.loopMode]}`)
      .setEmoji('🔁')
      .setStyle(state.loopMode === 'tat' ? ButtonStyle.Secondary : ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('music_autoplay')
      .setLabel(state.autoplay ? 'Tự phát: BẬT' : 'Tự phát: TẮT')
      .setEmoji('♾️')
      .setStyle(state.autoplay ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_shuffle')
      .setLabel('Xáo trộn')
      .setEmoji('🔀')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_remove_song')
      .setLabel('Xóa bài')
      .setEmoji('🗑️')
      .setStyle(ButtonStyle.Secondary)
  );

  // Hàng 4: Hàng đợi, Lời bài hát, Lưu Playlist, Làm mới
  const row4 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music_queue')
      .setLabel('Hàng đợi')
      .setEmoji('📜')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_lyrics')
      .setLabel('Lời bài hát')
      .setEmoji('🎤')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_save_pl')
      .setLabel('Lưu Playlist')
      .setEmoji('💾')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_refresh')
      .setLabel('Làm mới')
      .setEmoji('🔄')
      .setStyle(ButtonStyle.Secondary)
  );

  return {
    embeds: [embed],
    components: [row1, row2, row3, row4],
  };
}

function buildQuickBar() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music_toggle_pause')
      .setLabel('Tạm dừng / Tiếp')
      .setEmoji('⏯️')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('music_skip')
      .setLabel('Bỏ qua')
      .setEmoji('⏭️')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_lyrics')
      .setLabel('Lời bài hát')
      .setEmoji('🎤')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_stop')
      .setLabel('Dừng')
      .setEmoji('⏹️')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('music_open_panel')
      .setLabel('Bảng điều khiển')
      .setEmoji('🎛️')
      .setStyle(ButtonStyle.Success)
  );
}

function buildQueueEmbed(state) {
  const embed = new EmbedBuilder()
    .setTitle('Danh sách phát (Hàng đợi)')
    .setColor(0x3498db);

  if (state.current) {
    embed.addFields({
      name: 'Đang phát',
      value: `**[${state.current.title}](${state.current.url})** (\`${formatDuration(state.current.duration)}\`) — ${state.current.requester}`,
    });
  }

  if (state.queue.length > 0) {
    const lines = state.queue.slice(0, 15).map((s, i) => {
      const linkPart = s.url ? `**[${s.title}](${s.url})**` : `**${s.title}**`;
      return `\`${i + 1}.\` ${linkPart} (\`${formatDuration(s.duration)}\`)`;
    });
    if (state.queue.length > 15) {
      lines.push(`*...và còn ${state.queue.length - 15} bài hát khác.*`);
    }
    embed.addFields({
      name: `Tiếp theo (${state.queue.length} bài)`,
      value: lines.join('\n'),
    });
  }

  const loopLabels = { tat: 'Tắt', bai: 'Lặp 1 bài', danhsach: 'Lặp toàn bộ hàng đợi' };
  const filterInfo = AUDIO_FILTERS[state.filterMode] || AUDIO_FILTERS.tat;
  embed.setFooter({
    text: `Lặp: ${loopLabels[state.loopMode]} | Bộ lọc: ${filterInfo.label} | Âm lượng: ${Math.round(state.volume * 100)}%`,
  });
  return embed;
}

async function syncMusicControlPanel(guild) {
  const state = getGuildState(guild.id);
  if (!state.panelMessage) return;

  try {
    await state.panelMessage.edit(buildMusicControlPanel(guild));
  } catch (_) {
    state.panelMessage = null;
  }
}

registerMusicUiCallbacks({
  onSyncPanel: syncMusicControlPanel,
  onSendNowPlaying: async (textChannel, song, state) => {
    const filterInfo = AUDIO_FILTERS[state.filterMode] || AUDIO_FILTERS.tat;
    const embed = new EmbedBuilder()
      .setTitle(song.isAutoplay ? '♾️ Tự động phát bài tương tự' : '🎶 Đang phát nhạc')
      .setDescription(`**[${song.title}](${song.url})**`)
      .addFields(
        { name: 'Thời lượng', value: formatDuration(song.duration), inline: true },
        { name: 'Yêu cầu bởi', value: `${song.requester}`, inline: true },
        { name: 'Bộ lọc / Âm lượng', value: `${filterInfo.label} • ${Math.round(state.volume * 100)}%`, inline: true }
      )
      .setColor(0x2ecc71);

    if (song.thumbnail) {
      embed.setThumbnail(song.thumbnail);
    }

    return textChannel
      .send({ embeds: [embed], components: [buildQuickBar()] })
      .catch(() => null);
  },
});

module.exports = {
  buildMusicControlPanel,
  buildQueueEmbed,
  syncMusicControlPanel,
};