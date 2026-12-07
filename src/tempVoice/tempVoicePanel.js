const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');

function buildTempVoicePanel(hubChannelId = null) {
  const hubHint = hubChannelId
    ? `Tham gia kênh <#${hubChannelId}> để bot tự động tạo phòng thoại riêng (tự động nhớ tên phòng, giới hạn người và bitrate bạn đã đặt trước đó).\n\n`
    : 'Tham gia kênh **➕ Tạo Phòng Thoại** để bot tự động tạo phòng thoại riêng cho bạn.\n\n';

  const embed = new EmbedBuilder()
    .setTitle('🎙️ Bảng Điều Khiển Phòng Thoại Tạm Thời')
    .setDescription(
      hubHint +
        'Sử dụng các nút bấm bên dưới để quản lý phòng thoại của bạn:\n\n' +
        '**📌 Chức năng từng hàng nút:**\n' +
        '• **Hàng 1:** `Đổi tên` • `Giới hạn` • `Chất lượng âm` • `Mời bạn`\n' +
        '• **Hàng 2:** `Khóa / Mở` • `Ẩn / Hiện` • `Gõ cửa xin vào` • `Nhận chủ phòng`\n' +
        '• **Hàng 3:** `Tin cậy` • `Gỡ tin cậy` • `Đuổi` • `Chặn`\n' +
        '• **Hàng 4:** `Bỏ chặn` • `Chuyển chủ` • `Xóa phòng`'
    )
    .setColor(0x9b59b6)
    .setFooter({ text: 'Cấu hình tên phòng, giới hạn và bitrate sẽ được tự động lưu cho lần tạo sau' });

  // Hàng 1: Đổi tên, Giới hạn người, Chất lượng âm (Bitrate), Mời bạn
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tv_name')
      .setLabel('Đổi tên')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tv_limit')
      .setLabel('Giới hạn')
      .setEmoji('👥')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tv_bitrate')
      .setLabel('Chất lượng âm')
      .setEmoji('🎧')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tv_invite')
      .setLabel('Mời bạn')
      .setEmoji('📩')
      .setStyle(ButtonStyle.Success)
  );

  // Hàng 2: Khóa/Mở phòng, Ẩn/Hiện phòng, Gõ cửa xin vào, Nhận chủ phòng
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tv_privacy')
      .setLabel('Khóa / Mở')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tv_hide')
      .setLabel('Ẩn / Hiện')
      .setEmoji('👁️')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tv_knock')
      .setLabel('Gõ cửa xin vào')
      .setEmoji('🚪')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('tv_claim')
      .setLabel('Nhận chủ phòng')
      .setEmoji('👑')
      .setStyle(ButtonStyle.Primary)
  );

  // Hàng 3: Tin cậy, Gỡ tin cậy, Đuổi, Chặn
  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tv_trust')
      .setLabel('Tin cậy')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('tv_untrust')
      .setLabel('Gỡ tin cậy')
      .setEmoji('🚫')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tv_kick')
      .setLabel('Đuổi')
      .setEmoji('👢')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tv_block')
      .setLabel('Chặn')
      .setEmoji('⛔')
      .setStyle(ButtonStyle.Danger)
  );

  // Hàng 4: Bỏ chặn, Chuyển chủ, Xóa phòng
  const row4 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tv_unblock')
      .setLabel('Bỏ chặn')
      .setEmoji('🔓')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tv_transfer')
      .setLabel('Chuyển chủ')
      .setEmoji('🤝')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tv_delete')
      .setLabel('Xóa phòng')
      .setEmoji('🗑️')
      .setStyle(ButtonStyle.Danger)
  );

  return {
    embeds: [embed],
    components: [row1, row2, row3, row4],
  };
}

module.exports = {
  buildTempVoicePanel,
};