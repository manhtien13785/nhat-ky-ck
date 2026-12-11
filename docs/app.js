const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vnd = (n) => Math.round(n).toLocaleString('vi-VN');
const short = (n) => (Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(2) + ' tỷ' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + ' tr' : vnd(n));
const pct = (n) => (n > 0 ? '+' : '') + n.toFixed(1) + '%';
const pctOr = (n) => (n == null ? '—' : pct(n));
const cls = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');
const dmy = (d) => (d ? d.split('-').reverse().join('/') : '?');
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? esc(u) : '#');
const sum = (a, f) => a.reduce((t, x) => t + (f(x) || 0), 0);
const uniq = (a) => [...new Set(a.filter(Boolean))].sort();

const TITLES = { watch: 'Mã theo dõi', home: 'Tổng quan', rec: 'Khuyến nghị', hold: 'Danh mục', signal: 'Tín hiệu kỹ thuật', events: 'Lịch quyền',
  board: 'Bảng giá trực tiếp', news: 'Tin tức', log: 'Nhật ký giao dịch', perf: 'Hiệu quả đã chốt', set: 'Cài đặt' };
const ACTIONS = ['BÁN', 'CẮT LỖ', 'GIẢM TỶ TRỌNG', 'CHỐT LỜI MỘT PHẦN', 'MUA THÊM', 'GIỮ', 'THEO DÕI'];
const ACTION_COLOR = { 'BÁN': 'var(--crit)', 'CẮT LỖ': 'var(--crit)', 'GIẢM TỶ TRỌNG': 'var(--serious)',
  'CHỐT LỜI MỘT PHẦN': 'var(--warn)', 'MUA THÊM': 'var(--good)', 'GIỮ': 'var(--c1)', 'THEO DÕI': 'var(--c8)',
  'MUA': 'var(--good)', 'CHỜ MUA': 'var(--warn)', 'TRÁNH': 'var(--crit)' };
const WATCH_ACTIONS = ['MUA', 'CHỜ MUA', 'THEO DÕI', 'TRÁNH'];
const QUICK = {
  breakout: ['Vượt đỉnh 20 phiên', (x) => x.breakout],
  oversold: ['RSI dưới 30', (x) => x.rsi != null && x.rsi < 30],
  overbought: ['RSI trên 70', (x) => x.rsi > 70],
  above50: ['Giá trên MA50', (x) => x.ma50 && x.price > x.ma50],
  volume: ['Khối lượng đột biến', (x) => x.vol_ratio >= 1.5],
};

const noFilter = () => ({ q: '', sector: '', floor: '', action: '', trend: '', pl: '', quick: '', sort: 'code', dir: -1,
  side: '', year: '', kind: '', when: '', scope: '', limit: 100 });
const state = { portfolio: null, report: null, quotes: {}, index: null, quoteAt: null, quoteError: false, run: null, tab: 'home', pass: '', f: noFilter() };
const cfg = JSON.parse(localStorage.getItem('cfg') || '{}');
if (!cfg.repo && location.hostname.endsWith('.github.io'))
  cfg.repo = location.hostname.split('.')[0] + '/' + location.pathname.split('/')[1];
const saveCfg = () => localStorage.setItem('cfg', JSON.stringify(cfg));

function msg(text, bad) {
  const m = $('#msg');
  m.textContent = text;
  m.className = bad ? 'bad' : '';
  m.hidden = !text;
}

// ---------- GitHub ----------
async function gh(path, opts = {}) {
  const headers = { Accept: 'application/vnd.github+json', ...opts.headers };
  if (cfg.token) headers.Authorization = 'Bearer ' + cfg.token;
  return fetch(`https://api.github.com/repos/${cfg.repo}/${path}`, { ...opts, headers, cache: 'no-store' });
}

async function readFile(name) {
  const r = cfg.token
    ? await gh(`contents/data/${name}`, { headers: { Accept: 'application/vnd.github.raw+json' } })
    : await fetch(`https://raw.githubusercontent.com/${cfg.repo}/main/data/${name}?t=${Date.now()}`);
  if (r.status === 404) return null;
  if (r.status === 401) throw new Error('Token không đúng hoặc đã hết hạn.');
  if (!r.ok) throw new Error(`Không tải được ${name} (HTTP ${r.status})`);
  return r.text();
}

async function writeFile(name, text) {
  if (!cfg.token) throw new Error('Chưa có GitHub token (mục Cài đặt)');
  const cur = await gh(`contents/data/${name}`);
  if (!cur.ok && cur.status !== 404) throw new Error('GitHub từ chối: HTTP ' + cur.status);
  const sha = cur.ok ? (await cur.json()).sha : undefined;
  const r = await gh(`contents/data/${name}`, {
    method: 'PUT',
    body: JSON.stringify({ message: 'cập nhật dữ liệu', content: b64(new TextEncoder().encode(text)), sha }),
  });
  if (!r.ok) throw new Error('Không ghi được lên GitHub: HTTP ' + r.status);
}

async function loadRun() {
  if (!cfg.repo) return;
  try {
    const r = await gh('actions/workflows/daily.yml/runs?per_page=1');
    if (r.ok) state.run = (await r.json()).workflow_runs[0] || null;
  } catch { /* chỉ để hiển thị trạng thái */ }
}

async function savePortfolio() {
  const p = state.portfolio;
  p.watch ||= [];
  Object.assign(p, computeHoldings(p.trades, p.manual, p.overrides), { updated: new Date().toISOString() });
  localStorage.setItem('portfolio', await encryptJson(p, state.pass));
  if (cfg.token && cfg.repo) {
    await writeFile('portfolio.enc', localStorage.getItem('portfolio'));
    msg('Đã lưu lên GitHub.');
  } else msg('Đã lưu trên máy này. Thêm GitHub token để cập nhật hàng ngày thấy được danh mục.');
}

const empty = () => ({ trades: [], manual: [], watch: [], overrides: {}, holdings: [], issues: [] });

async function load() {
  let p = null, r = null;
  if (cfg.repo) [p, r] = await Promise.all([readFile('portfolio.enc'), readFile('report.enc')]);
  // Lấy bản mới hơn giữa GitHub và máy này (máy chưa có token chỉ lưu được tại chỗ).
  const local = localStorage.getItem('portfolio');
  const remote = p ? await decryptJson(p, state.pass) : null;
  const mine = local ? await decryptJson(local, state.pass).catch(() => null) : null;
  state.portfolio = (mine && (!remote || mine.updated > remote.updated) ? mine : remote) || empty();
  state.portfolio.watch ||= [];
  state.report = r ? await decryptJson(r, state.pass) : null;
}

