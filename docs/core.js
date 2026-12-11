// Đọc file .xlsx, tính danh mục đang nắm giữ, mã hoá dữ liệu. Không dùng thư viện ngoài.

// ---------- XLSX ----------
async function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  let e = u8.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('File không phải .xlsx hợp lệ');
  let p = dv.getUint32(e + 16, true);
  const files = {};
  for (let i = 0; i < dv.getUint16(e + 10, true); i++) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen));
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    files[name] = { method, data: u8.subarray(start, start + size) };
    p += 46 + nameLen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return async (name) => {
    const f = files[name];
    if (!f) return null;
    if (f.method === 0) return new TextDecoder().decode(f.data);
    const s = new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return await new Response(s).text();
  };
}

async function readXlsx(buf) {
  const get = await unzip(buf);
  const xml = (t) => new DOMParser().parseFromString(t, 'application/xml');
  const shared = [];
  const ss = await get('xl/sharedStrings.xml');
  if (ss) for (const si of xml(ss).getElementsByTagName('si')) {
    shared.push([...si.getElementsByTagName('t')]
      .filter((t) => t.parentNode.nodeName !== 'rPh').map((t) => t.textContent).join(''));
  }
  const rels = {};
  for (const r of xml(await get('xl/_rels/workbook.xml.rels')).getElementsByTagName('Relationship'))
    rels[r.getAttribute('Id')] = r.getAttribute('Target');
  const sheets = [];
  for (const s of xml(await get('xl/workbook.xml')).getElementsByTagName('sheet')) {
    const target = rels[s.getAttribute('r:id')].replace(/^\/?(xl\/)?/, 'xl/');
    const rows = [];
    for (const row of xml(await get(target)).getElementsByTagName('row')) {
      const cells = {};
      for (const c of row.getElementsByTagName('c')) {
        const col = c.getAttribute('r').replace(/\d+/g, '');
        const type = c.getAttribute('t');
        const v = c.getElementsByTagName('v')[0];
        let val = null;
        if (type === 'inlineStr') val = c.textContent;
        else if (v) val = type === 's' ? shared[+v.textContent]
          : (type === 'str' || type === 'e') ? v.textContent : Number(v.textContent);
        if (val !== null && val !== '') cells[col] = val;
      }
      rows.push({ r: +row.getAttribute('r'), cells });
    }
    sheets.push({ name: s.getAttribute('name'), rows });
  }
  return sheets;
}

// ---------- Nhật ký giao dịch ----------
const norm = (s) => String(s).normalize('NFC').trim().toLowerCase();
const num = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0);

