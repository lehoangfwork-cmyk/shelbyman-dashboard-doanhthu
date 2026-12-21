/**
 * ShelbyMan - API dữ liệu cho dashboard doanh thu.
 *
 * Script này gắn vào file Google Sheet "[DT] SHELBYMAN DOANH THU".
 * Nó đọc tab "Data" và tab "KPI", gom số liệu theo ngày × chi nhánh × kênh
 * rồi trả về JSON gọn cho dashboard trên Netlify.
 *
 * Cách tính giống sheet "DT T12":
 *   - Thực thu: cột AB "Doanh thu thực", đơn "Đã hoàn thành", theo cột D (ngày hoàn thành).
 *   - Công nợ:  cột AA "Còn phải trả", theo cột C (ngày đặt hàng), mọi trạng thái.
 *   - Doanh thu = thực thu + công nợ.
 *
 * Cài đặt: xem README.md (mục "Bước 1").
 */

// ====== CẤU HÌNH ======
var CONFIG = {
  // Mật khẩu để dashboard đọc dữ liệu. ĐỔI trước khi deploy.
  TOKEN: 'DOI-MAT-KHAU-NAY',

  DATA_SHEET: 'Data',
  KPI_SHEET: 'KPI',
  DATA_FIRST_ROW: 4,   // dòng đầu tiên có dữ liệu trong tab Data
  KPI_FIRST_ROW: 5,    // dòng đầu tiên có KPI trong tab KPI

  // Kênh được tính THỰC THU vào doanh thu (giống DT T12).
  // Các nguồn khác (Zalo, Đo đóng riêng, Đơn đổi, Admin...) chỉ được tính công nợ.
  // Muốn tính thực thu của tất cả nguồn: đặt TINH_TAT_CA_NGUON = true.
  KENH_TINH_THUC_THU: ['Cửa hàng', 'Facebook', 'TikTok', 'Shopee', 'Instagram', 'Website'],
  TINH_TAT_CA_NGUON: false,

  // Thời gian lưu tạm kết quả (giây). Dữ liệu mới dán vào Data sẽ hiện sau tối đa ngần này.
  CACHE_SECONDS: 60
};

// Vị trí cột trong tab Data (A = 0)
var COL = { NGAY_DAT: 2, NGAY_HT: 3, MA_DON: 7, TRANG_THAI: 12, NGUON: 13, CHI_NHANH: 14,
            PHAN_LOAI: 25, CON_PHAI_TRA: 26, DT_THUC: 27 };

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.token !== CONFIG.TOKEN) {
    return json_({ ok: false, error: 'unauthorized' });
  }
  try {
    var cache = CacheService.getScriptCache();
    if (p.fresh !== '1') {
      var hit = readCache_(cache);
      if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
    }
    var text = JSON.stringify(buildPayload_());
    writeCache_(cache, text);
    return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

/** Chạy hàm này trong trình soạn Apps Script để kiểm tra nhanh kết quả. */
function kiemTra() {
  var out = buildPayload_();
  Logger.log('Số dòng tổng hợp: ' + out.rows.length + ', ngày dữ liệu mới nhất: ' + out.meta.lastDate);
  var thang = out.meta.lastDate.slice(0, 7), tt = 0, cn = 0;
  out.rows.forEach(function (r) {
    if (r[0].slice(0, 7) !== thang) return;
    if (out.meta.counted.indexOf(r[2]) >= 0 || out.meta.countAll) tt += r[3];
    cn += r[4];
  });
  Logger.log('Tháng ' + thang + ': thực thu ' + tt + ', công nợ ' + cn + ', doanh thu ' + (tt + cn));
}

function buildPayload_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone();
  var sh = ss.getSheetByName(CONFIG.DATA_SHEET);
  var last = sh.getLastRow();
  var n = Math.max(0, last - CONFIG.DATA_FIRST_ROW + 1);
  var values = n ? sh.getRange(CONFIG.DATA_FIRST_ROW, 1, n, COL.DT_THUC + 1).getValues() : [];

  var agg = {};      // key -> {r,d,g,p,o:{}}
  var lastDate = '';

  function bucket(dateKey, branch, channel) {
    var k = dateKey + '|' + branch + '|' + channel;
    return agg[k] || (agg[k] = { r: 0, d: 0, g: 0, p: 0, o: {} });
  }

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var branch = branchOf_(row[COL.CHI_NHANH]);
    var channel = channelOf_(row[COL.NGUON]);
    var cat = String(row[COL.PHAN_LOAI] || '').trim();
    var order = String(row[COL.MA_DON] || '').trim();

    // Thực thu: đơn đã hoàn thành, theo ngày hoàn thành
    var dHT = dateKey_(row[COL.NGAY_HT], tz);
    if (dHT && String(row[COL.TRANG_THAI]).trim() === 'Đã hoàn thành') {
      var v = num_(row[COL.DT_THUC]);
      var b = bucket(dHT, branch, channel);
      b.r += v;
      if (cat === 'Giày') b.g += v; else if (cat === 'Phụ kiện') b.p += v;
      if (order) b.o[order] = 1;
      if (dHT > lastDate) lastDate = dHT;
    }

    // Công nợ: theo ngày đặt hàng
    var dDat = dateKey_(row[COL.NGAY_DAT], tz);
    var debt = num_(row[COL.CON_PHAI_TRA]);
    if (dDat && debt !== 0) {
      var b2 = bucket(dDat, branch, channel);
      b2.d += debt;
      if (cat === 'Giày') b2.g += debt; else if (cat === 'Phụ kiện') b2.p += debt;
      if (order && debt > 0) b2.o[order] = 1;
    }
    if (dDat && dDat > lastDate) lastDate = dDat;
  }

  var rows = Object.keys(agg).sort().map(function (k) {
    var a = agg[k], parts = k.split('|');
    return [parts[0], parts[1], parts[2], Math.round(a.r), Math.round(a.d),
            Object.keys(a.o).length, Math.round(a.g), Math.round(a.p)];
  });

  return {
    ok: true,
    meta: {
      updatedAt: Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'HH:mm:ss"),
      lastDate: lastDate,
      counted: CONFIG.KENH_TINH_THUC_THU,
      countAll: CONFIG.TINH_TAT_CA_NGUON,
      columns: ['date', 'branch', 'channel', 'thucThu', 'congNo', 'orders', 'giay', 'phuKien']
    },
    kpi: readKpi_(ss, tz),
    rows: rows
  };
}

