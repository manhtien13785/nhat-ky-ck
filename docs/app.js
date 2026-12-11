const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vnd = (n) => Math.round(n).toLocaleString('vi-VN');
const short = (n) => (Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(2) + ' tỷ' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + ' tr' : vnd(n));
const pct = (n) => (n > 0 ? '+' : '') + n.toFixed(1) + '%';
const cls = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');
const dmy = (d) => (d ? d.split('-').reverse().join('/') : '?');
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? esc(u) : '#');

const state = { portfolio: null, report: null, tab: 'rec', pass: '', filter: '' };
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

async function savePortfolio() {
  const p = state.portfolio;
  Object.assign(p, computeHoldings(p.trades, p.manual, p.overrides), { updated: new Date().toISOString() });
  localStorage.setItem('portfolio', await encryptJson(p, state.pass));
  if (cfg.token && cfg.repo) {
    await writeFile('portfolio.enc', localStorage.getItem('portfolio'));
    msg('Đã lưu lên GitHub.');
  } else msg('Đã lưu trên máy này. Thêm GitHub token để cập nhật hàng ngày thấy được danh mục.');
}

const empty = () => ({ trades: [], manual: [], overrides: {}, holdings: [], issues: [] });

async function load() {
  let p = null, r = null;
  if (cfg.repo) {
    [p, r] = await Promise.all([readFile('portfolio.enc'), readFile('report.enc')]);
  }
  // Lấy bản mới hơn giữa GitHub và máy này (máy chưa có token chỉ lưu được tại chỗ).
  const local = localStorage.getItem('portfolio');
  const remote = p ? await decryptJson(p, state.pass) : null;
  const mine = local ? await decryptJson(local, state.pass).catch(() => null) : null;
  state.portfolio = (mine && (!remote || mine.updated > remote.updated) ? mine : remote) || empty();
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
  if (!state.portfolio.trades.length) state.tab = 'set';
  render();
}

// ---------- Hiển thị ----------
const rows = () => {
  const stocks = Object.fromEntries((state.report?.stocks || []).map((s) => [s.code, s]));
  return state.portfolio.holdings.map((h) => {
    const s = stocks[h.code] || {};
    const value = s.price ? s.price * h.qty : 0;
    const cost = h.avg * h.qty;
    return { ...h, ...s, qty: h.qty, avg: h.avg, value, cost, pnl: s.price && cost ? ((value - cost) / cost) * 100 : null };
  });
};

function spark(a) {
  if (!a || a.length < 2) return '';
  const min = Math.min(...a), max = Math.max(...a), w = 100, h = 28;
  const pts = a.map((v, i) => `${((i / (a.length - 1)) * w).toFixed(1)},${(h - ((v - min) / (max - min || 1)) * h).toFixed(1)}`).join(' ');
  return `<svg class="spark ${cls(a[a.length - 1] - a[0])}" viewBox="0 -1 ${w} ${h + 2}" preserveAspectRatio="none"><polyline points="${pts}"/></svg>`;
}

const actionClass = (a) => (/BÁN|CẮT|GIẢM|CHỐT/.test(a || '') ? 'down' : /MUA/.test(a || '') ? 'up' : '');
const rank = (a) => ['BÁN', 'CẮT LỖ', 'GIẢM TỶ TRỌNG', 'CHỐT LỜI MỘT PHẦN', 'MUA THÊM', 'GIỮ', 'THEO DÕI'].indexOf(a);