async function unlock(pass) {
  state.pass = pass;
  msg('Đang giải mã…');
  try {
    await load();
  } catch (e) {
    msg(e.name === 'OperationError' ? 'Sai mật khẩu.' : e.message, true);
    return;
  }
  if ($('#remember').checked) localStorage.setItem('pass', pass);
  $('#lock').hidden = true;
  $('#app').hidden = false;
  msg('');
  if (!state.portfolio.holdings.length) state.tab = 'set';
  render();
  await Promise.all([loadQuotes(), loadRun()]);
  refreshView();
}

// ---------- Giá trực tiếp (bảng giá VPS; TCBS không cho web ngoài truy cập) ----------
const FLOORS = { STO: 'HOSE', STX: 'HNX', UPX: 'UPCOM' };

async function loadQuotes() {
  const p = state.portfolio;
  const codes = p ? uniq([...p.holdings, ...(p.watch || [])].map((x) => x.code)) : [];
  if (!codes.length) return;
  try {
    const r = await fetch(`https://bgapidatafeed.vps.com.vn/getliststockdata/${codes.join(',')}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    for (const q of await r.json()) {
      const ref = q.r * 1000, price = (q.lastPrice || q.r) * 1000;
      if (!price) continue;
      state.quotes[q.sym] = { price: Math.round(price), change: ref ? (price / ref - 1) * 100 : 0, ref: Math.round(ref),
        ceil: Math.round(q.c * 1000), low: Math.round(q.f * 1000), high: +q.highPrice * 1000, bottom: +q.lowPrice * 1000,
        volume: q.lot * 10, floor: FLOORS[q.marketId] };
    }
    state.quoteAt = new Date();
    state.quoteError = false;
  } catch {
    state.quoteError = true;
  }
  try {
    const [d] = await (await fetch('https://bgapidatafeed.vps.com.vn/getlistindexdetail/10', { cache: 'no-store' })).json();
    state.index = { close: d.cIndex, change: (d.cIndex / d.oIndex - 1) * 100 };
  } catch { /* giữ số cũ */ }
}

// Giờ giao dịch theo giờ Việt Nam, thứ 2 đến thứ 6.
function marketOpen() {
  const vn = new Date(Date.now() + 7 * 36e5);
  const min = vn.getUTCHours() * 60 + vn.getUTCMinutes();
  return vn.getUTCDay() % 6 !== 0 && min >= 540 && min <= 905;
}

// Vẽ lại mà không làm mất thao tác đang dở.
function refreshView() {
  header();
  if (!['home', 'board', 'rec', 'hold', 'signal', 'watch'].includes(state.tab)) return;
  if ([...document.querySelectorAll('#watch input')].some((i) => i.value)) return;
  if (['INPUT', 'SELECT'].includes(document.activeElement?.tagName) || $('#view details[open]')) return;
  const left = $('.scroll')?.scrollLeft;
  render();
  if (left) $('.scroll').scrollLeft = left;
}

setInterval(async () => {
  if ($('#app').hidden || document.hidden || !marketOpen()) return;
  await loadQuotes();
  refreshView();
}, 20000);

// ---------- Dữ liệu hiển thị ----------
function rows() {
  const stocks = Object.fromEntries((state.report?.stocks || []).map((s) => [s.code, s]));
  const list = state.portfolio.holdings.map((h) => {
    const live = state.quotes[h.code];
    const s = { ...stocks[h.code], ...(live && { price: live.price, change: live.change, ref: live.ref, ceil: live.ceil, low: live.low,
      high: live.high, bottom: live.bottom, volume: live.volume, floor: stocks[h.code]?.floor || live.floor }) };
    const cost = h.avg * h.qty;
    const value = s.price ? s.price * h.qty : cost;
    return { ...s, ...h, value, cost, gain: s.price ? value - cost : null,
      pnl: s.price && cost ? ((value - cost) / cost) * 100 : null,
      today: s.price ? (value * s.change) / (100 + s.change) : null,
      act: s.ai?.action || s.rule?.action || null, sector: s.sector || 'Chưa phân ngành' };
  });
  const total = sum(list, (x) => x.value);
  for (const x of list) x.weight = total ? (x.value / total) * 100 : 0;
  return list;
}

function filtered() {
  const f = state.f;
  const list = rows().filter((x) =>
    (!f.q || x.code.includes(f.q.toUpperCase())) &&
    (!f.sector || x.sector === f.sector) && (!f.floor || x.floor === f.floor) &&
    (!f.action || x.act === f.action) && (!f.trend || x.trend === f.trend) &&
    (!f.pl || (f.pl === 'gain' ? x.pnl > 0 : f.pl === 'loss' ? x.pnl < 0 : x.pnl <= -20)) &&
    (!f.quick || QUICK[f.quick][1](x)));
  const k = f.sort;
  return list.sort((a, b) => k === 'code' ? a.code.localeCompare(b.code) * -f.dir
    : k === 'act' ? (ACTIONS.indexOf(a.act) - ACTIONS.indexOf(b.act)) * -f.dir || b.value - a.value
    : ((a[k] ?? -Infinity) - (b[k] ?? -Infinity)) * f.dir);
}

// Mã đang theo dõi (chưa mua): ghép phân tích trong báo cáo với giá trực tiếp.
function watchRows() {
  const rep = Object.fromEntries((state.report?.watch || []).map((s) => [s.code, s]));
  return (state.portfolio.watch || []).map((w) => {
    const live = state.quotes[w.code], s = rep[w.code] || {};
    return { ...s, ...(live && { price: live.price, change: live.change, floor: s.floor || live.floor }), ...w,
      analyzed: !!s.rule, act: s.ai?.action || s.rule?.action || null, sector: s.sector || '' };
  }).sort((a, b) => a.code.localeCompare(b.code));
}
// Mã theo dõi chưa nắm giữ, để đưa thêm vào lịch quyền và tin tức.
const watchOnly = () => watchRows().filter((w) => !state.portfolio.holdings.some((h) => h.code === w.code));

// ---------- Thành phần ----------
const kpi = (label, value, sub, color, c = '') =>
  `<div class="kpi" style="--k:${color}"><span>${label}</span><b class="${c}">${value}</b><small class="${c}">${sub || '&nbsp;'}</small></div>`;
const tag = (a) => (a ? `<span class="tag ${a === 'CHỐT LỜI MỘT PHẦN' ? 'dark' : ''}" style="--k:${ACTION_COLOR[a]}">${esc(a)}</span>` : '<span class="soft">chưa có</span>');
const option = (value, label, cur) => `<option value="${esc(value)}"${value === cur ? ' selected' : ''}>${esc(label)}</option>`;
const select = (key, all, items) =>
  `<select data-f="${key}">${option('', all, state.f[key])}${items.map((i) => Array.isArray(i) ? option(i[0], i[1], state.f[key]) : option(i, i, state.f[key])).join('')}</select>`;
const search = (ph) => `<input type="search" data-f="q" placeholder="${ph}" value="${esc(state.f.q)}">`;

function stockFilters(quick) {
  const all = rows();
  return `<section class="card filters">${search('🔍 Tìm mã')}
    ${select('sector', 'Mọi ngành', uniq(all.map((x) => x.sector)))}
    ${select('floor', 'Mọi sàn', uniq(all.map((x) => x.floor)))}
    ${select('action', 'Mọi khuyến nghị', ACTIONS)}
    ${select('trend', 'Mọi xu hướng', ['Tăng', 'Đi ngang', 'Giảm'])}
    ${select('pl', 'Lãi và lỗ', [['gain', 'Đang lãi'], ['loss', 'Đang lỗ'], ['deep', 'Lỗ trên 20%']])}
    <select data-f="sort">${[['code', 'Xếp: mã A→Z'], ['value', 'Xếp: giá trị'], ['pnl', 'Xếp: % lãi/lỗ'], ['change', 'Xếp: biến động hôm nay'], ['act', 'Xếp: khuyến nghị'], ['rsi', 'Xếp: RSI']].map(([v, l]) => option(v, l, state.f.sort)).join('')}</select>
    <button data-reset="1">Xoá lọc</button>
    ${quick ? `<div class="chips">${Object.entries(QUICK).map(([k, [label]]) => `<button class="chip ${state.f.quick === k ? 'on' : ''}" data-quick="${k}">${label}</button>`).join('')}</div>` : ''}
  </section>`;
}

function spark(a) {
  if (!a || a.length < 2) return '';
  const min = Math.min(...a), max = Math.max(...a);
  const pts = a.map((v, i) => `${((i / (a.length - 1)) * 100).toFixed(1)},${(28 - ((v - min) / (max - min || 1)) * 28).toFixed(1)}`).join(' ');
  return `<svg class="spark ${cls(a[a.length - 1] - a[0])}" viewBox="0 -1 100 30" preserveAspectRatio="none" data-tip="60 phiên: thấp ${vnd(min)}, cao ${vnd(max)}"><polyline points="${pts}"/></svg>`;
}

function donut(parts) {
  const total = sum(parts, (p) => p.value);
  if (!total) return '<p class="muted">Chưa có dữ liệu</p>';
  let at = 0;
  const arcs = parts.map((p) => {
    const share = (p.value / total) * 100;
    const arc = `<circle r="15.915" cx="21" cy="21" fill="none" stroke="${p.color}" stroke-width="7" stroke-dasharray="${Math.max(share - 0.5, 0.2)} ${100 - Math.max(share - 0.5, 0.2)}" stroke-dashoffset="${25 - at}" data-tip="${esc(p.label)}: ${short(p.value)} (${share.toFixed(1)}%)"/>`;
    at += share;
    return arc;
  }).join('');
  return `<div class="donut"><svg viewBox="0 0 42 42">${arcs}<text x="21" y="22.5" text-anchor="middle" font-size="4.6" font-weight="700" fill="currentColor">${short(total)}</text></svg>
    <div class="legend">${parts.map((p) => `<div style="--k:${p.color}"><i></i><span>${esc(p.label)}</span><b>${((p.value / total) * 100).toFixed(1)}%</b></div>`).join('')}</div></div>`;
}

// 7 nhóm lớn nhất giữ màu riêng, phần còn lại gộp "Khác".
function allocation(list, key) {
  const groups = {};
  for (const x of list) groups[x[key]] = (groups[x[key]] || 0) + x.value;
  const sorted = Object.entries(groups).sort((a, b) => b[1] - a[1]);
  const parts = sorted.slice(0, 7).map(([label, value], i) => ({ label, value, color: `var(--c${i + 1})` }));
  const rest = sum(sorted.slice(7), (g) => g[1]);
  if (rest) parts.push({ label: 'Khác', value: rest, color: 'var(--c8)' });
  return parts;
}

function bars(items, fmt) {
  const max = Math.max(...items.map((i) => Math.abs(i.value)), 1);
  return items.map((i) => `<div class="bar" data-tip="${esc(i.tip || i.label + ': ' + fmt(i.value))}"><b>${esc(i.label)}</b>
    <div class="track"><div class="fill" style="--w:${(Math.abs(i.value) / max) * 100}%;--k:${i.value >= 0 ? 'var(--good)' : 'var(--crit)'}"></div></div>
    <span class="${cls(i.value)}">${fmt(i.value)}</span></div>`).join('') || '<p class="muted">Chưa có dữ liệu</p>';
}

const newsItem = (n) => `<li>${n.code ? `<span class="soft">${esc(n.code)}</span>` : '<span class="soft">Thị trường</span>'}<span class="muted">${dmy(n.date)}</span><br>
  <a href="${safeUrl(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a></li>`;

// ---------- Các màn hình ----------
function viewHome() {
  const all = rows(), rep = state.report;
  const priced = all.filter((x) => x.gain != null);
  const value = sum(all, (x) => x.value), cost = sum(priced, (x) => x.cost);
  const gain = sum(priced, (x) => x.gain), today = sum(priced, (x) => x.today);
  const has = priced.length > 0, index = state.index || rep?.index;
  const byGain = [...priced].sort((a, b) => b.gain - a.gain);
  const gbar = (x) => ({ label: x.code, value: x.gain, tip: `${x.code}: ${vnd(x.gain)} đ (${pctOr(x.pnl)})` });
  const acts = ACTIONS.map((a) => [a, all.filter((x) => x.act === a).length]).filter((a) => a[1]);
  const top = [...all].sort((a, b) => b.value - a.value);
  const top5 = value ? (sum(top.slice(0, 5), (x) => x.value) / value) * 100 : 0;
  return `<div class="kpis">
    ${kpi(has ? 'Giá trị danh mục' : 'Giá trị (theo giá vốn)', short(value), vnd(value) + ' đ', 'var(--c1)')}
    ${kpi('Lãi/lỗ tạm tính', has ? short(gain) : '—', has && cost ? pct((gain / cost) * 100) : 'chờ cập nhật giá', 'var(--c7)', cls(gain))}
    ${kpi('Hôm nay', has ? short(today) : '—', has && value ? pct((today / (value - today)) * 100) : '', 'var(--c3)', cls(today))}
    ${kpi('Số mã', all.length, `Top 5 chiếm ${top5.toFixed(0)}%`, 'var(--c2)')}
    ${kpi('VN-Index', index ? vnd(index.close) : '—', index ? `${pct(index.change)}${rep?.index ? ' · xu hướng ' + rep.index.trend.toLowerCase() : ''}` : '', 'var(--c4)', cls(index?.change))}
  </div>
  ${!rep ? '<section class="card">⏳ <b>Chưa có khuyến nghị, ngành và tin tức.</b> Xem trạng thái cập nhật ở đầu trang, rồi vào Cài đặt bấm "Cập nhật ngay".</section>' : ''}
  ${rep ? `<section class="card"><h3>🤖 Nhận định</h3>${rep.ai ? `<p>${esc(rep.ai.market)}</p><p>${esc(rep.ai.summary)}</p><ol>${rep.ai.priorities.map((p) => `<li>${esc(p)}</li>`).join('')}</ol>`
    : `<p class="muted">Chưa có nhận định của Claude: ${esc(rep.ai_error || 'chưa cấu hình ANTHROPIC_API_KEY')}.</p>`}</section>` : ''}
  ${acts.length ? `<section class="card"><h3>Phân bố khuyến nghị</h3><div class="stack">${acts.map(([a, n]) => `<i style="--n:${n};--k:${ACTION_COLOR[a]}" data-tip="${a}: ${n} mã"></i>`).join('')}</div>
    <div class="chips">${acts.map(([a, n]) => `<button class="chip" data-goto="${a}">${tag(a)} ${n} mã</button>`).join('')}</div></section>` : ''}
  <div class="two">
    <section class="card"><h3>Tỷ trọng theo ngành</h3>${donut(allocation(all, 'sector'))}</section>
    <section class="card"><h3>Tỷ trọng theo mã</h3>${donut(allocation(all, 'code'))}</section>
    ${has ? `<section class="card"><h3>🚀 Lãi nhiều nhất</h3>${bars(byGain.filter((x) => x.gain > 0).slice(0, 8).map(gbar), short)}</section>
    <section class="card"><h3>🔻 Lỗ nhiều nhất</h3>${bars(byGain.filter((x) => x.gain < 0).reverse().slice(0, 8).map(gbar), short)}</section>` : ''}
  </div>`;
}

function viewWatch() {
  const all = watchRows();
  const list = all.filter((x) => (!state.f.q || x.code.includes(state.f.q.toUpperCase())) && (!state.f.action || x.act === state.f.action));
  const waiting = all.filter((x) => !x.analyzed).length;
  const gap = (x) => (x.target && x.price ? (x.price <= x.target ? '<b class="up">✅ Đã về giá muốn mua</b>'
    : `còn cao hơn ${((x.price / x.target - 1) * 100).toFixed(1)}%`) : '');
  return `<section class="card"><h3>➕ Thêm mã cần theo dõi</h3><form id="watch">
      <div class="formgrid"><input name="codes" placeholder="Mã, vd: FPT, HPG, MWG" required autocapitalize="characters">
      <input name="target" type="number" min="0" placeholder="Giá muốn mua (đồng)">
      <input name="note" placeholder="Lý do quan tâm"></div><button class="primary">Thêm vào danh sách</button></form>
      <p class="muted">Nhập nhiều mã cùng lúc được. Giá muốn mua và lý do chỉ áp dụng khi thêm một mã. Nhập lại mã đã có để sửa.</p></section>
    ${waiting ? `<section class="card">⏳ <b>${waiting} mã chưa có khuyến nghị.</b> <button id="run" class="primary">Phân tích ngay</button>
      <p class="muted">Mất khoảng 2 phút. App cũng tự phân tích vào 15:45 các ngày thứ 2 đến thứ 6.</p></section>` : ''}
    ${all.length ? `<section class="card filters">${search('🔍 Tìm mã')}${select('action', 'Mọi khuyến nghị', WATCH_ACTIONS)}
      <button data-reset="1">Xoá lọc</button>${waiting ? '' : '<button id="run">Phân tích lại</button>'}</section>` : '<section class="card">Chưa theo dõi mã nào.</section>'}
    <div class="grid">${list.map((x) => `<section class="card rec" style="--k:${ACTION_COLOR[x.act] || 'var(--c8)'}">
      <div class="line"><span class="code">${esc(x.code)}</span>${tag(x.act)}</div>
      <div><span class="soft">${esc(x.floor || '?')}</span>${x.sector ? `<span class="soft">${esc(x.sector)}</span>` : ''}</div>
      <div class="line"><span><b>${x.price ? vnd(x.price) : '—'}</b> <span class="${cls(x.change)}">${pctOr(x.change)}</span></span>
        ${x.analyzed ? `<span>Xu hướng <b>${esc(x.trend)}</b> · RSI ${x.rsi ?? '—'}</span>` : ''}</div>
      ${x.target ? `<p>Giá muốn mua <b>${vnd(x.target)}</b> · ${gap(x)}</p>` : ''}
      ${x.note ? `<p class="muted">📝 ${esc(x.note)}</p>` : ''}
      ${spark(x.spark)}
      ${x.ai ? `<p>${esc(x.ai.reason)}</p><p class="muted">⚠️ ${esc(x.ai.risk)}</p><p class="muted">🎯 ${esc(x.ai.levels)}</p>`
        : x.analyzed ? `<p>${esc(x.rule.reasons[0])}</p>${x.rule.levels ? `<p class="muted">🎯 ${esc(x.rule.levels)}</p>` : ''}` : ''}
      ${x.analyzed ? `<details><summary class="muted">Tất cả tín hiệu${x.ai ? ' · quy tắc: ' + esc(x.rule.action) : ''}</summary><ul>${x.rule.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></details>` : ''}
      <button class="link" data-unwatch="${esc(x.code)}">Bỏ theo dõi</button>
    </section>`).join('')}</div>
    <p class="muted">Khuyến nghị do máy tạo, chỉ để tham khảo.</p>`;
}

async function addWatch(form) {
  const f = Object.fromEntries(new FormData(form));
  const codes = uniq(f.codes.toUpperCase().split(/[\s,;.]+/));
  if (!codes.length) return;
  // Hỏi bảng giá để loại mã gõ sai; không tải được thì vẫn nhận.
  let known = null;
  try {
    const ask = codes.filter((c) => /^[A-Z0-9]{3}$/.test(c));
    if (ask.length) known = new Set((await (await fetch(`https://bgapidatafeed.vps.com.vn/getliststockdata/${ask.join(',')}`, { cache: 'no-store' })).json()).map((q) => q.sym));
  } catch { /* bỏ qua */ }
  const good = codes.filter((c) => /^[A-Z0-9]{3}$/.test(c) && (!known || known.has(c)));
  const bad = codes.filter((c) => !good.includes(c));
  if (!good.length) throw new Error('Không tìm thấy mã: ' + bad.join(', '));
  const list = (state.portfolio.watch ||= []);
  for (const code of good) {
    const extra = codes.length === 1 ? { target: num(f.target) || null, note: f.note.trim() } : {};
    const old = list.find((w) => w.code === code);
    if (old) Object.assign(old, extra);
    else list.push({ code, target: null, note: '', ...extra });
  }
  form.reset();
  document.activeElement?.blur();
  await savePortfolio(); await loadQuotes(); render();
  if (bad.length) msg('Đã thêm. Không tìm thấy mã: ' + bad.join(', '), true);
}

// Chờ lượt cập nhật vừa gọi chạy xong rồi tải báo cáo mới.
async function followRun(previous) {
  for (let i = 0; i < 24; i++) {
    await new Promise((done) => setTimeout(done, 15000));
    await loadRun();
    header();
    const r = state.run;
    if (r && r.id !== previous && r.status === 'completed') {
      if (r.conclusion !== 'success') return msg('Lần cập nhật bị lỗi.', true);
      await load(); await loadQuotes(); render();
      return msg('Đã cập nhật xong.');
    }
  }
}

function viewRec() {
  const list = filtered().filter((x) => x.act);
  if (!state.report) return '<section class="card">Chưa có báo cáo. Vào Cài đặt bấm "Cập nhật ngay".</section>';
  return `${stockFilters(false)}<p class="muted count">${list.length} mã</p><div class="grid">
  ${list.map((x) => `<section class="card rec" style="--k:${ACTION_COLOR[x.act]}">
    <div class="line"><span class="code">${esc(x.code)}</span>${tag(x.act)}</div>
    <div><span class="soft">${esc(x.floor || '?')}</span><span class="soft">${esc(x.sector)}</span></div>
    <div class="line"><span><b>${vnd(x.price)}</b> <span class="${cls(x.change)}">${pct(x.change)}</span></span>
      <span>Lãi/lỗ <b class="${cls(x.pnl)}">${pctOr(x.pnl)}</b></span></div>
    ${spark(x.spark)}
    ${x.ai ? `<p>${esc(x.ai.reason)}</p><p class="muted">⚠️ ${esc(x.ai.risk)}</p><p class="muted">🎯 ${esc(x.ai.levels)}</p>` : `<p>${esc(x.rule.reasons[0] || '')}</p>`}
    <details><summary class="muted">Tất cả tín hiệu${x.ai ? ' · quy tắc: ' + esc(x.rule.action) : ''}</summary><ul>${x.rule.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></details>
  </section>`).join('')}</div>
  <p class="muted">Khuyến nghị do máy tạo, chỉ để tham khảo.</p>`;
}

const th = (key, label) => `<th data-sort="${key}" class="${state.f.sort === key ? 'on' : ''}">${label}${state.f.sort === key ? (state.f.dir < 0 ? ' ▼' : ' ▲') : ''}</th>`;

function viewHold() {
  const list = filtered();
  const value = sum(list, (x) => x.value), gain = sum(list, (x) => x.gain), cost = sum(list.filter((x) => x.gain != null), (x) => x.cost);
  return `${stockFilters(false)}
  <div class="kpis">${kpi('Giá trị đang lọc', short(value), `${list.length} mã`, 'var(--c1)')}
    ${kpi('Vốn', short(sum(list, (x) => x.cost)), '', 'var(--c2)')}
    ${kpi('Lãi/lỗ', cost ? short(gain) : '—', cost ? pct((gain / cost) * 100) : '', 'var(--c7)', cls(gain))}</div>
  <p class="muted count">Chạm một dòng để sửa số lượng, giá vốn. Chạm tiêu đề cột để sắp xếp.</p>
  <section class="card scroll"><table><tr>${th('code', 'Mã')}<th>SL</th><th>Giá vốn</th><th>Giá</th>${th('change', 'Hôm nay')}${th('value', 'Giá trị')}<th>Tỷ trọng</th>${th('pnl', '% Lãi/lỗ')}<th>Lãi/lỗ</th>${th('act', 'Khuyến nghị')}</tr>
  ${list.map((x) => `<tr data-edit="${esc(x.code)}"><td><b>${esc(x.code)}</b><br><span class="muted">${esc(x.floor || '')}</span></td>
    <td>${vnd(x.qty)}</td><td>${vnd(x.avg)}</td><td>${x.price ? vnd(x.price) : '—'}</td><td class="${cls(x.change)}">${pctOr(x.change)}</td>
    <td>${short(x.value)}</td><td>${x.weight.toFixed(1)}%</td><td class="${cls(x.pnl)}">${pctOr(x.pnl)}</td>
    <td class="${cls(x.gain)}">${x.gain == null ? '—' : short(x.gain)}</td><td>${tag(x.act)}</td></tr>`).join('')}</table></section>`;
}

const priceClass = (x, v) => (!v ? '' : v >= x.ceil ? 'ceil' : v <= x.low ? 'floorp' : v > x.ref ? 'up' : v < x.ref ? 'down' : 'ref');

function viewBoard() {
  const list = filtered().filter((x) => x.ref);
  const cell = (x, v) => `<td class="${priceClass(x, v)}">${v ? vnd(v) : '—'}</td>`;
  return `${stockFilters(false)}
  <p class="muted count">${list.length} mã · <span class="ceil">Trần</span> · <span class="up">Tăng</span> · <span class="ref">Tham chiếu</span> · <span class="down">Giảm</span> · <span class="floorp">Sàn</span> · nguồn: bảng giá VPS</p>
  ${state.quoteError ? '<section class="card down">Không tải được giá trực tiếp, đang hiện số lần trước.</section>' : ''}
  <section class="card scroll"><table><tr>${th('code', 'Mã')}<th>Trần</th><th>Sàn</th><th>TC</th><th>Giá khớp</th><th>+/−</th>${th('change', '%')}<th>Cao</th><th>Thấp</th><th>Khối lượng</th><th>Lãi/lỗ hôm nay</th></tr>
  ${list.map((x) => `<tr><td><b class="${priceClass(x, x.price)}">${esc(x.code)}</b><br><span class="muted">${esc(x.floor || '')}</span></td>
    <td class="ceil">${vnd(x.ceil)}</td><td class="floorp">${vnd(x.low)}</td><td class="ref">${vnd(x.ref)}</td>
    <td class="${priceClass(x, x.price)}"><b>${vnd(x.price)}</b></td><td class="${priceClass(x, x.price)}">${x.price > x.ref ? '+' : ''}${vnd(x.price - x.ref)}</td>
    <td class="${priceClass(x, x.price)}">${pct(x.change)}</td>${cell(x, x.high)}${cell(x, x.bottom)}<td>${vnd(x.volume)}</td>
    <td class="${cls(x.today)}">${x.today == null ? '—' : short(x.today)}</td></tr>`).join('')}</table></section>`;
}

function viewSignal() {
  if (!state.report) return '<section class="card">Chưa có dữ liệu giá.</section>';
  const list = filtered().filter((x) => x.price);
  const gap = (x, ma) => (ma ? (x.price / ma - 1) * 100 : null);
  const cell = (n) => `<td class="${cls(n)}">${pctOr(n)}</td>`;
  return `${stockFilters(true)}<p class="muted count">${list.length} mã</p>
  <section class="card scroll"><table><tr>${th('code', 'Mã')}${th('change', 'Hôm nay')}<th>Xu hướng</th>${th('rsi', 'RSI')}<th>So MA20</th><th>So MA50</th><th>So MA200</th><th>So đỉnh 3 tháng</th><th>KL / TB20</th><th>60 phiên</th></tr>
  ${list.map((x) => `<tr><td><b>${esc(x.code)}</b><br><span class="muted">${vnd(x.price)}</span></td>${cell(x.change)}
    <td class="${x.trend === 'Tăng' ? 'up' : x.trend === 'Giảm' ? 'down' : ''}">${x.trend === 'Tăng' ? '▲' : x.trend === 'Giảm' ? '▼' : '▶'} ${esc(x.trend)}</td>
    <td>${x.rsi ?? '—'}</td>${cell(gap(x, x.ma20))}${cell(gap(x, x.ma50))}${cell(gap(x, x.ma200))}${cell(gap(x, x.high60))}
    <td>${x.vol_ratio != null ? x.vol_ratio.toFixed(1) + '×' : '—'}</td><td style="min-width:110px">${spark(x.spark)}</td></tr>`).join('')}</table></section>`;
}

function viewEvents() {
  const f = state.f, today = new Date().toLocaleDateString('sv');
  const all = [...rows(), ...watchOnly()].flatMap((x) => (x.events || []).map((e) => ({ ...e, code: x.code })));
  const list = all.filter((e) => (!f.q || e.code.includes(f.q.toUpperCase())) && (!f.kind || e.type === f.kind)
    && (!f.when || (f.when === 'next') === (e.date >= today))).sort((a, b) => b.date.localeCompare(a.date));
  return `<section class="card filters">${search('🔍 Tìm mã')}${select('kind', 'Mọi loại quyền', uniq(all.map((e) => e.type)))}
    ${select('when', 'Mọi thời điểm', [['next', 'Sắp diễn ra'], ['past', 'Đã qua (45 ngày)']])}<button data-reset="1">Xoá lọc</button></section>
  <section class="card scroll"><table><tr><th>Mã</th><th>Ngày GDKHQ</th><th>Loại</th><th>Nội dung</th></tr>
  ${list.map((e) => `<tr><td><b>${esc(e.code)}</b></td><td>${dmy(e.date)}${e.date >= today ? '<br><span class="tag" style="--k:var(--c1)">sắp tới</span>' : ''}</td><td>${esc(e.type)}</td>
    <td class="left">${esc(e.note)}${e.expect ? `<br><b class="up">${esc(e.expect)}</b>` : ''}</td></tr>`).join('') || '<tr><td colspan="4">Không có sự kiện phù hợp</td></tr>'}</table></section>`;
}

function viewNews() {
  const f = state.f;
  const company = [...rows(), ...watchOnly()].flatMap((x) => (x.news || []).map((n) => ({ ...n, code: x.code, sector: x.sector })));
  const all = [...company, ...(state.report?.market_news || [])].sort((a, b) => b.date.localeCompare(a.date));
  const q = f.q.toLowerCase();
  const list = all.filter((n) => (!q || (n.code || '').toLowerCase() === q || n.title.toLowerCase().includes(q))
    && (!f.sector || n.sector === f.sector) && (!f.scope || (f.scope === 'company') === !!n.code));
  return `<section class="card filters">${search('🔍 Mã hoặc từ khoá')}${select('scope', 'Tất cả nguồn', [['company', 'Tin doanh nghiệp'], ['market', 'Tin thị trường']])}
    ${select('sector', 'Mọi ngành', uniq(company.map((n) => n.sector)))}<button data-reset="1">Xoá lọc</button></section>
  <p class="muted count">${list.length} tin</p><section class="card"><ul class="feed">${list.slice(0, 150).map(newsItem).join('') || '<li>Không có tin phù hợp</li>'}</ul></section>`;
}

const allTrades = () => [...state.portfolio.trades, ...state.portfolio.manual.map((t) => ({ ...t, manual: true }))];
const years = (list) => uniq(list.map((t) => t.date?.slice(0, 4))).reverse();

function viewLog() {
  const f = state.f, all = allTrades();
  const list = all.filter((t) => (!f.q || t.code.includes(f.q.toUpperCase())) && (!f.side || t.side === f.side)
    && (!f.year || t.date?.startsWith(f.year))).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return `<details class="card"><summary><b>➕ Ghi giao dịch mới</b></summary><form id="add" style="margin-top:10px">
    <div class="formgrid"><select name="side">${option('buy', 'Mua')}${option('sell', 'Bán')}</select>
    <input name="code" placeholder="Mã" maxlength="3" required pattern="[A-Za-z0-9]{3}">
    <input name="date" type="date" required value="${new Date().toLocaleDateString('sv')}">
    <input name="qty" type="number" min="1" placeholder="Số lượng" required>
    <input name="price" type="number" min="0" placeholder="Giá (đồng)" required>
    <input name="fee" type="number" min="0" placeholder="Phí + thuế">
    <input name="note" placeholder="Lý do mua/bán, bài học…"></div><button class="primary">Lưu giao dịch</button></form></details>
  <section class="card filters">${search('🔍 Tìm mã')}${select('side', 'Mua và bán', [['buy', 'Chỉ mua'], ['sell', 'Chỉ bán']])}
    ${select('year', 'Mọi năm', years(all))}<button data-reset="1">Xoá lọc</button></section>
  <div class="kpis">${kpi('Số lệnh', vnd(list.length), '', 'var(--c1)')}
    ${kpi('Tổng mua', short(sum(list.filter((t) => t.side === 'buy'), (t) => t.qty * t.price)), '', 'var(--c3)')}
    ${kpi('Tổng bán', short(sum(list.filter((t) => t.side === 'sell'), (t) => t.qty * t.price)), '', 'var(--c2)')}</div>
  <section class="card scroll"><table><tr><th>Ngày</th><th>Mã</th><th>Lệnh</th><th>Số lượng</th><th>Giá</th><th>Phí + thuế</th><th>Lãi/lỗ</th><th>Ghi chú</th></tr>
  ${list.slice(0, f.limit).map((t) => `<tr><td>${dmy(t.date)}</td><td><b>${esc(t.code)}</b></td>
    <td><span class="tag" style="--k:${t.side === 'buy' ? 'var(--c1)' : 'var(--c2)'}">${t.side === 'buy' ? 'MUA' : 'BÁN'}</span></td>
    <td>${vnd(t.qty)}</td><td>${vnd(t.price)}</td><td>${vnd(t.fee || 0)}</td><td class="${cls(t.pl)}">${t.pl != null ? short(t.pl) : ''}</td>
    <td class="left">${esc(t.note || '')}${t.manual ? ` <button class="link" data-del="${t.row}">Xoá</button>` : ''}</td></tr>`).join('')}</table></section>
  ${list.length > f.limit ? '<button data-more="1">Xem thêm</button>' : ''}`;
}

function viewPerf() {
  const f = state.f;
  const done = allTrades().filter((t) => t.pl != null && t.date);
  const list = done.filter((t) => !f.year || t.date.startsWith(f.year));
  const byCode = {}, byYear = {};
  for (const t of list) byCode[t.code] = (byCode[t.code] || 0) + t.pl;
  for (const t of done) byYear[t.date.slice(0, 4)] = (byYear[t.date.slice(0, 4)] || 0) + t.pl;
  const ranked = Object.entries(byCode).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  const wins = list.filter((t) => t.pl > 0);
  return `<section class="card filters">${select('year', 'Mọi năm', years(done))}<button data-reset="1">Xoá lọc</button></section>
  <div class="kpis">${kpi('Lãi/lỗ đã chốt', short(sum(list, (t) => t.pl)), '', 'var(--c7)', cls(sum(list, (t) => t.pl)))}
    ${kpi('Tỷ lệ lệnh bán có lãi', list.length ? ((wins.length / list.length) * 100).toFixed(0) + '%' : '—', `${wins.length}/${list.length} lệnh`, 'var(--c3)')}
    ${kpi('Tổng lãi', short(sum(wins, (t) => t.pl)), '', 'var(--c6)', 'up')}
    ${kpi('Tổng lỗ', short(sum(list.filter((t) => t.pl < 0), (t) => t.pl)), '', 'var(--c2)', 'down')}</div>
  <div class="two"><section class="card"><h3>Theo năm</h3>${bars(Object.keys(byYear).sort().map((y) => ({ label: y, value: byYear[y] })), short)}</section>
    <section class="card"><h3>Mã lãi nhiều nhất</h3>${bars(ranked.filter((r) => r.value > 0).slice(0, 10), short)}</section>
    <section class="card"><h3>Mã lỗ nhiều nhất</h3>${bars(ranked.filter((r) => r.value < 0).reverse().slice(0, 10), short)}</section></div>
  <p class="muted">Lấy theo cột "Lời lãi" trong file Excel; lệnh ghi trong app chưa tính vào đây.</p>`;
}

function viewSet() {
  const p = state.portfolio;
  return `<div class="two"><section class="card"><h3>1. Nạp file Excel</h3><p>${p.trades.length} giao dịch, ${p.holdings.length} mã đang giữ.</p>
    <input id="file" type="file" accept=".xlsx"></section>
  <section class="card stackform"><h3>2. Kết nối GitHub</h3>
    <input id="repo" placeholder="tên-tài-khoản/tên-repo" value="${esc(cfg.repo || '')}">
    <input id="token" type="password" placeholder="Fine-grained token (Contents + Actions: Read and write)" value="${esc(cfg.token || '')}">
    <button id="savecfg">Lưu kết nối</button><button id="run" class="primary">Cập nhật ngay</button></section></div>
  <section class="card"><h3>🔑 GitHub báo sai mật khẩu?</h3>
    <ol><li><button id="copypass">Sao chép mật khẩu đang dùng</button></li>
    <li>Mở <a href="https://github.com/${esc(cfg.repo || '')}/settings/secrets/actions" target="_blank" rel="noopener noreferrer">trang secrets</a>, bấm cây bút cạnh APP_PASSPHRASE, dán (Ctrl+V), bấm Update secret.</li>
    <li>Quay lại đây bấm <b>Cập nhật ngay</b>.</li></ol></section>
  <section class="card"><h3>Dữ liệu cần kiểm tra</h3><ul>${p.issues.map((i) => `<li>${esc(i)}</li>`).join('') || '<li>Không có</li>'}</ul></section>
  <section class="card"><button id="logout">Khoá app và quên mật khẩu, token trên máy này</button></section>`;
}

const VIEWS = { watch: viewWatch, home: viewHome, board: viewBoard, rec: viewRec, hold: viewHold, signal: viewSignal, events: viewEvents, news: viewNews, log: viewLog, perf: viewPerf, set: viewSet };

function header() {
  const run = state.run, rep = state.report;
  let status = '';
  if (run) {
    const at = new Date(run.created_at).toLocaleString('vi-VN');
    status = run.status !== 'completed' ? `<span class="pill">⏳ Đang cập nhật…</span>`
      : run.conclusion === 'success' ? `<span class="pill">✅ Cập nhật thành công ${at}</span>`
      : `<span class="pill bad">❌ Lần cập nhật ${at} bị lỗi</span>`;
  }
  $('#title').textContent = TITLES[state.tab];
  const live = state.quoteAt ? `<span class="pill">${marketOpen() ? '🟢 Giá trực tiếp' : 'Giá chốt'} ${state.quoteAt.toLocaleTimeString('vi-VN')}</span>` : '';
  $('#sub').innerHTML = `${live}<span class="pill">${rep ? 'Báo cáo ' + esc(rep.generated) : 'Chưa có báo cáo'}</span>${status}`;
}

function render() {
  header();
  // Giữ vị trí con trỏ trong ô tìm kiếm khi vẽ lại.
  const typing = document.activeElement?.dataset?.f === 'q';
  $('#view').innerHTML = VIEWS[state.tab]();
  if (typing) {
    const el = $('[data-f="q"]');
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
}

function go(tab, preset = {}) {
  state.tab = tab;
  state.f = { ...noFilter(), ...preset };
  render();
  window.scrollTo(0, 0);
}

// ---------- Sự kiện ----------
async function attempt(fn) {
  try { await fn(); } catch (e) { msg(e.message, true); }
}

document.addEventListener('click', (ev) => attempt(async () => {
  if (ev.target.closest('#msg')) return msg('');
  const t = ev.target.closest('[data-tab],[data-goto],[data-reset],[data-quick],[data-sort],[data-more],[data-edit],[data-del],button');
  if (!t) return;
  const p = state.portfolio, f = state.f, d = t.dataset;
  if (d.tab) return go(d.tab);
  if (d.goto) return go('rec', { action: d.goto });
  if (d.reset) { state.f = noFilter(); return render(); }
  if (d.quick) { f.quick = f.quick === d.quick ? '' : d.quick; return render(); }
  if (d.sort) { f.dir = f.sort === d.sort ? -f.dir : -1; f.sort = d.sort; return render(); }
  if (d.more) { f.limit += 200; return render(); }
  if (d.unwatch) {
    if (!confirm(`Bỏ theo dõi ${d.unwatch}?`)) return;
    p.watch = p.watch.filter((w) => w.code !== d.unwatch);
    await savePortfolio(); return render();
  }
  if (d.edit) {
    const h = p.holdings.find((x) => x.code === d.edit);
    const q = prompt(`${d.edit}: số lượng thực tế (0 = đã bán hết, để trống = tính lại từ nhật ký)`, h.qty);
    if (q === null) return;
    if (q.trim() === '') delete p.overrides[d.edit];
    else {
      const c = prompt(`${d.edit}: giá vốn bình quân (đồng/cp)`, h.avg);
      if (c === null) return;
      p.overrides[d.edit] = { qty: num(q), cost: num(c) };
    }
    await savePortfolio(); return render();
  }
  if (d.del) {
    p.manual = p.manual.filter((x) => String(x.row) !== d.del);
    await savePortfolio(); return render();
  }
  if (t.id === 'savecfg') {
    cfg.repo = $('#repo').value.trim(); cfg.token = $('#token').value.trim(); saveCfg();
    // Không ghi đè danh mục đã có trên GitHub bằng danh mục rỗng.
    const remote = await readFile('portfolio.enc');
    if (!p.trades.length && !p.manual.length && !p.watch?.length && remote) { await load(); msg('Đã tải danh mục từ GitHub.'); }
    else if (p.trades.length || p.manual.length || p.watch?.length) await savePortfolio();
    else msg('Đã lưu kết nối.');
    await loadRun();
    return render();
  }
  if (t.id === 'run') {
    if (!cfg.token) throw new Error('Máy này chưa có token: vào Cài đặt, dán token rồi bấm "Lưu kết nối".');
    // Ghi lại danh mục bằng đúng mật khẩu đang dùng trước khi chạy.
    if (p.trades.length || p.manual.length || p.watch?.length) await savePortfolio();
    await loadRun();
    const previous = state.run?.id;
    const r = await gh('actions/workflows/daily.yml/dispatches',{ method: 'POST', body: JSON.stringify({ ref: 'main' }) });
    if (!r.ok) throw new Error('Không gọi được workflow: HTTP ' + r.status);
    msg('Đã yêu cầu cập nhật. Giữ app mở khoảng 2 phút, kết quả sẽ tự hiện.');
    followRun(previous);
  }
  if (t.id === 'copypass') {
    await navigator.clipboard.writeText(state.pass);
    msg('Đã sao chép. Dán ngay vào APP_PASSPHRASE trên GitHub.');
  }
  if (t.id === 'logout'){ localStorage.clear(); location.reload(); }
}));

const setFilter = (el) => { state.f[el.dataset.f] = el.value; if (el.dataset.f === 'sort') state.f.dir = -1; render(); };

document.addEventListener('input', (ev) => { if (ev.target.dataset.f === 'q') setFilter(ev.target); });

document.addEventListener('change', (ev) => attempt(async () => {
  const el = ev.target;
  if (el.id === 'file' && el.files[0]) {
    msg('Đang đọc file…');
    state.portfolio.trades = parseTrades(await readXlsx(await el.files[0].arrayBuffer()));
    await savePortfolio(); await loadQuotes(); render();
  } else if (el.dataset.f && el.dataset.f !== 'q') setFilter(el);
}));

document.addEventListener('submit', (ev) => {
  ev.preventDefault();
  attempt(async () => {
    if (ev.target.id === 'unlock') {
      const pass = $('#pass').value;
      if (pass.length < 12) return msg('Mật khẩu cần ít nhất 12 ký tự.', true);
      return unlock(pass);
    }
    if (ev.target.id === 'watch') return addWatch(ev.target);
    const f = Object.fromEntries(new FormData(ev.target));
    state.portfolio.manual.push({ row: Date.now(), side: f.side, code: f.code.toUpperCase(), date: f.date,
      qty: num(f.qty), price: num(f.price), fee: num(f.fee), note: f.note });
    await savePortfolio(); render();
  });
});

// Chú giải khi rê chuột hoặc chạm vào biểu đồ.
document.addEventListener('pointermove', (ev) => {
  const t = ev.target.closest?.('[data-tip]'), tip = $('#tip');
  tip.hidden = !t;
  if (!t) return;
  tip.textContent = t.dataset.tip;
  tip.style.left = Math.min(ev.clientX + 12, innerWidth - 250) + 'px';
  tip.style.top = ev.clientY + 14 + 'px';
});

if (localStorage.getItem('pass')) unlock(localStorage.getItem('pass'));
