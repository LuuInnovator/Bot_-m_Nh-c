const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const {
  getUserLevelRecord,
  updateUserLevelRecord,
  getGuildLeaderboard,
  getLevelGuildSettings,
  updateLevelGuildSettings,
  getGuildHub,
} = require('../utils/storage');

// Chống spam tin nhắn: mỗi 45 giây mới cộng EXP 1 lần
const messageCooldowns = new Map();

// Lượng EXP cần để lên cấp tiếp theo
function getRequiredExp(level) {
  return 100 + (level - 1) * 60;
}

// Danh hiệu Cảnh Giới tương ứng theo cấp độ
function getRealmTitle(level) {
  if (level >= 60) return '👑 Chí Tôn Vô Thượng';
  if (level >= 45) return '⚡ Độ Kiếp Chân Tiên';
  if (level >= 32) return '🌌 Hóa Thần Đại Năng';
  if (level >= 22) return '🔮 Nguyên Anh Lão Tổ';
  if (level >= 14) return '🔥 Kim Đan Chân Nhân';
  if (level >= 8) return '💠 Trúc Cơ Tu Sĩ';
  if (level >= 3) return '🌿 Luyện Khí Kỳ';
  return '🌱 Phàm Nhân Nhập Môn';
}

function buildProgressBar(currentExp, requiredExp, length = 12) {
  const ratio = Math.min(1, Math.max(0, currentExp / requiredExp));
  const filled = Math.round(ratio * length);
  return `${'▰'.repeat(filled)}${'▱'.repeat(length - filled)}`;
}

// Cộng EXP và kiểm tra thăng cấp
function grantExp(guildId, userId, amount, extraStats = {}) {
  let leveledUp = false;
  let oldLevel = 1;
  let newLevel = 1;

  const updated = updateUserLevelRecord(guildId, userId, (rec) => {
    oldLevel = rec.level;
    rec.exp += amount;
    if (extraStats.messages) rec.messages += extraStats.messages;
    if (extraStats.voiceMinutes) rec.voiceMinutes += extraStats.voiceMinutes;

    while (rec.exp >= getRequiredExp(rec.level)) {
      rec.exp -= getRequiredExp(rec.level);
      rec.level += 1;
      leveledUp = true;
    }
    newLevel = rec.level;
  });

  return { record: updated, leveledUp, oldLevel, newLevel };
}

// Gửi thông báo chúc mừng khi thăng cấp
async function announceLevelUp(guild, user, newLevel, fallbackChannel = null) {
  const settings = getLevelGuildSettings(guild.id);
  const targetChannel =
    (settings.levelUpChannelId && guild.channels.cache.get(settings.levelUpChannelId)) ||
    fallbackChannel;

  if (!targetChannel || !targetChannel.isTextBased()) return;

  const embed = new EmbedBuilder()
    .setTitle('🎉 Đột Phá Cấp Độ Mới!')
    .setDescription(
      `Chúc mừng ${user} đã thăng lên **Cấp ${newLevel}**!\n` +
        `Cảnh giới hiện tại: **${getRealmTitle(newLevel)}**`
    )
    .setThumbnail(user.displayAvatarURL())
    .setColor(0xf1c40f);

  await targetChannel.send({ embeds: [embed] }).catch(() => {});
}

// 1. Cộng EXP khi thành viên nhắn tin
async function handleMessageExp(message) {
  if (!message.guild || message.author.bot) return;

  const key = `${message.guild.id}_${message.author.id}`;
  const now = Date.now();
  const lastTime = messageCooldowns.get(key) || 0;

  // Vẫn đếm số tin nhắn nhưng chỉ cộng EXP sau mỗi 45 giây
  if (now - lastTime < 45_000) {
    updateUserLevelRecord(message.guild.id, message.author.id, (rec) => {
      rec.messages += 1;
    });
    return;
  }

  messageCooldowns.set(key, now);
  const gained = Math.floor(Math.random() * 11) + 15; // 15 - 25 EXP
  const result = grantExp(message.guild.id, message.author.id, gained, { messages: 1 });

  if (result.leveledUp) {
    await announceLevelUp(message.guild, message.author, result.newLevel, message.channel);
  }
}