function toDate(v) {
  if (typeof v === 'number') return new Date(Date.UTC(1899, 11, 30) + v * 864e5).toISOString().slice(0, 10);
  const m = String(v ?? '').trim().match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? '20' + m[3] : m[3];
  return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function parseTrades(sheets) {
  for (const sh of sheets) {
    const head = sh.rows.find((x) => Object.values(x.cells).some((v) => norm(v) === 'ngày mua'));
    if (!head) continue;
    const cols = Object.entries(head.cells).map(([c, v]) => [c, norm(v)]);
    const idx = (c) => [...c].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
    cols.sort((a, b) => idx(a[0]) - idx(b[0]));
    const buyStart = cols.findIndex((c) => c[1] === 'ngày mua');
    const sellStart = cols.findIndex((c) => c[1] === 'ngày bán');
    const find = (from, to, name) => cols.slice(from, to).find((c) => c[1] === name)?.[0];
    const B = (n) => find(buyStart, sellStart < 0 ? cols.length : sellStart, n);
    const S = (n) => (sellStart < 0 ? undefined : find(sellStart, cols.length, n));
    const b = { date: B('ngày mua'), code: B('mã cp'), qty: B('sl'), price: B('giá mua'), fee: B('phí mua') };
    const s = { date: S('ngày bán'), code: S('mã cp'), qty: S('sl'), remain: S('tồn'), price: S('giá bán'),
      fee: S('phí bán'), tax: S('thuế'), pl: S('lời lãi') };
    if (!b.code || !b.qty) throw new Error('Thiếu cột "Mã CP" hoặc "SL" bên phần mua');
    const trades = [];
    for (const { r, cells } of sh.rows) {
      if (r <= head.r) continue;
      for (const [side, m] of [['buy', b], ['sell', s]]) {
        const code = String(cells[m.code] ?? '').trim().toUpperCase();
        const qty = num(cells[m.qty]);
        if (!/^[A-Z0-9]{3}$/.test(code) || qty <= 0) continue;
        const t = { row: r, side, code, qty, date: toDate(cells[m.date]), price: num(cells[m.price]),
          fee: Math.round(num(cells[m.fee]) + (side === 'sell' ? num(cells[m.tax]) : 0)),
          textDate: typeof cells[m.date] === 'string' };
        if (side === 'sell') {
          if (cells[m.remain] !== undefined) t.remain = num(cells[m.remain]);
          if (cells[m.pl] !== undefined) t.pl = Math.round(num(cells[m.pl]));
        }
        trades.push(t);
      }
    }
    return trades;
  }
  throw new Error('Không tìm thấy dòng tiêu đề có cột "Ngày mua"');
}

const tradeKey = (t) => [t.side, t.code, t.date, t.qty, t.price].join('|');

// Tính số lượng đang giữ và giá vốn bình quân.
function computeHoldings(trades, manual = [], overrides = {}) {
  const codes = {};
  for (const t of trades) (codes[t.code] ||= []).push(t);
  const imported = new Set(trades.map(tradeKey));
  const extra = manual.filter((t) => !imported.has(tradeKey(t)));
  for (const t of extra) codes[t.code] ||= [];
  for (const c of Object.keys(overrides)) codes[c] ||= [];
  const holdings = [], issues = [];
  for (const [code, list] of Object.entries(codes)) {
    const sorted = [...list].sort((a, b) => (a.date || '').localeCompare(b.date || '')
      || (a.side === b.side ? a.row - b.row : a.side === 'buy' ? -1 : 1));
    let q = 0, cost = 0, bought = 0, sold = 0, buyCost = 0;
    for (const t of sorted) {
      if (t.side === 'buy') {
        const c = t.qty * t.price + t.fee;
        q += t.qty; cost += c; bought += t.qty; buyCost += c;
      } else {
        sold += t.qty;
        const out = Math.min(q, t.qty);
        if (q > 0) cost -= (cost * out) / q;
        q -= out;
      }
    }
    let qty = bought - sold;
    // Ưu tiên cột "Tồn" ở dòng bán cuối cùng trong file, cộng các lệnh mua sau ngày đó.
    // Dùng thứ tự dòng vì một số ngày trong file bị đảo ngày/tháng.
    const last = list.filter((t) => t.side === 'sell').sort((a, b) => a.row - b.row).pop();
    if (last && last.remain !== undefined) {
      const after = list.filter((t) => t.side === 'buy' && (t.date || '') > (last.date || ''));
      const byRemain = last.remain + after.reduce((a, t) => a + t.qty, 0);
      if (byRemain !== qty)
        issues.push(`${code}: tổng mua − tổng bán = ${qty}, theo cột "Tồn" = ${byRemain}. App dùng ${byRemain}.`);
      qty = byRemain;
    } else if (qty < 0) {
      issues.push(`${code}: bán nhiều hơn mua ${-qty} cp (thiếu dòng mua?).`);
    }
    let avg = q > 0 ? cost / q : bought > 0 ? buyCost / bought : 0;
    for (const t of extra.filter((x) => x.code === code)) {
      if (t.side === 'buy') {
        const base = Math.max(qty, 0);
        avg = (avg * base + t.qty * t.price + t.fee) / (base + t.qty);
        qty = base + t.qty;
      } else qty -= t.qty;
    }
    const o = overrides[code];
    if (o) { qty = o.qty; if (o.cost != null) avg = o.cost; }
    if (qty > 0) holdings.push({ code, qty, avg: Math.round(avg) });
  }
  holdings.sort((a, b) => b.qty * b.avg - a.qty * a.avg);
  const texts = trades.filter((t) => t.textDate).length;
  if (texts) issues.push(`${texts} dòng có ngày nhập dạng chữ (đã đọc theo ngày/tháng/năm).`);
  const free = trades.filter((t) => t.side === 'buy' && !t.price).length;
  if (free) issues.push(`${free} dòng mua không có giá: coi là cổ phiếu thưởng/cổ tức (giá 0).`);
  return { holdings, issues };
}

// ---------- Mã hoá (AES-256-GCM, khoá PBKDF2) ----------
const ITER = 600000;
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(pass, salt) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, raw,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptJson(obj, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pass, salt);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data)) });
}
async function decryptJson(text, pass) {
  const box = JSON.parse(text);
  const key = await deriveKey(pass, unb64(box.salt));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.data));
  return JSON.parse(new TextDecoder().decode(plain));
}
