/* ShelbyMan · Dashboard doanh thu
 * Đọc dữ liệu tổng hợp từ Apps Script (gắn vào Google Sheet) và vẽ báo cáo Ngày / Tuần / Tháng.
 */
(function () {
  'use strict';

  var CFG = window.DASH_CONFIG || {};
  var TOKEN_KEY = 'sbm_dash_token';
  var COLORS = { HN: '#2f5a96', HCM: '#c9952e', navy: '#1b365d', kpi: '#8a94a6', grid: '#eceef2', text: '#5d6778' };
  var BRANCH_NAME = { HN: 'Hà Nội', HCM: 'HCM', all: 'Tất cả' };
  var MAIN_CHANNELS = ['Facebook', 'TikTok', 'Shopee', 'Instagram', 'Website'];
  var OTHER_CHANNELS = ['Zalo', 'Đo đóng riêng', 'Đơn đổi', 'Khác'];

  var S = { data: null, rows: [], view: 'month', branch: 'all', ref: null, charts: [], timer: null };
  var $ = function (id) { return document.getElementById(id); };

  // ---------------- Định dạng ----------------
  var nf1 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var nf0 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
  function tr(v) { return nf1.format((v || 0) / 1e6); }                 // triệu, 1 số lẻ
  function trU(v) { return tr(v) + ' tr'; }
  function vnd(v) { return nf0.format(Math.round(v || 0)) + ' đ'; }
  function pct(v) { return v == null || !isFinite(v) ? '–' : nf1.format(v * 100) + '%'; }
  function signTr(v) { return (v > 0 ? '+' : '') + trU(v); }
  function chip(ratio, label) {
    if (ratio == null || !isFinite(ratio)) return '<span class="chip flat">–</span>';
    var d = ratio - 1, cls = d > 0.0005 ? 'up' : d < -0.0005 ? 'down' : 'flat';
    var arrow = cls === 'up' ? '▲' : cls === 'down' ? '▼' : '•';
    return '<span class="chip ' + cls + '">' + arrow + ' ' + (d > 0 ? '+' : '') + nf1.format(d * 100) + '%' + (label ? ' ' + label : '') + '</span>';
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // ---------------- Ngày tháng (chuỗi yyyy-mm-dd) ----------------
  function D(s) { return new Date(s + 'T00:00:00Z'); }
  function K(d) { return d.toISOString().slice(0, 10); }
  function add(s, n) { var d = D(s); d.setUTCDate(d.getUTCDate() + n); return K(d); }
  function dim(m) { var y = +m.slice(0, 4), mo = +m.slice(5, 7); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); }
  function dd(s) { return s.slice(8, 10) + '/' + s.slice(5, 7); }
  function dmy(s) { return s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4); }
  function monthLabel(m) { return 'T' + (+m.slice(5, 7)) + '/' + m.slice(0, 4); }
  function prevMonth(m) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1; if (!mo) { mo = 12; y--; } return y + '-' + ('0' + mo).slice(-2); }
  function monday(s) { var d = D(s), w = (d.getUTCDay() + 6) % 7; return add(s, -w); }
  function minS(a, b) { return a < b ? a : b; }
  function daysBetween(a, b) { return Math.round((D(b) - D(a)) / 864e5) + 1; }
  var WD = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  function weekday(s) { return WD[D(s).getUTCDay()]; }

  // ---------------- Dữ liệu ----------------
  function counts(ch) { return S.data.meta.countAll || S.data.meta.counted.indexOf(ch) >= 0; }
  function chLabel(r) { return r.ch === 'Cửa hàng' ? 'Cửa hàng ' + r.br : r.ch; }
  function inBranch(r) { return S.branch === 'all' || r.br === S.branch; }

  function prepare(payload) {
    S.data = payload;
    S.rows = payload.rows.map(function (a) {
      return { date: a[0], br: a[1], ch: a[2], tt: a[3], cn: a[4], o: a[5], g: a[6], p: a[7] };
    });
    S.rows.forEach(function (r) {
      r.ttc = counts(r.ch) ? r.tt : 0;       // thực thu được tính
      r.rev = r.ttc + r.cn;                  // doanh thu = thực thu + công nợ
      r.lbl = chLabel(r);
    });
  }

  function agg(from, to, extra) {
    var o = { rev: 0, tt: 0, cn: 0, orders: 0, g: 0, p: 0, excl: 0 };
    for (var i = 0; i < S.rows.length; i++) {
      var r = S.rows[i];
      if (r.date < from || r.date > to || !inBranch(r)) continue;
      if (extra && !extra(r)) continue;
      o.rev += r.rev; o.tt += r.ttc; o.cn += r.cn; o.orders += r.o; o.g += r.g; o.p += r.p;
      o.excl += r.tt - r.ttc;
    }
    return o;
  }
  function daily(from, to, extra) {
    var map = {};
    for (var s = from; s <= to; s = add(s, 1)) map[s] = { HN: 0, HCM: 0, other: 0, total: 0 };
    S.rows.forEach(function (r) {
      if (r.date < from || r.date > to || !inBranch(r)) return;
      if (extra && !extra(r)) return;
      var m = map[r.date]; var b = r.br === 'HN' || r.br === 'HCM' ? r.br : 'other';
      m[b] += r.rev; m.total += r.rev;
    });
    return map;
  }

  // KPI
  function kpiMonth(m, branch) {
    var k = S.data.kpi && S.data.kpi[m]; if (!k) return 0;
    branch = branch || S.branch;
    return branch === 'all' ? (k.total || 0) : (k[branch] || 0);
  }
  function kpiDay(s, branch) { var m = s.slice(0, 7); return kpiMonth(m, branch) / dim(m); }
  function kpiRange(from, to, branch) { var t = 0; for (var s = from; s <= to; s = add(s, 1)) t += kpiDay(s, branch); return t; }
  function kpiChannelRange(label, from, to) {
    var t = 0;
    for (var s = from; s <= to; s = add(s, 1)) {
      var k = S.data.kpi && S.data.kpi[s.slice(0, 7)];
      var v = k && k.channels && k.channels[label];
      if (v) t += v / dim(s.slice(0, 7));
    }
    return t;
  }

  // Danh sách dòng kênh theo bộ lọc chi nhánh
  function channelRows() {
    var store = S.branch === 'all' ? ['Cửa hàng HN', 'Cửa hàng HCM'] : ['Cửa hàng ' + S.branch];
    return store.concat(MAIN_CHANNELS);
  }
  function byLabel(from, to) {
    var out = {};
    S.rows.forEach(function (r) {
      if (r.date < from || r.date > to || !inBranch(r)) return;
      var key = OTHER_CHANNELS.indexOf(r.ch) >= 0 ? '__other' : r.lbl;
      var o = out[key] || (out[key] = { rev: 0, tt: 0, cn: 0, orders: 0, excl: 0 });
      o.rev += r.rev; o.tt += r.ttc; o.cn += r.cn; o.orders += r.o; o.excl += r.tt - r.ttc;
    });
    return out;
  }

  // ---------------- Tải dữ liệu ----------------
  function token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setToken(t) { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ } }

  function load(fresh, tk) {
    if (!CFG.APPS_SCRIPT_URL) return Promise.reject(new Error('Chưa cấu hình APPS_SCRIPT_URL trong config.js'));
    var url = CFG.APPS_SCRIPT_URL + '?token=' + encodeURIComponent(tk || token()) + (fresh ? '&fresh=1' : '') + '&t=' + Date.now();
    return fetch(url, { redirect: 'follow' }).then(function (res) {
      if (!res.ok) throw new Error('Không gọi được Apps Script (HTTP ' + res.status + ')');
      return res.json();
    }).then(function (j) {
      if (!j.ok) { var e = new Error(j.error === 'unauthorized' ? 'Sai mật khẩu' : (j.error || 'Lỗi dữ liệu')); e.code = j.error; throw e; }
      return j;
    });
  }

  function showLogin(msg) {
    $('dash').hidden = true; $('topActions').hidden = true; $('loading').hidden = true;
    $('login').hidden = false;
    $('loginErr').hidden = !msg; $('loginErr').textContent = msg || '';
    $('pw').focus();
  }

  function boot(fresh) {
    $('loading').hidden = !!S.data;
    $('status').textContent = 'Đang cập nhật…';
    return load(fresh).then(function (j) {
      var keepRef = S.userPicked && S.ref;
      prepare(j);
      if (!keepRef || !S.ref) S.ref = defaultRef(j.meta.lastDate);
      $('login').hidden = true; $('loading').hidden = true;
      $('dash').hidden = false; $('topActions').hidden = false;
      $('refDate').max = j.meta.lastDate;
      var first = S.rows.length ? S.rows[0].date : j.meta.lastDate;
      $('refDate').min = first;
      render();
    }).catch(function (e) {
      $('loading').hidden = true;
      if (e.code === 'unauthorized') { setToken(''); showLogin('Mật khẩu không đúng hoặc đã đổi.'); return; }
      if (!S.data) showLogin(e.message);
      else $('status').textContent = 'Lỗi cập nhật: ' + e.message;
    });
  }

  // Ngày mặc định: hôm qua nếu dữ liệu đã có ngày hôm nay (ngày đang chạy, chưa đủ số).
  function todayVN() { return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); }
  function defaultRef(last) { var t = todayVN(); return last >= t ? add(t, -1) : last; }

  // ---------------- Vẽ ----------------
  function destroyCharts() { S.charts.forEach(function (c) { c.destroy(); }); S.charts = []; }

  function render() {
    destroyCharts();
    document.querySelectorAll('[data-view]').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.view === S.view)); });
    document.querySelectorAll('[data-branch]').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.branch === S.branch)); });
    $('refDate').value = S.ref;
    var m = S.data.meta;
    $('status').textContent = 'Dữ liệu đến ' + dmy(m.lastDate) + (m.lastDate >= todayVN() ? ' (hôm nay đang cập nhật)' : '') + ' · lấy lúc ' + m.updatedAt.slice(11, 16) + ' ' + dd(m.updatedAt.slice(0, 10));
    if (S.view === 'day') renderDay(); else if (S.view === 'week') renderWeek(); else renderMonth();
  }

  function card(label, value, sub, cls) {
    return '<div class="kpi ' + (cls || '') + '"><div class="lbl">' + label + '</div><div class="val num">' + value + '</div><div class="sub">' + (sub || '') + '</div></div>';
  }
  function meter(ratio, marker) {
    var w = Math.max(0, Math.min(1, ratio || 0)) * 100;
    var mk = marker == null ? '' : '<b style="left:calc(' + (Math.min(1, marker) * 100) + '% - 1px)"></b>';
    return '<div class="meter"><i style="width:' + w + '%"></i>' + mk + '</div>';
  }
  function section(title, sub, body, span) {
    return '<section class="card ' + (span || 'span-12') + '"><div class="card-head">' + title + (sub ? '<small>' + sub + '</small>' : '') + '</div><div class="card-body">' + body + '</div></section>';
  }
  function legend(items) {
    return '<div class="legend">' + items.map(function (it) { return '<span><i class="sw ' + (it.cls || '') + '" style="' + (it.color ? 'background:' + it.color : '') + '"></i>' + it.name + '</span>'; }).join('') + '</div>';
  }
  function barCell(ratio, marker) {
    if (ratio == null || !isFinite(ratio)) return '';
    var w = Math.max(0, Math.min(1, ratio)) * 100;
    var mk = marker == null ? '' : '<b style="left:calc(' + Math.min(1, marker) * 100 + '% - 1px)"></b>';
    return '<span class="bar"><i style="width:' + w + '%"></i>' + mk + '</span>';
  }
  function branchesShown() { return S.branch === 'all' ? ['HN', 'HCM'] : [S.branch]; }

  // ---- Biểu đồ cột theo ngày (HN/HCM xếp chồng) + đường KPI ngày
  function dailyChart(canvasId, map, opts) {
    var labels = Object.keys(map);
    var cut = opts.cutoff;
    var ds = branchesShown().map(function (b) {
      return {
        type: 'bar', label: BRANCH_NAME[b], stack: 's',
        data: labels.map(function (s) { return s <= cut ? map[s][b] / 1e6 : null; }),
        backgroundColor: labels.map(function (s) { return opts.highlight && s !== opts.highlight ? hexA(COLORS[b], 0.45) : COLORS[b]; }),
        borderColor: '#fff', borderWidth: { top: 0, bottom: 0, left: 0, right: 0 },
        borderRadius: 3, borderSkipped: 'start', maxBarThickness: 34, order: 2
      };
    });
    var hasOther = labels.some(function (s) { return map[s].other; });
    if (hasOther && S.branch === 'all') {
      ds.push({ type: 'bar', label: 'Khác', stack: 's', data: labels.map(function (s) { return s <= cut ? map[s].other / 1e6 : null; }), backgroundColor: '#b9c0cc', borderRadius: 3, maxBarThickness: 34, order: 2 });
    }
    if (opts.kpi) {
      ds.push({ type: 'line', label: 'KPI ngày', data: labels.map(function (s) { return kpiDay(s) / 1e6 || null; }), borderColor: COLORS.kpi, borderDash: [6, 4], borderWidth: 2, pointRadius: 0, pointHitRadius: 8, stepped: 'middle', order: 1 });
    }
    S.charts.push(new Chart($(canvasId), {
      data: { labels: labels.map(function (s) { return opts.weekdayLabels ? weekday(s).replace('Thứ ', 'T').replace('Chủ nhật', 'CN') + ' ' + dd(s) : dd(s); }), datasets: ds },
      options: baseOptions({ stacked: true, tooltipTitle: function (i) { return weekday(labels[i]) + ', ' + dmy(labels[i]); }, totalFooter: true })
    }));
  }

  function cumulativeChart(canvasId, map, from, to, cut) {
    var labels = Object.keys(map), run = 0, kr = 0;
    var actual = [], target = [], forecast = [];
    var days = labels.length, n = daysBetween(from, cut);
    var sumToCut = 0; labels.forEach(function (s) { if (s <= cut) sumToCut += map[s].total; });
    var pace = n > 0 ? sumToCut / n : 0;
    labels.forEach(function (s, i) {
      kr += kpiDay(s);
      target.push(kr / 1e6 || null);
      if (s <= cut) { run += map[s].total; actual.push(run / 1e6); forecast.push(s === cut ? run / 1e6 : null); }
      else { actual.push(null); forecast.push((sumToCut + pace * (i + 1 - n)) / 1e6); }
    });
    S.charts.push(new Chart($(canvasId), {
      type: 'line',
      data: {
        labels: labels.map(dd), datasets: [
          { label: 'Lũy kế thực tế', data: actual, borderColor: COLORS.navy, backgroundColor: COLORS.navy, borderWidth: 2.5, pointRadius: 0, pointHoverRadius: 5, pointHitRadius: 8, tension: 0.2 },
          { label: 'Dự kiến theo tốc độ hiện tại', data: forecast, borderColor: COLORS.navy, borderDash: [2, 4], borderWidth: 2, pointRadius: 0, pointHitRadius: 8 },
          { label: 'KPI lũy kế', data: target, borderColor: COLORS.kpi, borderDash: [6, 4], borderWidth: 2, pointRadius: 0, pointHitRadius: 8 }
        ]
      },
      options: baseOptions({ tooltipTitle: function (i) { return dmy(labels[i]); } })
    }));
    return { days: days };
  }

  function baseOptions(o) {
    return {
      responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#13284a', titleFont: { family: 'Times New Roman', size: 14, weight: 'bold' }, bodyFont: { family: 'Times New Roman', size: 13 }, footerFont: { family: 'Times New Roman', size: 13, weight: 'bold' }, padding: 10, cornerRadius: 8, boxPadding: 4,
          filter: function (it) { return it.raw != null; },
          callbacks: {
            title: function (items) { return items.length ? o.tooltipTitle(items[0].dataIndex) : ''; },
            label: function (it) { return ' ' + it.dataset.label + ': ' + nf1.format(it.raw) + ' tr'; },
            footer: o.totalFooter ? function (items) {
              var t = 0; items.forEach(function (it) { if (it.dataset.type === 'bar' && it.raw) t += it.raw; });
              return 'Tổng: ' + nf1.format(t) + ' tr';
            } : undefined
          }
        }
      },
      scales: {
        x: { stacked: !!o.stacked, grid: { display: false }, ticks: { color: COLORS.text, font: { family: 'Times New Roman', size: 12 }, maxRotation: 0, autoSkipPadding: 8 } },
        y: { stacked: !!o.stacked, beginAtZero: true, grid: { color: COLORS.grid }, border: { display: false }, ticks: { color: COLORS.text, font: { family: 'Times New Roman', size: 12 }, callback: function (v) { return nf0.format(v); } }, title: { display: true, text: 'triệu đ', color: COLORS.text, font: { family: 'Times New Roman', size: 12 } } }
      }
    };
  }
  function hexA(hex, a) { var n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; }

  function dailyTable(map, cut) {
    var rows = Object.keys(map).filter(function (s) { return s <= cut; });
    var bs = branchesShown();
    var h = '<div class="tbl-wrap"><table><thead><tr><th>Ngày</th>' + bs.map(function (b) { return '<th>' + BRANCH_NAME[b] + '</th>'; }).join('') + '<th>Tổng (tr)</th><th>KPI ngày</th><th>% KPI</th></tr></thead><tbody>';
    rows.forEach(function (s) {
      var k = kpiDay(s), t = map[s].total;
      h += '<tr><td>' + weekday(s) + ' ' + dd(s) + '</td>' + bs.map(function (b) { return '<td class="num">' + tr(map[s][b]) + '</td>'; }).join('') + '<td class="num"><b>' + tr(t) + '</b></td><td class="num">' + (k ? tr(k) : '–') + '</td><td class="num ' + (k && t >= k ? 'pos' : 'neg') + '">' + (k ? pct(t / k) : '–') + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }

  // ---- Bảng chi nhánh (tháng)
  function branchTableMonth(m, from, cut, N, n) {
    var list = S.branch === 'all' ? ['HN', 'HCM', 'all'] : [S.branch];
    var h = '<div class="tbl-wrap"><table><thead><tr><th>Chi nhánh</th><th>KPI tháng</th><th>Thực hiện</th><th>% KPI</th><th>So với tiến độ</th><th>Dự kiến cuối tháng</th><th>% dự kiến</th><th>Cần mỗi ngày còn lại</th></tr></thead><tbody>';
    var save = S.branch;
    list.forEach(function (b) {
      S.branch = b;
      var a = agg(from, cut), k = kpiMonth(m), exp = k * n / N, fc = n ? a.rev / n * N : 0, need = N - n > 0 ? (k - a.rev) / (N - n) : 0;
      h += '<tr class="' + (b === 'all' ? 'total' : '') + '"><td>' + (b === 'all' ? 'Tổng' : '<i class="dot" style="background:' + COLORS[b] + '"></i>SBM ' + BRANCH_NAME[b]) + '</td>' +
        '<td class="num">' + (k ? tr(k) : '–') + '</td><td class="num">' + tr(a.rev) + '</td>' +
        '<td class="num">' + barCell(k ? a.rev / k : null, n / N) + (k ? pct(a.rev / k) : '–') + '</td>' +
        '<td class="num ' + (a.rev - exp >= 0 ? 'pos' : 'neg') + '">' + (k ? signTr(a.rev - exp) : '–') + '</td>' +
        '<td class="num">' + tr(fc) + '</td><td class="num">' + (k ? pct(fc / k) : '–') + '</td>' +
        '<td class="num">' + (k && need > 0 ? tr(need) : (k ? 'Đã đạt' : '–')) + '</td></tr>';
    });
    S.branch = save;
    return h + '</tbody></table></div><p class="note">Đơn vị: triệu đồng. Vạch đen trên thanh là tiến độ thời gian (' + n + '/' + N + ' ngày).</p>';
  }

  // ---- Bảng kênh (dùng cho tháng / tuần)
  function channelTable(from, to, prevFrom, prevTo, opts) {
    var cur = byLabel(from, to), prev = prevFrom ? byLabel(prevFrom, prevTo) : null;
    var labels = channelRows();
    var timeRatio = opts.timeRatio;
    var h = '<div class="tbl-wrap"><table><thead><tr><th>Kênh</th><th>Thực hiện</th><th>Thực thu</th><th>Công nợ</th><th>KPI ' + opts.kpiLabel + '</th><th>% KPI</th>' + (prev ? '<th>' + opts.prevLabel + '</th><th>±</th>' : '') + '<th>Tỉ trọng</th></tr></thead><tbody>';
    var total = 0; labels.forEach(function (l) { total += (cur[l] || {}).rev || 0; }); total += (cur.__other || {}).rev || 0;
    var sumK = 0;
    labels.concat(['__other']).forEach(function (l) {
      var c = cur[l] || { rev: 0, tt: 0, cn: 0 }, p = prev ? (prev[l] || { rev: 0 }) : null;
      var isOther = l === '__other';
      if (isOther && !c.rev && !c.excl && !(p && p.rev)) return;
      var k = isOther ? 0 : kpiChannelRange(l, opts.kpiFrom, opts.kpiTo); sumK += k;
      var name = isOther ? 'Nguồn khác<sup>*</sup>' : l;
      h += '<tr class="' + (isOther ? 'muted' : '') + '"><td>' + name + '</td><td class="num"><b>' + tr(c.rev) + '</b></td><td class="num">' + tr(c.tt) + '</td><td class="num">' + tr(c.cn) + '</td>' +
        '<td class="num">' + (k ? tr(k) : '–') + '</td><td class="num">' + (k ? barCell(c.rev / k, timeRatio) + pct(c.rev / k) : '–') + '</td>' +
        (prev ? '<td class="num">' + tr(p.rev) + '</td><td class="num">' + (p.rev ? chip(c.rev / p.rev) : '–') + '</td>' : '') +
        '<td class="num">' + (total ? pct(c.rev / total) : '–') + '</td></tr>';
    });
    var cT = agg(from, to), pT = prev ? agg(prevFrom, prevTo) : null;
    h += '<tr class="total"><td>Tổng</td><td class="num">' + tr(cT.rev) + '</td><td class="num">' + tr(cT.tt) + '</td><td class="num">' + tr(cT.cn) + '</td><td class="num">' + (sumK ? tr(sumK) : '–') + '</td><td class="num">' + (sumK ? pct(cT.rev / sumK) : '–') + '</td>' +
      (prev ? '<td class="num">' + tr(pT.rev) + '</td><td class="num">' + (pT.rev ? chip(cT.rev / pT.rev) : '–') + '</td>' : '') + '<td class="num">100%</td></tr>';
    h += '</tbody></table></div>';
    var excl = cur.__other ? cur.__other.excl : 0;
    h += '<p class="note">Đơn vị: triệu đồng. <sup>*</sup>Nguồn khác gồm Zalo, Đo đóng riêng, Đơn đổi, Admin. Giống sheet DT T12, nhóm này chỉ được tính phần công nợ' +
      (excl ? '; thực thu chưa tính vào doanh thu kỳ này là <b>' + trU(excl) + '</b>.' : '.') +
      (S.branch !== 'all' ? ' KPI kênh online không tách theo chi nhánh nên chỉ hiện ở dòng cửa hàng.' : '') + '</p>';
    return h;
  }

  // ---- Giày / Phụ kiện
  function categoryBlock(a) {
    var t = a.g + a.p; if (!t) return '<p class="note">Chưa có dữ liệu phân loại.</p>';
    return '<div class="split"><i style="width:' + (a.g / t * 100) + '%;background:' + COLORS.HN + '"></i><i style="width:' + (a.p / t * 100) + '%;background:' + COLORS.HCM + '"></i></div>' +
      '<div class="split-legend"><div><i class="dot" style="background:' + COLORS.HN + '"></i>Giày<strong class="num">' + trU(a.g) + '</strong>' + pct(a.g / t) + '</div>' +
      '<div style="text-align:right"><i class="dot" style="background:' + COLORS.HCM + '"></i>Phụ kiện<strong class="num">' + trU(a.p) + '</strong>' + pct(a.p / t) + '</div></div>' +
      '<p class="note">Tính trên thực thu và công nợ có gắn phân loại sản phẩm.</p>';
  }

  // ================= THÁNG =================
  function renderMonth() {
    var m = S.ref.slice(0, 7), from = m + '-01', N = dim(m), end = m + '-' + N;
    var cut = minS(end, S.ref); if (cut < from) cut = from;
    var n = daysBetween(from, cut);
    var a = agg(from, cut), k = kpiMonth(m), exp = k * n / N;
    var fc = n ? a.rev / n * N : 0, left = N - n, need = left > 0 ? (k - a.rev) / left : 0;
    var aov = a.orders ? a.rev / a.orders : 0;

    $('periodTitle').textContent = 'Doanh thu tháng ' + (+m.slice(5, 7)) + '/' + m.slice(0, 4) + (S.branch !== 'all' ? ' · ' + BRANCH_NAME[S.branch] : '');
    $('periodSub').textContent = 'Số liệu từ 01/' + m.slice(5, 7) + ' đến ' + dmy(cut) + ' · đã qua ' + n + '/' + N + ' ngày (' + pct(n / N) + '), còn ' + left + ' ngày';

    $('kpis').innerHTML =
      card('Doanh thu lũy kế', tr(a.rev) + '<small>tr</small>', 'Thực thu ' + trU(a.tt) + ' · Công nợ ' + trU(a.cn)) +
      card('% KPI tháng', k ? pct(a.rev / k) : '–', k ? meter(a.rev / k, n / N) + 'KPI ' + trU(k) + ' · thời gian ' + pct(n / N) : 'Chưa nhập KPI tháng này (tab KPI)', k ? (a.rev >= exp ? 'good' : 'bad') : '') +
      card('So với tiến độ', k ? signTr(a.rev - exp).replace(' tr', '<small>tr</small>') : '–', k ? 'KPI theo tiến độ ' + trU(exp) : '', k ? (a.rev >= exp ? 'good' : 'bad') : '') +
      card('Dự kiến cuối tháng', tr(fc) + '<small>tr</small>', k ? 'Đạt ' + pct(fc / k) + ' KPI · GAP ' + signTr(fc - k) : 'Theo tốc độ TB ' + trU(n ? a.rev / n : 0) + '/ngày') +
      card('Cần mỗi ngày còn lại', k ? (need > 0 ? tr(need) + '<small>tr</small>' : 'Đã đạt') : '–', 'TB hiện tại ' + trU(n ? a.rev / n : 0) + '/ngày' + (k && need > 0 && n && a.rev ? ' · gấp ' + nf1.format(need / (a.rev / n)) + ' lần' : '')) +
      card('Đơn hàng · AOV', nf0.format(a.orders) + '<small>đơn</small>', 'Giá trị TB ' + trU(aov));

    var map = daily(from, end);
    var pm = prevMonth(m), pFrom = pm + '-01', pTo = pm + '-' + ('0' + Math.min(n, dim(pm))).slice(-2);

    var html = '<div class="grid">' +
      section('Doanh thu theo ngày', 'triệu đồng', legend(branchesShown().map(function (b) { return { name: BRANCH_NAME[b], color: COLORS[b] }; }).concat([{ name: 'KPI ngày', cls: 'line' }])) +
        '<div class="chart-box"><canvas id="cDaily" aria-label="Biểu đồ doanh thu theo ngày"></canvas></div>' +
        '<details class="tbl-toggle"><summary>Xem bảng số liệu theo ngày</summary>' + dailyTable(map, cut) + '</details>', 'span-7') +
      section('Lũy kế so với KPI', 'triệu đồng', legend([{ name: 'Lũy kế thực tế', cls: 'solid-line' }, { name: 'Dự kiến theo tốc độ hiện tại', cls: 'line', color: '' }, { name: 'KPI lũy kế', cls: 'line' }]) +
        '<div class="chart-box"><canvas id="cCum" aria-label="Biểu đồ lũy kế so với KPI"></canvas></div>', 'span-5') +
      '</div><div class="grid">' +
      section('Theo chi nhánh', 'lũy kế tháng', branchTableMonth(m, from, cut, N, n), 'span-12') +
      section('Theo kênh bán', 'lũy kế tháng, so với cùng kỳ tháng trước (01–' + pTo.slice(8) + '/' + pm.slice(5, 7) + ')',
        channelTable(from, cut, pFrom, pTo, { kpiLabel: 'tháng', kpiFrom: from, kpiTo: end, timeRatio: n / N, prevLabel: 'Tháng trước' }), 'span-12') +
      '</div><div class="grid">' +
      section('So sánh cùng kỳ', 'ngày 1–' + n + ' của mỗi tháng', compareBlock(m, n), 'span-7') +
      section('Giày · Phụ kiện', 'lũy kế tháng', categoryBlock(a), 'span-5') +
      '</div><div class="grid">' +
      section('Xu hướng kênh qua các tháng', 'ngày 1–' + n + ' mỗi tháng · triệu đồng', trendTable(m, n), 'span-12') +
      '</div>';
    $('views').innerHTML = html;
    dailyChart('cDaily', map, { cutoff: cut, kpi: !!k });
    cumulativeChart('cCum', map, from, end, cut);
  }

  function monthsInData(upto) {
    var set = {}; S.rows.forEach(function (r) { var mm = r.date.slice(0, 7); if (mm <= upto) set[mm] = 1; });
    return Object.keys(set).sort();
  }

  function compareBlock(m, n) {
    var months = monthsInData(m).filter(function (x) { return x < m; });
    var pm = prevMonth(m);
    var save = S.branch, list = S.branch === 'all' ? ['all', 'HN', 'HCM'] : [S.branch];
    function range(mm) { return [mm + '-01', mm + '-' + ('0' + Math.min(n, dim(mm))).slice(-2)]; }
    var h = '<div class="tbl-wrap"><table><thead><tr><th></th><th>Kỳ này</th><th>' + monthLabel(pm) + '</th><th>±</th><th>TB ' + months.length + ' tháng trước</th><th>±</th></tr></thead><tbody>';
    list.forEach(function (b) {
      S.branch = b;
      var r = range(m), cur = agg(r[0], r[1]).rev;
      var rp = range(pm), prev = months.indexOf(pm) >= 0 ? agg(rp[0], rp[1]).rev : null;
      var avg = null;
      if (months.length) { var t = 0; months.forEach(function (mm) { var x = range(mm); t += agg(x[0], x[1]).rev; }); avg = t / months.length; }
      h += '<tr class="' + (b === 'all' ? 'total' : '') + '"><td>' + (b === 'all' ? 'Tổng' : '<i class="dot" style="background:' + COLORS[b] + '"></i>SBM ' + BRANCH_NAME[b]) + '</td><td class="num">' + tr(cur) + '</td>' +
        '<td class="num">' + (prev != null ? tr(prev) : '–') + '</td><td class="num">' + (prev ? chip(cur / prev) : '–') + '</td>' +
        '<td class="num">' + (avg != null ? tr(avg) : '–') + '</td><td class="num">' + (avg ? chip(cur / avg) : '–') + '</td></tr>';
    });
    S.branch = save;
    return h + '</tbody></table></div><p class="note">So sánh cùng số ngày đầu tháng. Đơn vị: triệu đồng.</p>';
  }

  function trendTable(m, n) {
    var months = monthsInData(m).slice(-6);
    var labels = channelRows();
    function range(mm) { return [mm + '-01', mm + '-' + ('0' + Math.min(n, dim(mm))).slice(-2)]; }
    var data = months.map(function (mm) { var r = range(mm); return { by: byLabel(r[0], r[1]), tot: agg(r[0], r[1]).rev }; });
    var h = '<div class="tbl-wrap"><table><thead><tr><th>Kênh</th>' + months.map(function (mm) { return '<th>' + monthLabel(mm) + '</th>'; }).join('') + '</tr></thead><tbody>';
    labels.concat(['__other']).forEach(function (l) {
      h += '<tr class="' + (l === '__other' ? 'muted' : '') + '"><td>' + (l === '__other' ? 'Nguồn khác' : l) + '</td>';
      data.forEach(function (d, i) {
        var v = (d.by[l] || {}).rev || 0, pv = i ? ((data[i - 1].by[l] || {}).rev || 0) : 0;
        h += '<td class="num">' + tr(v) + (i && pv ? '<br>' + chip(v / pv) : '') + '</td>';
      });
      h += '</tr>';
    });
    h += '<tr class="total"><td>Tổng</td>' + data.map(function (d, i) { return '<td class="num">' + tr(d.tot) + (i && data[i - 1].tot ? '<br>' + chip(d.tot / data[i - 1].tot) : '') + '</td>'; }).join('') + '</tr>';
    return h + '</tbody></table></div><p class="note">Mỗi cột là doanh thu ngày 1–' + n + ' của tháng đó; % là thay đổi so với tháng liền trước.</p>';
  }

  // ================= TUẦN =================
  function renderWeek() {
    var ws = monday(S.ref), we = add(ws, 6);
    var cut = minS(we, S.ref); if (cut < ws) cut = ws;
    var n = daysBetween(ws, cut);
    var pws = add(ws, -7), pcut = add(pws, n - 1);
    var a = agg(ws, cut), p = agg(pws, pcut);
    var kTo = kpiRange(ws, cut), kWeek = kpiRange(ws, we);
    var aov = a.orders ? a.rev / a.orders : 0;
    var mm = cut.slice(0, 7), mFrom = mm + '-01', mA = agg(mFrom, cut), mK = kpiMonth(mm), mN = dim(mm), mn = daysBetween(mFrom, cut);

    $('periodTitle').textContent = 'Doanh thu tuần ' + dd(ws) + ' – ' + dd(we) + '/' + we.slice(0, 4) + (S.branch !== 'all' ? ' · ' + BRANCH_NAME[S.branch] : '');
    $('periodSub').textContent = 'Số liệu đến ' + weekday(cut) + ' ' + dmy(cut) + ' · ' + n + '/7 ngày · so với cùng ' + n + ' ngày tuần trước (' + dd(pws) + ' – ' + dd(pcut) + ')';

    $('kpis').innerHTML =
      card('Doanh thu tuần', tr(a.rev) + '<small>tr</small>', 'Thực thu ' + trU(a.tt) + ' · Công nợ ' + trU(a.cn)) +
      card('% KPI tuần', kTo ? pct(a.rev / kTo) : '–', kTo ? meter(a.rev / kWeek, n / 7) + 'KPI ' + n + ' ngày ' + trU(kTo) : 'Chưa có KPI', kTo ? (a.rev >= kTo ? 'good' : 'bad') : '') +
      card('So với tuần trước', p.rev ? chip(a.rev / p.rev) : '–', 'Tuần trước ' + trU(p.rev) + ' (' + signTr(a.rev - p.rev) + ')', p.rev ? (a.rev >= p.rev ? 'good' : 'bad') : '') +
      card('TB mỗi ngày', tr(a.rev / n) + '<small>tr</small>', kTo ? 'KPI ngày ' + trU(kTo / n) : '') +
      card('Còn thiếu cả tuần', kWeek ? (kWeek - a.rev > 0 ? tr(kWeek - a.rev) + '<small>tr</small>' : 'Đã đạt') : '–', kWeek ? 'KPI 7 ngày ' + trU(kWeek) + (7 - n > 0 && kWeek - a.rev > 0 ? ' · cần ' + trU((kWeek - a.rev) / (7 - n)) + '/ngày' : '') : '') +
      card('Lũy kế tháng', mK ? pct(mA.rev / mK) : tr(mA.rev) + '<small>tr</small>', mK ? meter(mA.rev / mK, mn / mN) + trU(mA.rev) + ' / ' + trU(mK) : 'Đơn: ' + nf0.format(a.orders) + ' · AOV ' + trU(aov), mK ? (mA.rev >= mK * mn / mN ? 'good' : 'bad') : '');

    var map = daily(ws, we), pmap = daily(pws, add(pws, 6));
    var html = '<div class="grid">' +
      section('Doanh thu từng ngày trong tuần', 'triệu đồng', legend(branchesShown().map(function (b) { return { name: BRANCH_NAME[b], color: COLORS[b] }; }).concat([{ name: 'KPI ngày', cls: 'line' }])) +
        '<div class="chart-box"><canvas id="cWeek"></canvas></div>' + weekCompareTable(map, pmap, cut, ws, pws), 'span-7') +
      section('Đơn hàng · Giày · Phụ kiện', 'trong tuần', '<div class="split-legend" style="margin-bottom:8px"><div>Số đơn<strong class="num">' + nf0.format(a.orders) + '</strong>' + (p.orders ? chip(a.orders / p.orders, 'so với tuần trước') : '') + '</div><div style="text-align:right">Giá trị TB/đơn<strong class="num">' + trU(aov) + '</strong></div></div>' + categoryBlock(a), 'span-5') +
      '</div><div class="grid">' +
      section('Theo chi nhánh', 'tuần này so với tuần trước', branchCompareTable(ws, cut, pws, pcut, kTo), 'span-12') +
      section('Theo kênh bán', 'tuần này so với tuần trước', channelTable(ws, cut, pws, pcut, { kpiLabel: n + ' ngày', kpiFrom: ws, kpiTo: cut, timeRatio: null, prevLabel: 'Tuần trước' }), 'span-12') +
      '</div>';
    $('views').innerHTML = html;
    dailyChart('cWeek', map, { cutoff: cut, kpi: !!kTo, weekdayLabels: true });
  }

  function weekCompareTable(map, pmap, cut, ws, pws) {
    var h = '<div class="tbl-wrap" style="margin-top:12px"><table><thead><tr><th>Ngày</th><th>Tuần này</th><th>Tuần trước</th><th>±</th><th>KPI ngày</th><th>% KPI</th></tr></thead><tbody>';
    for (var i = 0; i < 7; i++) {
      var s = add(ws, i), ps = add(pws, i);
      if (s > cut) break;
      var v = map[s].total, pv = pmap[ps].total, k = kpiDay(s);
      h += '<tr><td>' + weekday(s) + ' ' + dd(s) + '</td><td class="num"><b>' + tr(v) + '</b></td><td class="num">' + tr(pv) + '</td><td class="num">' + (pv ? chip(v / pv) : '–') + '</td><td class="num">' + (k ? tr(k) : '–') + '</td><td class="num ' + (k && v >= k ? 'pos' : 'neg') + '">' + (k ? pct(v / k) : '–') + '</td></tr>';
    }
    return h + '</tbody></table></div>';
  }

  function branchCompareTable(from, to, pFrom, pTo, kAll) {
    var save = S.branch, list = S.branch === 'all' ? ['HN', 'HCM', 'all'] : [S.branch];
    var h = '<div class="tbl-wrap"><table><thead><tr><th>Chi nhánh</th><th>Thực hiện</th><th>Thực thu</th><th>Công nợ</th><th>KPI</th><th>% KPI</th><th>Kỳ trước</th><th>±</th><th>Đơn</th><th>AOV</th></tr></thead><tbody>';
    list.forEach(function (b) {
      S.branch = b;
      var a = agg(from, to), p = agg(pFrom, pTo), k = kpiRange(from, to);
      h += '<tr class="' + (b === 'all' ? 'total' : '') + '"><td>' + (b === 'all' ? 'Tổng' : '<i class="dot" style="background:' + COLORS[b] + '"></i>SBM ' + BRANCH_NAME[b]) + '</td><td class="num"><b>' + tr(a.rev) + '</b></td><td class="num">' + tr(a.tt) + '</td><td class="num">' + tr(a.cn) + '</td>' +
        '<td class="num">' + (k ? tr(k) : '–') + '</td><td class="num">' + (k ? barCell(a.rev / k) + pct(a.rev / k) : '–') + '</td><td class="num">' + tr(p.rev) + '</td><td class="num">' + (p.rev ? chip(a.rev / p.rev) : '–') + '</td>' +
        '<td class="num">' + nf0.format(a.orders) + '</td><td class="num">' + (a.orders ? tr(a.rev / a.orders) : '–') + '</td></tr>';
    });
    S.branch = save;
    return h + '</tbody></table></div><p class="note">Đơn vị: triệu đồng. KPI tuần = KPI tháng chia đều theo ngày.</p>';
  }

  // ================= NGÀY =================
  function renderDay() {
    var d = minS(S.ref, S.data.meta.lastDate);
    var a = agg(d, d), k = kpiDay(d);
    var lw = add(d, -7), pw = agg(lw, lw);
    var p7 = agg(add(d, -7), add(d, -1)), avg7 = p7.rev / 7;
    var mm = d.slice(0, 7), mFrom = mm + '-01', mA = agg(mFrom, d), mK = kpiMonth(mm), mN = dim(mm), mn = daysBetween(mFrom, d);
    var aov = a.orders ? a.rev / a.orders : 0;

    $('periodTitle').textContent = 'Doanh thu ' + weekday(d).toLowerCase() + ', ' + dmy(d) + (S.branch !== 'all' ? ' · ' + BRANCH_NAME[S.branch] : '');
    $('periodSub').textContent = 'So với ' + weekday(lw).toLowerCase() + ' tuần trước (' + dmy(lw) + ') và trung bình 7 ngày trước đó';

    $('kpis').innerHTML =
      card('Doanh thu ngày', tr(a.rev) + '<small>tr</small>', 'Thực thu ' + trU(a.tt) + ' · Công nợ ' + trU(a.cn)) +
      card('% KPI ngày', k ? pct(a.rev / k) : '–', k ? meter(a.rev / k) + 'KPI ngày ' + trU(k) + ' · ' + signTr(a.rev - k) : 'Chưa có KPI', k ? (a.rev >= k ? 'good' : 'bad') : '') +
      card('So với tuần trước', pw.rev ? chip(a.rev / pw.rev) : '–', weekday(lw) + ' ' + dd(lw) + ': ' + trU(pw.rev), pw.rev ? (a.rev >= pw.rev ? 'good' : 'bad') : '') +
      card('So với TB 7 ngày', avg7 ? chip(a.rev / avg7) : '–', 'TB 7 ngày trước: ' + trU(avg7), avg7 ? (a.rev >= avg7 ? 'good' : 'bad') : '') +
      card('Đơn hàng · AOV', nf0.format(a.orders) + '<small>đơn</small>', 'Giá trị TB ' + trU(aov)) +
      card('Lũy kế tháng', mK ? pct(mA.rev / mK) : tr(mA.rev) + '<small>tr</small>', mK ? meter(mA.rev / mK, mn / mN) + trU(mA.rev) + ' / ' + trU(mK) + ' · thời gian ' + pct(mn / mN) : '', mK ? (mA.rev >= mK * mn / mN ? 'good' : 'bad') : '');

    var from14 = add(d, -13), map = daily(from14, d);
    var html = '<div class="grid">' +
      section('Chi tiết theo kênh và chi nhánh', dmy(d), dayMatrix(d), 'span-7') +
      section('14 ngày gần nhất', 'triệu đồng · ngày đang xem tô đậm', legend(branchesShown().map(function (b) { return { name: BRANCH_NAME[b], color: COLORS[b] }; }).concat([{ name: 'KPI ngày', cls: 'line' }])) +
        '<div class="chart-box"><canvas id="c14"></canvas></div><details class="tbl-toggle"><summary>Xem bảng số liệu</summary>' + dailyTable(map, d) + '</details>', 'span-5') +
      '</div>';
    $('views').innerHTML = html;
    dailyChart('c14', map, { cutoff: d, kpi: !!k, highlight: d });
  }

  function dayMatrix(d) {
    var bs = branchesShown(), lw = add(d, -7);
    var cells = {}, prev = byLabel(lw, lw);
    S.rows.forEach(function (r) {
      if (r.date !== d || !inBranch(r)) return;
      var key = OTHER_CHANNELS.indexOf(r.ch) >= 0 ? '__other' : (r.ch === 'Cửa hàng' ? 'Cửa hàng' : r.ch);
      var c = cells[key] || (cells[key] = { HN: 0, HCM: 0, Khác: 0, total: 0, o: 0 });
      c[r.br] = (c[r.br] || 0) + r.rev; c.total += r.rev; c.o += r.o;
    });
    var keys = ['Cửa hàng'].concat(MAIN_CHANNELS, ['__other']);
    var h = '<div class="tbl-wrap"><table><thead><tr><th>Kênh</th>' + bs.map(function (b) { return '<th>' + BRANCH_NAME[b] + '</th>'; }).join('') + '<th>Tổng</th><th>Đơn</th><th>KPI ngày</th><th>% KPI</th><th>Tuần trước</th></tr></thead><tbody>';
    var tot = { total: 0, o: 0, k: 0, p: 0 }; bs.forEach(function (b) { tot[b] = 0; });
    keys.forEach(function (key) {
      var c = cells[key] || { HN: 0, HCM: 0, total: 0, o: 0 };
      var k = 0, pv = 0;
      if (key === 'Cửa hàng') {
        bs.forEach(function (b) { k += kpiChannelRange('Cửa hàng ' + b, d, d); pv += (prev['Cửa hàng ' + b] || {}).rev || 0; });
      } else if (key !== '__other') { k = S.branch === 'all' ? kpiChannelRange(key, d, d) : 0; pv = (prev[key] || {}).rev || 0; }
      else pv = (prev.__other || {}).rev || 0;
      if (key === '__other' && !c.total && !pv) return;
      tot.total += c.total; tot.o += c.o; tot.k += k; tot.p += pv; bs.forEach(function (b) { tot[b] += c[b] || 0; });
      h += '<tr class="' + (key === '__other' ? 'muted' : '') + '"><td>' + (key === '__other' ? 'Nguồn khác<sup>*</sup>' : key) + '</td>' + bs.map(function (b) { return '<td class="num">' + tr(c[b] || 0) + '</td>'; }).join('') +
        '<td class="num"><b>' + tr(c.total) + '</b></td><td class="num">' + nf0.format(c.o) + '</td><td class="num">' + (k ? tr(k) : '–') + '</td><td class="num ' + (k ? (c.total >= k ? 'pos' : 'neg') : '') + '">' + (k ? pct(c.total / k) : '–') + '</td><td class="num">' + tr(pv) + ' ' + (pv ? chip(c.total / pv) : '') + '</td></tr>';
    });
    h += '<tr class="total"><td>Tổng</td>' + bs.map(function (b) { return '<td class="num">' + tr(tot[b]) + '</td>'; }).join('') + '<td class="num">' + tr(tot.total) + '</td><td class="num">' + nf0.format(tot.o) + '</td><td class="num">' + (tot.k ? tr(tot.k) : '–') + '</td><td class="num">' + (tot.k ? pct(tot.total / tot.k) : '–') + '</td><td class="num">' + tr(tot.p) + ' ' + (tot.p ? chip(tot.total / tot.p) : '') + '</td></tr>';
    return h + '</tbody></table></div><p class="note">Đơn vị: triệu đồng. Doanh thu = thực thu + công nợ. <sup>*</sup>Zalo, Đo đóng riêng, Đơn đổi, Admin: chỉ tính công nợ (giống DT T12). KPI kênh lấy từ tab KPI, chia đều theo ngày.</p>';
  }

  // ---------------- Sự kiện ----------------
  function wire() {
    $('loginForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var t = $('pw').value.trim(); if (!t) return;
      $('loginErr').hidden = true;
      load(false, t).then(function () { setToken(t); $('pw').value = ''; return boot(false); })
        .catch(function (err) { showLogin(err.message); });
    });
    $('btnLogout').addEventListener('click', function () { setToken(''); S.data = null; S.userPicked = false; destroyCharts(); showLogin(); });
    $('btnRefresh').addEventListener('click', function () { boot(true); });
    document.querySelectorAll('[data-view]').forEach(function (b) { b.addEventListener('click', function () { S.view = b.dataset.view; render(); }); });
    document.querySelectorAll('[data-branch]').forEach(function (b) { b.addEventListener('click', function () { S.branch = b.dataset.branch; render(); }); });
    $('refDate').addEventListener('change', function () { if (this.value) { S.ref = minS(this.value, S.data.meta.lastDate); S.userPicked = true; render(); } });
    var mins = Number(CFG.AUTO_REFRESH_MINUTES) || 0;
    if (mins > 0) S.timer = setInterval(function () { if (S.data && document.visibilityState === 'visible') boot(false); }, mins * 60000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && S.data) boot(false); });
  }

  function start() {
    if (window.Chart) {
      Chart.defaults.font.family = 'Times New Roman, Times, serif';
      Chart.defaults.color = COLORS.text;
    }
    wire();
    if (!CFG.APPS_SCRIPT_URL) { showLogin('Chưa cấu hình APPS_SCRIPT_URL trong web/config.js (xem README).'); return; }
    if (!token()) { showLogin(); return; }
    boot(false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