// 2. Vòng lặp mỗi 1 phút: cộng EXP cho thành viên đang hoạt động trong kênh thoại
function startVoiceExpLoop(client) {
  setInterval(async () => {
    for (const guild of client.guilds.cache.values()) {
      const hub = getGuildHub(guild.id);

      for (const channel of guild.channels.cache.values()) {
        if (!channel.isVoiceBased()) continue;
        // Bỏ qua kênh AFK và kênh gốc "➕ Tạo Phòng Thoại"
        if (guild.afkChannelId && channel.id === guild.afkChannelId) continue;
        if (hub && channel.id === hub.hubChannelId) continue;

        const activeHumans = channel.members.filter(
          (m) => !m.user.bot && !m.voice.selfDeaf && !m.voice.serverDeaf
        );
        if (activeHumans.size === 0) continue;

        const botInChannel = channel.members.has(client.user.id);
        // Nghe nhạc cùng bot hoặc trò chuyện nhóm từ 2 người trở lên được thưởng thêm EXP
        const expPerMinute = botInChannel || activeHumans.size >= 2 ? 12 : 8;

        for (const member of activeHumans.values()) {
          const result = grantExp(guild.id, member.id, expPerMinute, { voiceMinutes: 1 });
          if (result.leveledUp) {
            await announceLevelUp(guild, member.user, result.newLevel, null);
          }
        }
      }
    }
  }, 60_000);
}

// Lấy chuỗi ngày YYYY-MM-DD theo giờ Việt Nam (UTC+7)
function getVietnamDateStrings() {
  const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const today = vnNow.toISOString().slice(0, 10);
  const vnYesterday = new Date(vnNow.getTime() - 24 * 60 * 60 * 1000);
  const yesterday = vnYesterday.toISOString().slice(0, 10);
  return { today, yesterday };
}

function formatVoiceHours(minutes) {
  if (!minutes || minutes <= 0) return '0 phút';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs === 0) return `${mins} phút`;
  return `${hrs} giờ ${mins} phút`;
}

