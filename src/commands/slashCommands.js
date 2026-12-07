const { SlashCommandBuilder, ChannelType } = require('discord.js');

const slashCommands = [
  // Nhóm lệnh Âm Nhạc
  new SlashCommandBuilder()
    .setName('bangdieukhien')
    .setDescription('Mở bảng điều khiển âm nhạc bằng nút bấm trực quan'),
  new SlashCommandBuilder()
    .setName('phat')
    .setDescription('Phát nhạc từ tên bài hát, link YouTube (đơn/playlist) hoặc Spotify')
    .addStringOption((opt) =>
      opt.setName('baihat').setDescription('Tên bài hát, link YouTube hoặc Spotify').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('timnhac')
    .setDescription('Tìm 5 kết quả trên YouTube và mở menu chọn phiên bản bạn muốn')
    .addStringOption((opt) =>
      opt.setName('tukhoa').setDescription('Tên bài hát cần tìm').setRequired(true)
    ),
  new SlashCommandBuilder().setName('tamdung').setDescription('Tạm dừng bài hát đang phát'),
  new SlashCommandBuilder().setName('tieptuc').setDescription('Tiếp tục phát bài hát đang tạm dừng'),
  new SlashCommandBuilder().setName('boqua').setDescription('Bỏ qua (hoặc bỏ phiếu qua) bài hát hiện tại'),
  new SlashCommandBuilder()
    .setName('dung')
    .setDescription('Dừng nhạc, xóa hàng đợi và ngắt kết nối bot'),
  new SlashCommandBuilder().setName('hangdoi').setDescription('Xem danh sách các bài hát đang chờ'),
  new SlashCommandBuilder().setName('dangphat').setDescription('Xem thông tin bài hát đang phát'),
  new SlashCommandBuilder().setName('loibaihat').setDescription('Xem lời bài hát đang phát'),
  new SlashCommandBuilder()
    .setName('amluong')
    .setDescription('Chỉnh âm lượng từ 0 đến 100')
    .addIntegerOption((opt) =>
      opt
        .setName('muc')
        .setDescription('Mức âm lượng (0 - 100)')
        .setMinValue(0)
        .setMaxValue(100)
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('boloc')
    .setDescription('Áp dụng hiệu ứng âm thanh trực tiếp (Bassboost, Nightcore, Slowed, 8D)')
    .addStringOption((opt) =>
      opt
        .setName('hieuung')
        .setDescription('Chọn bộ lọc âm thanh')
        .setRequired(true)
        .addChoices(
          { name: 'Tắt bộ lọc', value: 'tat' },
          { name: 'Bassboost (Tăng âm trầm)', value: 'bassboost' },
          { name: 'Nightcore (Nhanh & Cao)', value: 'nightcore' },
          { name: 'Slowed + Reverb (Chậm vang)', value: 'slowed' },
          { name: 'Âm thanh 8D', value: '8d' }
        )
    ),
  new SlashCommandBuilder()
    .setName('lap')
    .setDescription('Đặt chế độ lặp lại bài hát hoặc cả danh sách')
    .addStringOption((opt) =>
      opt
        .setName('chedo')
        .setDescription('Chọn chế độ lặp')
        .setRequired(true)
        .addChoices(
          { name: 'Tắt lặp', value: 'tat' },
          { name: 'Lặp 1 bài', value: 'bai' },
          { name: 'Lặp cả danh sách', value: 'danhsach' }
        )
    ),
  new SlashCommandBuilder()
    .setName('tudongphat')
    .setDescription('Bật/tắt chế độ tự động phát nhạc tương tự khi hết hàng đợi'),
  new SlashCommandBuilder()
    .setName('xaotron')
    .setDescription('Xáo trộn ngẫu nhiên các bài trong hàng đợi'),
  new SlashCommandBuilder()
    .setName('xoa')
    .setDescription('Xóa một bài hát khỏi hàng đợi theo số thứ tự')
    .addIntegerOption((opt) =>
      opt
        .setName('vitri')
        .setDescription('Số thứ tự bài hát trong /hangdoi')
        .setMinValue(1)
        .setRequired(true)
    ),

  // Nhóm lệnh Playlist cá nhân
  new SlashCommandBuilder()
    .setName('luuplaylist')
    .setDescription('Lưu bài đang phát và hàng đợi hiện tại vào playlist cá nhân')
    .addStringOption((opt) =>
      opt.setName('ten').setDescription('Tên playlist muốn lưu').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('moplaylist')
    .setDescription('Phát một playlist cá nhân đã lưu')
    .addStringOption((opt) =>
      opt.setName('ten').setDescription('Tên playlist đã lưu').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('dsplaylist')
    .setDescription('Xem danh sách các playlist cá nhân của bạn'),
  new SlashCommandBuilder()
    .setName('xoaplaylist')
    .setDescription('Xóa một playlist cá nhân đã lưu')
    .addStringOption((opt) =>
      opt.setName('ten').setDescription('Tên playlist cần xóa').setRequired(true)
    ),

  // Nhóm lệnh Phân quyền & Kênh nhạc chuyên biệt
  new SlashCommandBuilder()
    .setName('kenhnhac')
    .setDescription('Đặt hoặc tắt kênh yêu cầu nhạc chuyên biệt (gõ tên bài không cần lệnh)')
    .addChannelOption((opt) =>
      opt
        .setName('kenh')
        .setDescription('Chọn kênh văn bản (bỏ trống để chọn kênh hiện tại)')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('chedodj')
    .setDescription('Bật/tắt chế độ bảo vệ Vote Skip khi phòng có từ 3 người trở lên'),

  // Nhóm lệnh Tạo Thoại Tạm Thời (TempVoice)
  new SlashCommandBuilder()
    .setName('thietlapthoai')
    .setDescription('Tạo kênh gốc "Tạo Phòng Thoại" và khóa kênh này thành bảng điều khiển'),
  new SlashCommandBuilder()
    .setName('phongthoai')
    .setDescription('Mở bảng điều khiển quản lý phòng thoại tạm thời'),

  // Nhóm lệnh Cày Cấp (Leveling)
  new SlashCommandBuilder()
    .setName('capdo')
    .setDescription('Xem cấp độ, cảnh giới, thanh tiến độ EXP và thời gian treo thoại')
    .addUserOption((opt) =>
      opt.setName('thanhvien').setDescription('Chọn thành viên cần xem (bỏ trống để xem của bạn)')
    ),
  new SlashCommandBuilder()
    .setName('bxh')
    .setDescription('Xem Bảng Xếp Hạng top 10 thành viên cày cấp cao nhất server'),
  new SlashCommandBuilder()
    .setName('diemdanh')
    .setDescription('Điểm danh hàng ngày để nhận EXP cộng dồn theo chuỗi ngày'),
  new SlashCommandBuilder()
    .setName('kenhlencap')
    .setDescription('Đặt kênh nhận thông báo khi thành viên thăng cấp')
    .addChannelOption((opt) =>
      opt
        .setName('kenh')
        .setDescription('Chọn kênh văn bản nhận thông báo (bỏ trống để chọn kênh hiện tại)')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(false)
    ),

  new SlashCommandBuilder().setName('trogiup').setDescription('Xem danh sách tất cả lệnh của bot'),
].map((cmd) => cmd.toJSON());

const MUSIC_PREFIX_ALIASES = {
  bangdieukhien: 'bangdieukhien',
  'bảng-điều-khiển': 'bangdieukhien',
  bdk: 'bangdieukhien',
  giaodien: 'bangdieukhien',
  phat: 'phat',
  phát: 'phat',
  p: 'phat',
  timnhac: 'timnhac',
  'tìm-nhạc': 'timnhac',
  tn: 'timnhac',
  tamdung: 'tamdung',
  'tạm-dừng': 'tamdung',
  td: 'tamdung',
  tieptuc: 'tieptuc',
  'tiếp-tục': 'tieptuc',
  tt: 'tieptuc',
  boqua: 'boqua',
  'bỏ-qua': 'boqua',
  bq: 'boqua',
  dung: 'dung',
  dừng: 'dung',
  hangdoi: 'hangdoi',
  'hàng-đợi': 'hangdoi',
  hd: 'hangdoi',
  dangphat: 'dangphat',
  'đang-phát': 'dangphat',
  dp: 'dangphat',
  loibaihat: 'loibaihat',
  'lời-bài-hát': 'loibaihat',
  lbh: 'loibaihat',
  amluong: 'amluong',
  'âm-lượng': 'amluong',
  al: 'amluong',
  boloc: 'boloc',
  'bộ-lọc': 'boloc',
  bl: 'boloc',
  lap: 'lap',
  lặp: 'lap',
  tudongphat: 'tudongphat',
  'tự-động-phát': 'tudongphat',
  tdp: 'tudongphat',
  xaotron: 'xaotron',
  'xáo-trộn': 'xaotron',
  xt: 'xaotron',
  xoa: 'xoa',
  xóa: 'xoa',
  luuplaylist: 'luuplaylist',
  lpl: 'luuplaylist',
  moplaylist: 'moplaylist',
  mpl: 'moplaylist',
  dsplaylist: 'dsplaylist',
  dspl: 'dsplaylist',
  xoaplaylist: 'xoaplaylist',
  xpl: 'xoaplaylist',
  kenhnhac: 'kenhnhac',
  kn: 'kenhnhac',
  chedodj: 'chedodj',
  dj: 'chedodj',
  trogiup: 'trogiup',
  'trợ-giúp': 'trogiup',
  tg: 'trogiup',
};

const TEMPVOICE_PREFIX_ALIASES = {
  thietlapthoai: 'thietlapthoai',
  'thiết-lập-thoại': 'thietlapthoai',
  tlt: 'thietlapthoai',
  phongthoai: 'phongthoai',
  'phòng-thoại': 'phongthoai',
  pt: 'phongthoai',
};

const LEVEL_PREFIX_ALIASES = {
  capdo: 'capdo',
  'cấp-độ': 'capdo',
  cd: 'capdo',
  rank: 'capdo',
  bxh: 'bxh',
  top: 'bxh',
  diemdanh: 'diemdanh',
  'điểm-danh': 'diemdanh',
  dd: 'diemdanh',
  kenhlencap: 'kenhlencap',
  klc: 'kenhlencap',
};

module.exports = {
  slashCommands,
  MUSIC_PREFIX_ALIASES,
  TEMPVOICE_PREFIX_ALIASES,
  LEVEL_PREFIX_ALIASES,
};