function readKpi_(ss, tz) {
  var sh = ss.getSheetByName(CONFIG.KPI_SHEET);
  if (!sh) return {};
  var last = sh.getLastRow();
  if (last < CONFIG.KPI_FIRST_ROW) return {};
  var vals = sh.getRange(CONFIG.KPI_FIRST_ROW, 1, last - CONFIG.KPI_FIRST_ROW + 1, 12).getValues();
  var names = ['Cửa hàng HN', 'Cửa hàng HCM', 'Facebook', 'TikTok', 'Shopee', 'Instagram', 'Website', 'Zalo'];
  var out = {};
  vals.forEach(function (r) {
    var key = dateKey_(r[0], tz);
    if (!key) return;
    var m = key.slice(0, 7);
    var ch = {};
    names.forEach(function (nm, j) { var v = num_(r[4 + j]); if (v) ch[nm] = v; });
    var hn = num_(r[1]), hcm = num_(r[2]);
    if (!hn && !hcm && !Object.keys(ch).length) return;
    out[m] = { HN: hn, HCM: hcm, total: hn + hcm, channels: ch };
  });
  return out;
}

function branchOf_(v) {
  var s = String(v || '').toLowerCase();
  if (s.indexOf('hà nội') >= 0 || s.indexOf('ha noi') >= 0) return 'HN';
  if (s.indexOf('hồ chí minh') >= 0 || s.indexOf('hcm') >= 0) return 'HCM';
  return 'Khác';
}

function channelOf_(v) {
  var s = String(v || '').trim(), l = s.toLowerCase();
  if (l === 'pos') return 'Cửa hàng';
  if (l === 'facebook' || l === 'fb live') return 'Facebook';
  if (l.indexOf('tiktok') >= 0) return 'TikTok';
  if (l === 'shopee') return 'Shopee';
  if (l === 'instagram') return 'Instagram';
  if (l === 'website') return 'Website';
  if (l.indexOf('zalo') >= 0) return 'Zalo';
  if (l === 'đo đóng riêng') return 'Đo đóng riêng';
  if (l === 'đơn đổi') return 'Đơn đổi';
  return s ? 'Khác' : 'Khác';
}

function dateKey_(v, tz) {
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime())) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  var s = String(v || '').trim();
  var m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
  if (!m) return '';
  return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
}

function num_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var s = String(v || '').trim();
  if (!s) return 0;
  var neg = /^\(|^-/.test(s);
  var t = s.replace(/[^0-9,]/g, '').replace(',', '.');
  var x = parseFloat(t);
  return isNaN(x) ? 0 : (neg ? -x : x);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Cache chia nhỏ (mỗi khóa tối đa 100KB)
function readCache_(cache) {
  var n = Number(cache.get('dash_n') || 0);
  if (!n) return null;
  var keys = []; for (var i = 0; i < n; i++) keys.push('dash_' + i);
  var parts = cache.getAll(keys), s = '';
  for (var j = 0; j < n; j++) { if (parts['dash_' + j] == null) return null; s += parts['dash_' + j]; }
  return s;
}

function writeCache_(cache, text) {
  var size = 90000, obj = {}, n = Math.ceil(text.length / size);
  for (var i = 0; i < n; i++) obj['dash_' + i] = text.substr(i * size, size);
  obj.dash_n = String(n);
  try { cache.putAll(obj, CONFIG.CACHE_SECONDS); } catch (e) { /* bỏ qua nếu quá giới hạn */ }
}