// 3. Xử lý các lệnh /capdo, /bxh, /diemdanh, /kenhlencap
async function handleLevelCommand(
  { guild, member, channel, reply },
  commandName,
  { targetUser = null, targetChannelId = null } = {}
) {
  switch (commandName) {
    case 'capdo': {
      const user = targetUser || member.user;
      if (user.bot) {
        return reply('Bot không tham gia tính điểm cày cấp.');
      }

      const rec = getUserLevelRecord(guild.id, user.id);
      const reqExp = getRequiredExp(rec.level);
      const leaderboard = getGuildLeaderboard(guild.id);
      const rankIdx = leaderboard.findIndex((item) => item.userId === user.id);
      const rankText = rankIdx >= 0 ? `#${rankIdx + 1}` : 'Chưa xếp hạng';

      const embed = new EmbedBuilder()
        .setTitle(`📊 Hồ Sơ Cày Cấp — ${user.username}`)
        .setThumbnail(user.displayAvatarURL())
        .setDescription(
          `**Cảnh giới:** ${getRealmTitle(rec.level)}\n` +
            `**Tiến độ:** \`${buildProgressBar(rec.exp, reqExp)}\` **${rec.exp} / ${reqExp} EXP**`
        )
        .addFields(
          { name: 'Cấp độ', value: `**Cấp ${rec.level}**`, inline: true },
          { name: 'Hạng Server', value: `**${rankText}**`, inline: true },
          { name: 'Chuỗi điểm danh', value: `🔥 ${rec.dailyStreak || 0} ngày`, inline: true },
          { name: 'Tin nhắn đã gửi', value: `${rec.messages || 0} tin`, inline: true },
          { name: 'Thời gian treo thoại', value: formatVoiceHours(rec.voiceMinutes), inline: true }
        )
        .setColor(0x3498db)
        .setFooter({ text: 'Nhắn tin (+15~25 EXP) • Treo thoại/Nghe nhạc (+8~12 EXP/phút) • /diemdanh' });

      return reply({ embeds: [embed] });
    }

    case 'bxh': {
      const leaderboard = getGuildLeaderboard(guild.id).slice(0, 10);
      if (leaderboard.length === 0) {
        return reply('Chưa có dữ liệu cày cấp trong server. Hãy nhắn tin hoặc vào kênh thoại để bắt đầu!');
      }

      const medals = ['🥇', '🥈', '🥉'];
      const lines = leaderboard.map((item, idx) => {
        const badge = medals[idx] || `\`#${idx + 1}\``;
        return `${badge} <@${item.userId}> — **Cấp ${item.level}** (${item.exp}/${getRequiredExp(item.level)} EXP) • ${getRealmTitle(item.level)}`;
      });

      const embed = new EmbedBuilder()
        .setTitle(`🏆 Bảng Xếp Hạng Cày Cấp — ${guild.name}`)
        .setDescription(lines.join('\n'))
        .setColor(0xf1c40f)
        .setFooter({ text: 'Dùng /capdo để xem chi tiết tiến độ của bạn' });

      return reply({ embeds: [embed] });
    }

    case 'diemdanh': {
      const rec = getUserLevelRecord(guild.id, member.id);
      const { today, yesterday } = getVietnamDateStrings();

      if (rec.lastDailyDate === today) {
        return reply(
          `⏳ Hôm nay bạn đã điểm danh rồi (Chuỗi hiện tại: **${rec.dailyStreak} ngày**). Hãy quay lại vào ngày mai!`
        );
      }

      const nextStreak = rec.lastDailyDate === yesterday ? (rec.dailyStreak || 0) + 1 : 1;
      const bonusExp = 80 + Math.min(nextStreak, 15) * 15; // Tối đa 305 EXP/ngày

      updateUserLevelRecord(guild.id, member.id, (r) => {
        r.lastDailyDate = today;
        r.dailyStreak = nextStreak;
      });

      const result = grantExp(guild.id, member.id, bonusExp);
      const reqExp = getRequiredExp(result.record.level);

      const embed = new EmbedBuilder()
        .setTitle('📅 Điểm Danh Thành Công!')
        .setDescription(
          `Bạn nhận được **+${bonusExp} EXP**!\n` +
            `🔥 Chuỗi điểm danh liên tiếp: **${nextStreak} ngày**\n` +
            `📈 Cấp hiện tại: **Cấp ${result.record.level}** (${result.record.exp}/${reqExp} EXP) — **${getRealmTitle(result.record.level)}**`
        )
        .setColor(0x2ecc71);

      await reply({ embeds: [embed] });

      if (result.leveledUp) {
        await announceLevelUp(guild, member.user, result.newLevel, channel);
      }
      return;
    }

    case 'kenhlencap': {
      if (!member.permissions.has(PermissionFlagsBits.ManageChannels)) {
        return reply('Bạn cần quyền **Quản lý kênh (Manage Channels)** để cài đặt kênh thông báo lên cấp.');
      }

      const chId = targetChannelId || channel.id;
      const current = getLevelGuildSettings(guild.id);

      if (current.levelUpChannelId === chId) {
        updateLevelGuildSettings(guild.id, { levelUpChannelId: null });
        return reply(`✅ Đã **tắt** kênh thông báo lên cấp cố định (sẽ báo tại kênh vừa nhắn tin).`);
      }

      updateLevelGuildSettings(guild.id, { levelUpChannelId: chId });
      return reply(`✅ Đã đặt <#${chId}> làm kênh nhận thông báo khi thành viên **thăng cấp**!`);
    }

    default:
      break;
  }
}

module.exports = {
  handleMessageExp,
  startVoiceExpLoop,
  handleLevelCommand,
};