function viewRec() {
  const rep = state.report;
  if (!rep) return '<p class="card">Chưa có báo cáo. Nạp file Excel ở mục Cài đặt, sau đó bấm "Cập nhật ngay".</p>';
  const list = rows().filter((x) => x.price).map((x) => ({ ...x, act: x.ai?.action || x.rule?.action }))
    .sort((a, b) => rank(a.act) - rank(b.act) || b.value - a.value);
  const ai = rep.ai;
  return `<p class="muted">Dữ liệu lúc ${esc(rep.generated)}</p>
  <section class="card"><h3>VN-Index ${esc(rep.index?.close ?? '?')} <span class="${cls(rep.index?.change)}">${rep.index ? pct(rep.index.change) : ''}</span> · ${esc(rep.index?.trend ?? '')}</h3>
  ${ai ? `<p>${esc(ai.market)}</p><p>${esc(ai.summary)}</p><ul>${ai.priorities.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`
    : `<p class="muted">Chưa có nhận định của Claude: ${esc(rep.ai_error || 'chưa cấu hình ANTHROPIC_API_KEY')}. Bên dưới là khuyến nghị theo quy tắc.</p>`}</section>
  ${list.map((x) => `<section class="card">
    <div class="line"><b>${esc(x.code)}</b><span class="tag ${actionClass(x.act)}">${esc(x.act)}</span></div>
    <div class="line"><span>${vnd(x.price)} <span class="${cls(x.change)}">${pct(x.change)}</span></span>
      <span>Lãi/lỗ <b class="${cls(x.pnl)}">${x.pnl == null ? '—' : pct(x.pnl)}</b></span></div>
    ${x.ai ? `<p>${esc(x.ai.reason)}</p><p class="muted">Rủi ro: ${esc(x.ai.risk)}</p><p class="muted">${esc(x.ai.levels)}</p>` : ''}
    <details><summary>Tín hiệu kỹ thuật · ${esc(x.trend)}${x.ai && x.rule ? ' · quy tắc: ' + esc(x.rule.action) : ''}</summary>
      <ul>${(x.rule?.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>${spark(x.spark)}</details>
  </section>`).join('')}
  <p class="muted">Khuyến nghị do máy tạo, chỉ để tham khảo. Bạn tự quyết định và chịu rủi ro khi giao dịch.</p>`;
}

function viewHold() {
  const list = rows().sort((a, b) => b.value - a.value);
  const value = list.reduce((a, x) => a + x.value, 0);
  const cost = list.filter((x) => x.price).reduce((a, x) => a + x.cost, 0);
  return `<section class="card"><div class="line"><span>Giá trị</span><b>${vnd(value)}</b></div>
    <div class="line"><span>Vốn</span><b>${vnd(cost)}</b></div>
    <div class="line"><span>Lãi/lỗ tạm tính</span><b class="${cls(value - cost)}">${vnd(value - cost)}${cost ? ' (' + pct(((value - cost) / cost) * 100) + ')' : ''}</b></div></section>
  <p class="muted">Chạm vào một mã để sửa số lượng/giá vốn cho khớp với tài khoản.</p>
  <table><tr><th>Mã</th><th>SL / Vốn</th><th>Giá</th><th>Lãi/lỗ</th></tr>
  ${list.map((x) => `<tr data-edit="${esc(x.code)}"><td><b>${esc(x.code)}</b><br><span class="muted">${value ? ((x.value / value) * 100).toFixed(1) + '%' : ''}</span></td>
    <td>${vnd(x.qty)}<br><span class="muted">${vnd(x.avg)}</span></td>
    <td>${x.price ? vnd(x.price) : 'không có giá'}<br><span class="${cls(x.change)}">${x.price ? pct(x.change) : ''}</span></td>
    <td class="${cls(x.pnl)}">${x.pnl == null ? '—' : pct(x.pnl)}<br><span>${x.price ? short(x.value - x.cost) : ''}</span></td></tr>`).join('')}</table>`;
}

function viewNews() {
  const list = rows();
  const events = list.flatMap((x) => (x.events || []).map((e) => ({ ...e, code: x.code }))).sort((a, b) => a.date.localeCompare(b.date));
  const news = list.flatMap((x) => (x.news || []).map((n) => ({ ...n, code: x.code }))).sort((a, b) => b.date.localeCompare(a.date));
  const market = state.report?.market_news || [];
  const item = (n) => `<li><span class="muted">${dmy(n.date)}</span> ${n.code ? `<b>${esc(n.code)}</b> ` : ''}<a href="${safeUrl(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a></li>`;
  return `<section class="card"><h3>Quyền (ngày GDKHQ)</h3><ul>${events.map((e) => `<li><b>${esc(e.code)}</b> ${dmy(e.date)} · ${esc(e.type)}: ${esc(e.note)}${e.expect ? ` <b>${esc(e.expect)}</b>` : ''}</li>`).join('') || '<li>Không có</li>'}</ul></section>
  <section class="card"><h3>Tin doanh nghiệp (7 ngày)</h3><ul>${news.slice(0, 80).map(item).join('') || '<li>Không có</li>'}</ul></section>
  <section class="card"><h3>Tin thị trường</h3><ul>${market.map(item).join('') || '<li>Không có</li>'}</ul></section>`;
}

function viewLog() {
  const p = state.portfolio;
  const all = [...p.trades, ...p.manual.map((t) => ({ ...t, manual: true }))];
  const years = {};
  for (const t of all) if (t.pl != null && t.date) years[t.date.slice(0, 4)] = (years[t.date.slice(0, 4)] || 0) + t.pl;
  const f = state.filter;
  const list = all.filter((t) => !f || t.code.includes(f)).sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 200);
  return `<form id="add" class="card"><h3>Ghi giao dịch mới</h3>
    <div class="grid"><select name="side"><option value="buy">Mua</option><option value="sell">Bán</option></select>
    <input name="code" placeholder="Mã" maxlength="3" required pattern="[A-Za-z0-9]{3}">
    <input name="date" type="date" required value="${new Date().toLocaleDateString('sv')}">
    <input name="qty" type="number" min="1" placeholder="Số lượng" required>
    <input name="price" type="number" min="0" placeholder="Giá (đồng)" required>
    <input name="fee" type="number" min="0" placeholder="Phí + thuế"></div>
    <input name="note" placeholder="Lý do mua/bán, bài học…"><button>Lưu</button></form>
  <section class="card"><h3>Lãi/lỗ đã chốt theo năm (cột "Lời lãi")</h3>${Object.keys(years).sort().reverse().map((y) => `<div class="line"><span>${y}</span><b class="${cls(years[y])}">${vnd(years[y])}</b></div>`).join('')}</section>
  <input id="filter" placeholder="Lọc theo mã" value="${esc(f)}">
  <table><tr><th>Ngày</th><th>Lệnh</th><th>SL × Giá</th><th>Lãi/lỗ</th></tr>
  ${list.map((t) => `<tr><td>${dmy(t.date)}</td><td><b>${esc(t.code)}</b><br><span class="${t.side === 'buy' ? 'up' : 'down'}">${t.side === 'buy' ? 'Mua' : 'Bán'}</span></td>
    <td>${vnd(t.qty)} × ${vnd(t.price)}${t.note ? `<br><span class="muted">${esc(t.note)}</span>` : ''}${t.manual ? `<br><button class="link" data-del="${t.row}">Xoá</button>` : ''}</td>
    <td class="${cls(t.pl)}">${t.pl != null ? short(t.pl) : ''}</td></tr>`).join('')}</table>`;
}

function viewSet() {
  const p = state.portfolio;
  return `<section class="card"><h3>1. Nạp file Excel</h3><p>${p.trades.length} giao dịch, ${p.holdings.length} mã đang giữ.</p>
    <input id="file" type="file" accept=".xlsx"></section>
  <section class="card"><h3>2. Kết nối GitHub</h3>
    <input id="repo" placeholder="tên-tài-khoản/tên-repo" value="${esc(cfg.repo || '')}">
    <input id="token" type="password" placeholder="Fine-grained token (Contents + Actions: Read and write)" value="${esc(cfg.token || '')}">
    <button id="savecfg">Lưu kết nối</button> <button id="run">Cập nhật ngay</button></section>
  <section class="card"><h3>Dữ liệu cần kiểm tra</h3><ul>${p.issues.map((i) => `<li>${esc(i)}</li>`).join('') || '<li>Không có</li>'}</ul></section>
  <section class="card"><button id="logout">Khoá app và quên mật khẩu, token trên máy này</button></section>`;
}

function render() {
  $('#view').innerHTML = { rec: viewRec, hold: viewHold, news: viewNews, log: viewLog, set: viewSet }[state.tab]();
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
}

async function attempt(fn) {
  try { await fn(); } catch (e) { msg(e.message, true); }
}

document.addEventListener('click', (ev) => attempt(async () => {
  const t = ev.target;
  const p = state.portfolio;
  if (t.dataset.tab) { state.tab = t.dataset.tab; render(); return; }
  const edit = t.closest('[data-edit]');
  if (edit) {
    const code = edit.dataset.edit;
    const h = p.holdings.find((x) => x.code === code);
    const q = prompt(`${code}: số lượng thực tế (0 = đã bán hết, để trống = tính lại từ nhật ký)`, h.qty);
    if (q === null) return;
    if (q.trim() === '') delete p.overrides[code];
    else {
      const c = prompt(`${code}: giá vốn bình quân (đồng/cp)`, h.avg);
      if (c === null) return;
      p.overrides[code] = { qty: num(q), cost: num(c) };
    }
    await savePortfolio(); render();
  }
  if (t.dataset.del) {
    p.manual = p.manual.filter((x) => String(x.row) !== t.dataset.del);
    await savePortfolio(); render();
  }
  if (t.id === 'savecfg') {
    cfg.repo = $('#repo').value.trim(); cfg.token = $('#token').value.trim(); saveCfg();
    // Không ghi đè danh mục đã có trên GitHub bằng danh mục rỗng.
    const remote = await readFile('portfolio.enc');
    if (!p.trades.length && !p.manual.length && remote) { await load(); msg('Đã tải danh mục từ GitHub.'); }
    else if (p.trades.length || p.manual.length) await savePortfolio();
    else msg('Đã lưu kết nối.');
    render();
  }
  if (t.id === 'run') {
    if (!cfg.token) throw new Error('Máy này chưa có token: dán token vào ô phía trên rồi bấm "Lưu kết nối".');
    const r = await gh('actions/workflows/daily.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
    if (!r.ok) throw new Error('Không gọi được workflow: HTTP ' + r.status);
    msg('Đã yêu cầu cập nhật. Mở lại app sau vài phút.');
  }
  if (t.id === 'logout') { localStorage.clear(); location.reload(); }
}));

document.addEventListener('change', (ev) => attempt(async () => {
  if (ev.target.id === 'file' && ev.target.files[0]) {
    msg('Đang đọc file…');
    state.portfolio.trades = parseTrades(await readXlsx(await ev.target.files[0].arrayBuffer()));
    await savePortfolio(); render();
  }
  if (ev.target.id === 'filter') { state.filter = ev.target.value.trim().toUpperCase(); render(); }
}));

document.addEventListener('submit', (ev) => {
  ev.preventDefault();
  attempt(async () => {
    if (ev.target.id === 'unlock') {
      const pass = $('#pass').value;
      if (pass.length < 12) return msg('Mật khẩu cần ít nhất 12 ký tự.', true);
      return unlock(pass);
    }
    const f = Object.fromEntries(new FormData(ev.target));
    state.portfolio.manual.push({ row: Date.now(), side: f.side, code: f.code.toUpperCase(), date: f.date,
      qty: num(f.qty), price: num(f.price), fee: num(f.fee), note: f.note });
    await savePortfolio(); render();
  });
});

if (localStorage.getItem('pass')) unlock(localStorage.getItem('pass'));
