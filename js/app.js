'use strict';
/* Остаток — учёт штук: приход, списание, продажи, долги, выписка.
   Считаем только штуки: цен, сумм и прибыли в приложении нет.
   Данные лежат в браузере (localStorage, ключ KEY) и в фоне уходят на сервер.
   Операция (ops[]):
     in       { qty }                    — приход
     writeoff { qty, reason }            — списание (не на продажу)
     sale     { qty, pay, note, payments[] }
              pay = card | cash | debt; долг — просто статус: возвращён, если в payments есть запись на все штуки
   Поля cost, base, disc, price остались в записях нулями — их ждёт таблица на сервере. */

const KEY = 'ostatok.v1';
const VERSION = '1.0';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => iso(new Date());
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);

const MONTHS = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень', 'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'];
const MON = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру'];
const MON_GEN = ['січня', 'лютого', 'березня', 'квітня', 'тра', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const PAY = { card: 'Картка', cash: 'Готівка', debt: 'У борг' };
const REASONS = ['Брак', 'Собі', 'Подарунок', 'Пробник', 'Інше'];
const cap = s => s[0].toUpperCase() + s.slice(1);

const ICON = {
  home: '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z"/>',
  stock: '<path d="M12 3v10m0 0l-4-4m4 4l4-4"/><path d="M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>',
  sales: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
  debts: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  orders: '<path d="M8 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2"/><path d="M9 3h6v4H9z"/><path d="M9 12h6m-6 4h4"/>',
  report: '<path d="M5 20V10m7 10V4m7 16v-7"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10l2 2M19 5l-2 2M7 17l-2 2"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.7M6.5 6.6A17 17 0 0 0 2 12s4 7 10 7a9.6 9.6 0 0 0 4-.9"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a3.75 3.75 0 0 1 0 7.5z"/>',
  left: '<path d="M15 5l-7 7 7 7"/>', right: '<path d="M9 5l7 7-7 7"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13"/>',
};
const ic = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;

/* ── Данные ── */
function fresh() {
  return {
    v: 1,
    settings: { lowStock: 10, debtDays: 14, pin: null, theme: 'auto' },
    // У стартового товара постоянный id и пустая метка времени: на новом устройстве он не затрёт товар с сервера
    products: [{ id: 'p1', name: 'Товар', price: 0, u: '' }],
    ops: [],
    gone: { products: {}, ops: {} },                 // удалённые записи: id → время удаления (нужно серверу)
    sync: { url: '', token: '', last: '', at: '' },  // подключение к серверу; last — время последнего удачного обмена
    settingsAt: '',
  };
}
const now = () => new Date().toISOString();
function normalize(s) {
  const f = fresh();
  s.settings = Object.assign(f.settings, s.settings);
  s.gone = Object.assign(f.gone, s.gone);
  s.sync = Object.assign(f.sync, s.sync);
  s.settingsAt = s.settingsAt || '';
  return s;
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.products && s.products.length && Array.isArray(s.ops)) {
      return normalize(s);
    }
  } catch (e) { /* повреждённые данные — начинаем с чистого листа, старое не трогаем */ }
  return fresh();
}
let state = load();
function saveLocal() {
  try { localStorage.setItem(KEY, JSON.stringify(state, (k, v) => k[0] === '_' ? undefined : v)); }
  catch (e) { toast('Не вдалося зберегти: пам’ять браузера заповнена', true); }
  D = derive();
}
function save() {
  saveLocal();
  scheduleSync();
}

/* Пересчёт остатков. Проходим операции по порядку дат. */
// Возврат долга считаем в штуках; старые записи с суммой переводим в штуки по цене сделки
const payQty = (op, p) => p.qty != null ? p.qty : op.price > 0 ? Math.round((p.amount || 0) / op.price) : 0;
function derive() {
  const stock = {};
  for (const p of state.products) stock[p.id] = { qty: 0, held: 0 };
  const sorted = [...state.ops].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.ts - b.ts);
  for (const op of sorted) {
    const s = stock[op.productId] || (stock[op.productId] = { qty: 0, held: 0 });
    if (op.type === 'in') { s.qty += op.qty; continue; }
    if (op.type === 'order') { s.held += op.qty; continue; }   // заказ: товар ещё на руках, остаток не меняется
    s.qty -= op.qty;
    if (op.type === 'sale') {
      op._paid = Math.min(op.qty, (op.payments || []).reduce((a, p) => a + payQty(op, p), 0));
      op._left = op.pay === 'debt' && op._paid < op.qty ? op.qty : 0;   // долг либо возвращён целиком, либо нет
    }
  }
  return { stock, sorted };
}
let D = derive();

const product = id => state.products.find(p => p.id === id);
const inScope = (op, pid) => !pid || pid === 'all' || op.productId === pid;

function stats(from, to, pid) {
  const r = { qty: 0, card: 0, cash: 0, debt: 0, debtOpen: 0, deals: 0, inQty: 0, offQty: 0, reasons: {} };
  for (const op of state.ops) {
    if (op.date < from || op.date > to || !inScope(op, pid)) continue;
    if (op.type === 'order') continue;
    if (op.type === 'in') r.inQty += op.qty;
    else if (op.type === 'writeoff') {
      r.offQty += op.qty;
      const k = op.reason || 'Інше';
      r.reasons[k] = (r.reasons[k] || 0) + op.qty;
    } else {
      r.deals++; r.qty += op.qty;
      r[op.pay] += op.qty;
      if (op.pay === 'debt') r.debtOpen += op._left || 0;
    }
  }
  return r;
}
function scopeStock(pid) {
  const ps = pid === 'all' ? state.products : [product(pid)].filter(Boolean);
  return { qty: ps.reduce((a, p) => a + D.stock[p.id].qty, 0), held: ps.reduce((a, p) => a + D.stock[p.id].held, 0) };
}
const ALL = ['0000-01-01', '9999-12-31'];
const free = pid => D.stock[pid].qty - D.stock[pid].held;   // сколько можно продать, не трогая заказы
const openOrders = pid => D.sorted.filter(o => o.type === 'order' && inScope(o, pid));
const openDebts = pid => D.sorted.filter(o => o.type === 'sale' && o.pay === 'debt' && o._left > 0 && inScope(o, pid));

/* ── Формат ── */
const nf = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 });
const num = n => nf.format(Math.round(n));
const pcs = n => `${num(n)} шт`;
function fmtDate(s, long) {
  const d = parse(s), y = d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '';
  return `${d.getDate()} ${(long ? MON_GEN : MON)[d.getMonth()]}${y}`;
}
function dayTitle(s) {
  const t = today();
  return s === t ? 'Сьогодні' : s === addDays(t, -1) ? 'Вчора' : fmtDate(s, true);
}
function plural(n, a, b, c) { n = Math.abs(n) % 100; const k = n % 10; return n > 10 && n < 20 ? c : k === 1 ? a : k >= 2 && k <= 4 ? b : c; }

/* ── Периоды ── */
function range(type, anchor, custom) {
  const d = parse(anchor), y = d.getFullYear(), m = d.getMonth();
  if (type === 'day') return [anchor, anchor];
  if (type === 'week') { const a = addDays(anchor, -((d.getDay() + 6) % 7)); return [a, addDays(a, 6)]; }
  if (type === 'month') return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
  if (type === 'year') return [`${y}-01-01`, `${y}-12-31`];
  if (type === 'custom') return custom[0] <= custom[1] ? custom : [custom[1], custom[0]];
  return ['0000-01-01', '9999-12-31'];
}
function shift(type, anchor, dir) {
  const d = parse(anchor);
  if (type === 'day') return addDays(anchor, dir);
  if (type === 'week') return addDays(anchor, 7 * dir);
  if (type === 'month') return iso(new Date(d.getFullYear(), d.getMonth() + dir, 1));
  return iso(new Date(d.getFullYear() + dir, 0, 1));
}
function periodLabel(type, anchor, custom) {
  const d = parse(anchor);
  if (type === 'day') return dayTitle(anchor);
  if (type === 'week') { const [a, b] = range('week', anchor); return `${fmtDate(a)} – ${fmtDate(b)}`; }
  if (type === 'month') return `${cap(MONTHS[d.getMonth()])} ${d.getFullYear()}`;
  if (type === 'year') return String(d.getFullYear());
  if (type === 'custom') { const [a, b] = range('custom', anchor, custom); return `${fmtDate(a)} – ${fmtDate(b)}`; }
  return 'Весь час';
}
/* На какие столбики делить график: по дням или по месяцам. */
function buckets(type, from, to) {
  const ops = state.ops.filter(o => inScope(o, ui.scope));
  if (type === 'all') {
    if (!ops.length) return [];
    from = ops.reduce((a, o) => o.date < a ? o.date : a, today()); to = today();
  }
  const out = [];
  if (type === 'day') return out;
  if (type === 'year' || type === 'all' || daysBetween(from, to) > 62) {
    let d = parse(from); d = new Date(d.getFullYear(), d.getMonth(), 1);
    const end = parse(to);
    while (d <= end && out.length < 120) {
      const a = iso(d), b = iso(new Date(d.getFullYear(), d.getMonth() + 1, 0));
      out.push({ from: a < from ? from : a, to: b > to ? to : b, short: MON[d.getMonth()].slice(0, 3), label: `${cap(MONTHS[d.getMonth()])} ${d.getFullYear()}` });
      d = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    }
  } else {
    for (let s = from; s <= to; s = addDays(s, 1)) out.push({ from: s, to: s, short: String(parse(s).getDate()), label: fmtDate(s, true) });
  }
  for (const b of out) b.s = stats(b.from, b.to, ui.scope);
  return out;
}

/* ── Состояние интерфейса ── */
const VIEWS = [['home', 'Головна'], ['stock', 'Прихід'], ['sales', 'Продажі'], ['orders', 'Замовлення'], ['debts', 'Борги'], ['report', 'Виписка']];
const ui = {
  view: 'home', scope: state.products.length > 1 ? 'all' : state.products[0].id,
  homePeriod: 'month', stockTab: 'in', salesFilter: 'all',
  rep: { type: 'month', anchor: today(), custom: [addDays(today(), -29), today()] },
  sale: null, inForm: null, offForm: null,
};
function formProduct() { return ui.scope !== 'all' && product(ui.scope) ? ui.scope : state.products[0].id; }
function resetSale(keep) {
  const pid = keep && product(keep.pid) ? keep.pid : formProduct();
  ui.sale = { pid, qty: 1, pay: keep ? keep.pay : 'card', note: '', date: today() };
}
function resetStockForms() {
  const pid = formProduct();
  ui.inForm = { pid, qty: '', date: today() };
  ui.offForm = { pid, qty: 1, reason: REASONS[0], date: today() };
}
resetSale(); resetStockForms();

/* ── Мелкие блоки ── */
function toast(text, err) {
  const t = $('#toast'); t.textContent = text; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', err ? 3500 : 2400);
}
const productSelect = (name, val, always) => state.products.length < 2 && !always ? '' :
  `<label class="field"><span>Товар</span><select name="${name}">${state.products.map(p => `<option value="${p.id}" ${p.id === val ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>`;
const prodName = op => state.products.length > 1 ? ` · ${esc(product(op.productId)?.name || 'видалено')}` : '';

function opRow(op) {
  const st = state.settings;
  if (op.type === 'in') return `<button class="op" data-act="edit" data-id="${op.id}"><span class="mark">+</span>
    <span><span class="t">Прихід${prodName(op)}</span><br><span class="s">${fmtDate(op.date)}</span></span>
    <span class="r"><b>+${pcs(op.qty)}</b></span></button>`;
  if (op.type === 'writeoff') return `<button class="op" data-act="edit" data-id="${op.id}"><span class="mark">×</span>
    <span><span class="t">Списання${prodName(op)}</span><br><span class="s">${fmtDate(op.date)} · ${esc(op.reason || 'без причини')}</span></span>
    <span class="r"><b>−${pcs(op.qty)}</b></span></button>`;
  if (op.type === 'order') return `<button class="op" data-act="edit" data-id="${op.id}"><span class="mark">…</span>
    <span><span class="t">Замовлення${prodName(op)} <span class="badge order">ЗАМОВЛЕННЯ</span></span><br><span class="s">${[fmtDate(op.date), op.note ? esc(op.note) : 'ще не продано'].join(' · ')}</span></span>
    <span class="r"><b>${pcs(op.qty)}</b></span></button>`;
  const debt = op.pay === 'debt', open = debt && op._left > 0;
  const late = open && daysBetween(op.date, today()) > st.debtDays;
  const tag = open ? ` <span class="badge ${late ? 'late' : 'debt'}">БОРГ</span>` : debt ? ' <span class="badge ok">борг повернули</span>' : '';
  const sub = [fmtDate(op.date), debt ? (op.note ? esc(op.note) : 'у борг') : PAY[op.pay].toLowerCase()].filter(Boolean).join(' · ');
  return `<button class="op ${open ? 'debt' : ''}" data-act="edit" data-id="${op.id}"><span class="mark">−</span>
    <span><span class="t">Продаж${prodName(op)}${tag}</span><br><span class="s">${sub}</span></span>
    <span class="r"><b>${pcs(op.qty)}</b></span></button>`;
}
function opList(ops, withDays) {
  if (!ops.length) return '<div class="empty">Поки порожньо</div>';
  if (!withDays) return `<div class="ops">${ops.map(opRow).join('')}</div>`;
  let html = '', day = null;
  const groups = {};
  for (const o of ops) (groups[o.date] = groups[o.date] || []).push(o);
  for (const o of ops) {
    if (o.date === day) continue;
    day = o.date;
    const g = groups[day], sales = g.filter(x => x.type === 'sale');
    const q = sales.reduce((a, x) => a + x.qty, 0);
    html += `<div class="day"><span>${dayTitle(day)}</span><span>${sales.length ? `продано ${pcs(q)}` : ''}</span></div><div class="ops">${g.map(opRow).join('')}</div>`;
  }
  return html;
}

/* Форма продажи: штуки, способ оплаты, дата. */
function saleForm() {
  const f = ui.sale;
  return `<form class="form" data-form="sale" autocomplete="off">
    ${productSelect('pid', f.pid, true)}
    <label class="field"><span>Скільки штук</span>
      <div class="stepper"><button type="button" data-act="step" data-d="-1" aria-label="Менше">−</button>
      <input name="qty" type="number" inputmode="numeric" min="1" step="1" value="${f.qty}" required>
      <button type="button" data-act="step" data-d="1" aria-label="Більше">+</button></div></label>
    <div class="field"><span>Оплата</span><div class="seg full">
      ${['card', 'cash', 'debt'].map(p => `<label class="${p}"><input type="radio" name="pay" value="${p}" ${f.pay === p ? 'checked' : ''}><span>${PAY[p]}</span></label>`).join('')}
    </div></div>
    <label class="field"><span>Примітка</span><input name="note" type="text" maxlength="40" placeholder="Необов’язково" value="${esc(f.note)}"></label>
    <label class="field"><span>Дата</span><input name="date" type="date" value="${f.date}" max="${today()}" required></label>
    <div id="dealOut"></div>
    <button class="btn primary wide">Продати</button>
    <button type="button" class="btn outline wide" data-act="make-order">Відкласти як замовлення</button>
    <p class="caption" style="margin:0;text-align:center">Замовлення — товар ще на руках і грошей поки немає. Залишок не змінюється, поки замовлення не закрите.</p>
  </form>`;
}
function dealOut() {
  const f = ui.sale, el = $('#dealOut'); if (!el) return;
  const qty = Math.max(0, Math.floor(+f.qty || 0)), s = D.stock[f.pid];
  const can = s.qty - s.held, over = qty > can;
  el.innerHTML = `<div class="deal-out ${f.pay === 'debt' ? 'debt' : ''}">
    <div class="line"><span class="eyebrow">${f.pay === 'debt' ? 'У борг' : 'Продаємо'}</span><span class="sum">${pcs(qty)}</span></div>
    ${over ? `<div class="small down">${s.held ? 'Вільно' : 'В наявності'} лише ${pcs(Math.max(0, can))}</div>`
      : `<div class="line"><span class="small">Залишиться в наявності</span><span class="small">${pcs(s.qty - qty)}</span></div>`}
  </div>`;
}

/* ── Экраны ── */
const HOME_PERIODS = [['day', 'Сьогодні'], ['week', 'Тиждень'], ['month', 'Місяць'], ['all', 'Весь час']];
function viewHome() {
  const st = state.settings, sc = scopeStock(ui.scope), p = ui.scope === 'all' ? null : product(ui.scope);
  const low = sc.qty <= st.lowStock;
  const [from, to] = range(ui.homePeriod, today());
  const s = stats(from, to, ui.scope), all = stats(ALL[0], ALL[1], ui.scope);
  const debts = openDebts(ui.scope), debtQty = debts.reduce((a, o) => a + o._left, 0);
  const pl = HOME_PERIODS.find(x => x[0] === ui.homePeriod)[1].toLowerCase();
  const recent = D.sorted.filter(o => inScope(o, ui.scope)).slice(-6).reverse();
  const many = ui.scope === 'all' && state.products.length > 1;
  return `<section class="hero">
    <div class="hero-main">
      <div class="eyebrow">В наявності${p && state.products.length > 1 ? ' · ' + esc(p.name) : ''}${low && state.ops.length ? ' <span class="badge warn">закінчується</span>' : ''}</div>
      <div class="mega ${low && state.ops.length ? 'low' : ''}">${num(sc.qty)}<span class="unit">шт</span></div>
      ${state.ops.length
        ? `<p class="lead">За весь час прийшло <b>${pcs(all.inQty)}</b>, продано <b>${pcs(all.qty)}</b>, списано <b>${pcs(all.offQty)}</b>.</p>`
        : '<p class="lead">Почни з приходу: вкажи, скільки штук прийшло. Після цього можна продавати.</p>'}
      ${sc.held ? `<p class="lead"><a href="#orders">У замовленнях <b>${pcs(sc.held)}</b></a>, вільно <b>${pcs(sc.qty - sc.held)}</b>.</p>` : ''}
      <div class="hero-actions"><a class="btn" href="#stock" data-act="go-in">+ Прихід</a><a class="btn outline" href="#stock" data-act="go-off">Списати</a></div>
      ${many ? `<div class="rows" style="margin-top:20px">${state.products.map(x => `<div><span>${esc(x.name)}</span><b>${pcs(D.stock[x.id].qty)}</b></div>`).join('')}</div>` : ''}
    </div>
    <div class="card outlined"><div class="card-head"><h2>Продаж</h2></div>${saleForm()}</div>
  </section>
  <section class="split">
    <div class="card dark result">
      <div class="controls">
        <div class="seg">${HOME_PERIODS.map(([k, t]) => `<button data-act="home-period" data-v="${k}" class="${ui.homePeriod === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      </div>
      <div class="big">${pcs(s.qty)}</div>
      <div class="sub">Продано, ${pl}: ${num(s.deals)} ${plural(s.deals, 'угода', 'угоди', 'угод')}</div>
    </div>
    <div class="tiles">
      <div class="tile"><div class="eyebrow">На картку</div><div class="v">${pcs(s.card)}</div><div class="d">${pl}</div></div>
      <div class="tile"><div class="eyebrow">Готівкою</div><div class="v">${pcs(s.cash)}</div><div class="d">${pl}</div></div>
      <a class="tile ${debtQty ? 'peach' : ''}" href="#debts" style="text-decoration:none"><div class="eyebrow">У боргах</div><div class="v">${pcs(debtQty)}</div><div class="d">${debts.length ? `${debts.length} ${plural(debts.length, 'борг', 'борги', 'боргів')} не повернуто` : 'боргів немає'}</div></a>
      <div class="tile"><div class="eyebrow">Списано</div><div class="v">${pcs(s.offQty)}</div><div class="d">${pl}</div></div>
    </div>
  </section>
  <section class="card"><div class="card-head"><h2>Останні операції</h2><a class="btn small" href="#report">Виписка</a></div>${opList(recent)}</section>`;
}

/* Незакрытые заказы: закрываются одной кнопкой — способом оплаты. */
function viewOrders() {
  const list = openOrders(ui.scope).slice().reverse(), sum = list.reduce((a, o) => a + o.qty, 0);
  const cards = list.map(o => {
    const age = daysBetween(o.date, today());
    return `<div class="debt-card order">
      <div class="top"><div><span class="badge order">ЗАМОВЛЕННЯ</span>
        <div class="note" style="margin-top:8px">${esc(product(o.productId)?.name || 'Товар видалено')}</div>
        <div class="small muted">${o.note ? esc(o.note) + ' · ' : ''}${fmtDate(o.date)} · ${age === 0 ? 'сьогодні' : `${age} ${plural(age, 'день', 'дні', 'днів')} тому`}</div></div>
        <div class="left">${pcs(o.qty)}</div></div>
      <div class="small muted">Продано — як заплатили?</div>
      <div class="acts">${Object.entries(PAY).map(([k, t]) => `<button class="btn ${k === 'card' ? 'primary' : 'on-tint'} small" data-act="close-order" data-v="${k}" data-id="${o.id}">${t}</button>`).join('')}<button class="btn small on-tint" data-act="edit" data-id="${o.id}">Змінити</button></div>
    </div>`;
  }).join('');
  return `<section>
    <div class="card"><div class="eyebrow">Не закрито</div><div class="big">${pcs(sum)}</div>
      <div class="small">${list.length ? `${list.length} ${plural(list.length, 'замовлення', 'замовлення', 'замовлень')}, вільно ${pcs(scopeStock(ui.scope).qty - scopeStock(ui.scope).held)}` : 'Незакритих замовлень немає'}</div>
      <a class="btn outline" href="#sales" style="margin-top:16px">Нове замовлення</a></div>
  </section>
  ${list.length ? `<section class="debts">${cards}</section>` : ''}`;
}

function viewStock() {
  const tab = ui.stockTab, fi = ui.inForm, fo = ui.offForm;
  const pid = tab === 'in' ? fi.pid : fo.pid, s = D.stock[pid], all = stats(ALL[0], ALL[1], pid);
  const list = D.sorted.filter(o => o.type !== 'sale' && inScope(o, ui.scope)).reverse();
  const form = tab === 'in'
    ? `<form class="form" data-form="in" autocomplete="off">
        ${productSelect('pid', fi.pid)}
        <label class="field"><span>Штук прийшло</span><input name="qty" type="number" inputmode="numeric" min="1" step="1" value="${fi.qty}" placeholder="100" required></label>
        <label class="field"><span>Дата</span><input name="date" type="date" value="${fi.date}" max="${today()}" required></label>
        <div id="inOut"></div>
        <button class="btn primary wide">Додати прихід</button>
      </form>`
    : `<form class="form" data-form="off" autocomplete="off">
        ${productSelect('pid', fo.pid)}
        <label class="field"><span>Скільки штук не піде на продаж</span>
          <div class="stepper"><button type="button" data-act="step" data-d="-1" aria-label="Менше">−</button>
          <input name="qty" type="number" inputmode="numeric" min="1" step="1" value="${fo.qty}" required>
          <button type="button" data-act="step" data-d="1" aria-label="Більше">+</button></div></label>
        <div class="field"><span>Причина</span><div class="chips">${REASONS.map(r => `<button type="button" class="chip ${fo.reason === r ? 'on' : ''}" data-act="reason" data-v="${r}">${r}</button>`).join('')}</div></div>
        <label class="field"><span>Дата</span><input name="date" type="date" value="${fo.date}" max="${today()}" required></label>
        <div id="inOut"></div>
        <button class="btn primary wide">Списати</button>
      </form>`;
  return `<section class="split wide-left">
    <div class="card outlined">
      <div class="card-head"><div class="seg">${[['in', 'Прихід'], ['off', 'Списання']].map(([k, t]) => `<button data-act="stock-tab" data-v="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
      ${form}
    </div>
    <div class="tiles">
      <div class="tile dark"><div class="eyebrow">В наявності</div><div class="v">${pcs(s.qty)}</div><div class="d" style="color:inherit;opacity:.75">${esc(product(pid).name)}</div></div>
      <div class="tile"><div class="eyebrow">Прийшло всього</div><div class="v">${pcs(all.inQty)}</div><div class="d">списано ${pcs(all.offQty)}</div></div>
    </div>
  </section>
  <section class="card"><div class="card-head"><h2>Приходи та списання</h2></div>${opList(list, true)}</section>`;
}
function stockOut() {
  const el = $('#inOut'); if (!el) return;
  if (ui.stockTab === 'in') {
    const q = Math.max(0, Math.floor(+ui.inForm.qty || 0)), s = D.stock[ui.inForm.pid];
    el.innerHTML = `<div class="deal-out"><div class="line"><span class="eyebrow">Стане в наявності</span><span class="sum">${pcs(s.qty + q)}</span></div></div>`;
  } else {
    const q = Math.max(0, Math.floor(+ui.offForm.qty || 0)), s = D.stock[ui.offForm.pid];
    el.innerHTML = `<div class="deal-out"><div class="line"><span class="eyebrow">Списуємо</span><span class="sum">${pcs(q)}</span></div>
      ${q > s.qty - s.held ? `<div class="small down">${s.held ? 'Вільно' : 'В наявності'} лише ${pcs(Math.max(0, s.qty - s.held))}</div>` : `<div class="small">Залишиться ${pcs(s.qty - q)}</div>`}</div>`;
  }
}

function viewSales() {
  const f = ui.salesFilter;
  const list = D.sorted.filter(o => inScope(o, ui.scope) && (o.type === 'order' ? f === 'all' || f === 'order' : o.type === 'sale' && (f === 'all' || o.pay === f))).reverse();
  return `<section class="split wide-left">
    <div class="card outlined"><div class="card-head"><h2>Новий продаж</h2></div>${saleForm()}</div>
    <div class="card"><div class="card-head"><h2>Продажі</h2></div>
      <div class="chips" style="margin-bottom:8px">${[['all', 'Усі'], ['card', 'Картка'], ['cash', 'Готівка'], ['debt', 'У борг'], ['order', 'Замовлення']].map(([k, t]) => `<button class="chip ${f === k ? 'on' : ''}" data-act="sales-filter" data-v="${k}">${t}</button>`).join('')}</div>
      ${opList(list, true)}
    </div>
  </section>`;
}

function viewDebts() {
  const st = state.settings, open = openDebts(ui.scope);
  const closed = D.sorted.filter(o => o.type === 'sale' && o.pay === 'debt' && o._left <= 0 && inScope(o, ui.scope)).reverse();
  const sum = open.reduce((a, o) => a + o._left, 0);
  const late = open.filter(o => daysBetween(o.date, today()) > st.debtDays);
  const cards = open.map(o => {
    const age = daysBetween(o.date, today()), isLate = age > st.debtDays;
    return `<div class="debt-card">
      <div class="top"><div><span class="badge ${isLate ? 'late' : 'debt'}">${isLate ? 'БОРГ · прострочено' : 'БОРГ'}</span>
        <div class="note" style="margin-top:8px">${o.note ? esc(o.note) : 'Без примітки'}</div>
        <div class="small muted">${prodName(o) ? prodName(o).slice(3) + ' · ' : ''}${fmtDate(o.date)} · ${age === 0 ? 'сьогодні' : `${age} ${plural(age, 'день', 'дні', 'днів')} тому`}</div></div>
        <div class="left">${pcs(o._left)}</div></div>
      <div class="acts"><button class="btn primary small" data-act="repay" data-id="${o.id}">Повернув</button><button class="btn small on-tint" data-act="edit" data-id="${o.id}">Змінити</button></div>
    </div>`;
  }).join('');
  return `<section>
    <div class="card ${sum ? 'dark' : ''}"><div class="eyebrow">Не повернуто</div><div class="big">${pcs(sum)}</div>
      <div class="small">${open.length ? `${open.length} ${plural(open.length, 'борг', 'борги', 'боргів')}${late.length ? `, з них ${late.length} старші за ${st.debtDays} дн.` : ''}` : 'Усі борги повернуто'}</div>
      <a class="btn outline" href="#sales" data-act="new-debt" style="margin-top:16px">Продати у борг</a></div>
  </section>
  ${open.length ? `<section class="debts">${cards}</section>` : ''}
  <section class="card"><div class="card-head"><h2>Повернуті</h2></div>${opList(closed)}</section>`;
}

const REP_TYPES = [['day', 'День'], ['week', 'Тиждень'], ['month', 'Місяць'], ['year', 'Рік'], ['all', 'Весь час'], ['custom', 'Свої дати']];
function niceMax(v) { if (v <= 0) return 0; const p = 10 ** Math.floor(Math.log10(v)), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }
function barChart(bs) {
  const vals = bs.map(b => b.s.qty);
  const top = niceMax(Math.max(0, ...vals));
  if (!top) return '<div class="empty">За цей період продажів немає</div>';
  const ticks = top % 2 ? [top, 0] : [top, top / 2, 0];
  const step = Math.ceil(bs.length / 7);
  return `<div class="chart" role="img" aria-label="Продано штук за періодами">
    ${ticks.map(t => `<div class="tick ${t === 0 ? 'zero' : ''}" style="bottom:${t / top * 100}%"><span>${num(t)}</span></div>`).join('')}
    <div class="cols">${bs.map((b, i) => {
      const v = b.s.qty;
      const bar = v > 0 ? `<i class="cbar pos" style="bottom:0;height:${v / top * 100}%"></i>` : '';
      return `<div class="col" tabindex="0" data-tip="${esc(b.label)}|${esc(pcs(v))}">${bar}${i % step === 0 ? `<em>${b.short}</em>` : ''}</div>`;
    }).join('')}</div>
  </div>`;
}
function delta(cur, prev, what) {
  if (!prev) return '';
  const d = Math.round((cur - prev) / Math.abs(prev) * 100);
  if (!isFinite(d) || d === 0) return `<div class="d">як ${what}</div>`;
  return `<div class="d ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${Math.abs(d)}% до ${what}</div>`;
}
function viewReport() {
  const r = ui.rep, [from, to] = range(r.type, r.anchor, r.custom);
  const s = stats(from, to, ui.scope);
  const nav = ['day', 'week', 'month', 'year'].includes(r.type);
  const isNow = nav && range(r.type, today())[0] === from;
  let prev = null, prevName = '';
  if (nav) {
    const [pf, pt] = range(r.type, shift(r.type, r.anchor, -1));
    prev = stats(pf, pt, ui.scope);
    prevName = { day: 'минулого дня', week: 'минулого тижня', month: 'минулого місяця', year: 'минулого року' }[r.type];
  }
  const bs = buckets(r.type, from, to);
  const paySum = s.card + s.cash + s.debt;
  const pct = v => paySum ? Math.round(v / paySum * 100) + '%' : '—';
  const rows = bs.filter(b => b.s.qty || b.s.offQty || b.s.inQty);
  const reasons = Object.entries(s.reasons).sort((a, b) => b[1] - a[1]);
  const change = s.inQty - s.qty - s.offQty;
  const ops = D.sorted.filter(o => o.date >= from && o.date <= to && inScope(o, ui.scope)).reverse();
  return `<section class="card">
    <div class="chips no-print" style="margin-bottom:16px">${REP_TYPES.map(([k, t]) => `<button class="chip ${r.type === k ? 'on' : ''}" data-act="rep-type" data-v="${k}">${t}</button>`).join('')}</div>
    ${r.type === 'custom' ? `<div class="two no-print" style="margin-bottom:16px"><label class="field"><span>З</span><input type="date" data-custom="0" value="${r.custom[0]}"></label><label class="field"><span>По</span><input type="date" data-custom="1" value="${r.custom[1]}"></label></div>` : ''}
    <div class="period-nav">
      ${nav ? `<button class="icon-btn no-print" data-act="rep-shift" data-d="-1" aria-label="Раніше">${ic('left')}</button>` : ''}
      <h1>${periodLabel(r.type, r.anchor, r.custom)}</h1>
      ${nav ? `<button class="icon-btn no-print" data-act="rep-shift" data-d="1" aria-label="Пізніше" ${isNow ? 'disabled style="opacity:.3"' : ''}>${ic('right')}</button>` : ''}
    </div>
  </section>
  <section class="kpis">
    <div class="tile dark"><div class="eyebrow">Продано</div><div class="v">${pcs(s.qty)}</div><div class="d" style="color:inherit;opacity:.75">${num(s.deals)} ${plural(s.deals, 'угода', 'угоди', 'угод')}</div></div>
    <div class="tile"><div class="eyebrow">Динаміка</div><div class="v">${prev && prev.qty ? `${s.qty >= prev.qty ? '+' : '−'}${Math.abs(Math.round((s.qty - prev.qty) / prev.qty * 100))}%` : '—'}</div><div class="d">${prev && prev.qty ? `до ${prevName}` : 'порівняти немає з чим'}</div></div>
    <div class="tile"><div class="eyebrow">На картку</div><div class="v">${pcs(s.card)}</div><div class="d">${pct(s.card)} продажів</div></div>
    <div class="tile"><div class="eyebrow">Готівкою</div><div class="v">${pcs(s.cash)}</div><div class="d">${pct(s.cash)} продажів</div></div>
    <div class="tile ${s.debt ? 'peach' : ''}"><div class="eyebrow">Віддано у борг</div><div class="v">${pcs(s.debt)}</div><div class="d">${s.debt ? (s.debtOpen ? `не повернули ${pcs(s.debtOpen)}` : 'все повернули') : 'за період'}</div></div>
    <div class="tile"><div class="eyebrow">Прийшло</div><div class="v">${pcs(s.inQty)}</div><div class="d">за період</div></div>
    <div class="tile"><div class="eyebrow">Списано</div><div class="v">${pcs(s.offQty)}</div><div class="d">за період</div></div>
  </section>
  ${bs.length ? `<section class="card"><div class="card-head"><h2>Продано ${bs[0].from === bs[0].to ? 'по днях' : 'по місяцях'}</h2></div>
    ${barChart(bs)}</section>` : ''}
  <section class="split">
    <div class="card"><div class="card-head"><h2>Як платили</h2></div>
      ${paySum ? `<div class="stack">${[['card', s.card], ['cash', s.cash], ['debt', s.debt]].filter(x => x[1] > 0).map(([k, v]) => `<i class="c-${k}" style="flex:${v}"></i>`).join('')}</div>` : ''}
      <div class="legend">
        <div><i class="c-card"></i><span>На картку</span><b>${pcs(s.card)}</b><span>${pct(s.card)}</span></div>
        <div><i class="c-cash"></i><span>Готівкою</span><b>${pcs(s.cash)}</b><span>${pct(s.cash)}</span></div>
        <div><i class="c-debt"></i><span>У борг</span><b>${pcs(s.debt)}</b><span>${pct(s.debt)}</span></div>
      </div>
    </div>
    <div class="card"><div class="card-head"><h2>Підсумок</h2></div>
      <div class="rows">
        <div><span>Прийшло</span><b>+${pcs(s.inQty)}</b></div>
        <div><span>Продано</span><b>−${pcs(s.qty)}</b></div>
        <div><span>Списано${reasons.length ? ' (' + reasons.map(([k, v]) => `${esc(k.toLowerCase())} ${v}`).join(', ') + ')' : ''}</span><b>−${pcs(s.offQty)}</b></div>
        <div class="total"><span>Зміна залишку</span><b>${change > 0 ? '+' : change < 0 ? '−' : ''}${pcs(Math.abs(change))}</b></div>
        <div><span>Зараз в наявності</span><b>${pcs(scopeStock(ui.scope).qty)}</b></div>
      </div>
    </div>
  </section>
  ${rows.length > 1 ? `<section class="card"><div class="card-head"><h2>Зведення</h2></div><div class="scroll-x"><table class="table">
    <thead><tr><th>Період</th><th>Продано</th><th>Картка</th><th>Готівка</th><th>У борг</th><th>Прихід</th><th>Списано</th></tr></thead>
    <tbody>${rows.map(b => `<tr><td>${esc(b.label)}</td><td>${num(b.s.qty)}</td><td>${b.s.card || ''}</td><td>${b.s.cash || ''}</td><td>${b.s.debt || ''}</td><td>${b.s.inQty ? num(b.s.inQty) : ''}</td><td>${b.s.offQty ? num(b.s.offQty) : ''}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>Всього</td><td>${num(s.qty)}</td><td>${num(s.card)}</td><td>${num(s.cash)}</td><td>${num(s.debt)}</td><td>${num(s.inQty)}</td><td>${num(s.offQty)}</td></tr></tfoot>
  </table></div></section>` : ''}
  <section class="card"><div class="card-head"><h2>Операції за період</h2><div class="stack-btns no-print"><button class="btn small" data-act="csv">Завантажити для Excel</button><button class="btn small" data-act="print">Друк</button></div></div>${opList(ops, true)}</section>`;
}

function viewSettings() {
  const st = state.settings;
  return `<section class="card"><div class="card-head"><h2>Товари</h2><button class="btn small" data-act="add-product">+ Товар</button></div>
    ${state.products.map(p => `<div class="prod" data-pid="${p.id}">
      <label class="field"><span>Назва</span><input type="text" data-prod="name" maxlength="30" value="${esc(p.name)}"></label>
      <button class="icon-btn" data-act="del-product" data-id="${p.id}" aria-label="Видалити товар" title="Видалити" ${state.products.length < 2 ? 'disabled style="opacity:.3"' : ''}>${ic('trash')}</button>
    </div>`).join('')}
  </section>
  <section class="card"><div class="card-head"><h2>Правила</h2></div><div class="form">
    <div class="two">
      <label class="field"><span>Попереджати, коли залишилось, шт</span><input type="number" inputmode="numeric" min="0" data-set="lowStock" value="${st.lowStock}"></label>
      <label class="field"><span>Борг прострочено через, днів</span><input type="number" inputmode="numeric" min="1" data-set="debtDays" value="${st.debtDays}"></label>
    </div>
  </div></section>
  <section class="split">
    <div class="card"><div class="card-head"><h2>Оформлення</h2></div>
      <div class="seg full">${[['auto', 'Як у системі'], ['light', 'Світла'], ['dark', 'Темна']].map(([k, t]) => `<button data-act="theme" data-v="${k}" class="${st.theme === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
    <div class="card"><div class="card-head"><h2>Сервер</h2>${connected() ? '<span class="badge ok">підключено</span>' : ''}</div>
      ${connected()
        ? `<p class="small" id="syncLine" style="color:var(--body);margin-bottom:16px">${esc(syncText())}</p>
           <div class="stack-btns"><button class="btn primary" data-act="sync-now">Обмінятися зараз</button><button class="btn" data-act="sync-off">Відключити</button></div>`
        : `<p class="small" style="color:var(--body);margin-bottom:16px">Записи зберігатимуться у твоїй Google Таблиці й збігатимуться на всіх пристроях. Як отримати адресу й пароль — у файлі backend/README.md.</p>
           <form class="form" data-form="connect" autocomplete="off">
             <label class="field"><span>Адреса сервера</span><input name="url" type="text" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec" required></label>
             <label class="field"><span>Пароль сервера</span><input name="token" type="password" autocomplete="off" required></label>
             <button class="btn primary">Підключити</button></form>`}
    </div>
  </section>
  <section class="split">
    <div class="card"><div class="card-head"><h2>Код на вхід</h2></div>
      <p class="small" style="color:var(--body);margin-bottom:16px">${st.pin ? 'Код увімкнено: його запитають під час відкриття сайту.' : 'Сайт питатиме код під час відкриття. Це захист від випадкового погляду, а не шифрування.'}</p>
      <div class="stack-btns"><button class="btn outline" data-act="pin">${st.pin ? 'Змінити код' : 'Встановити код'}</button>${st.pin ? '<button class="btn" data-act="pin-off">Прибрати код</button>' : ''}</div></div>
    <div class="card"><div class="card-head"><h2>Копія даних</h2></div>
      <p class="small" style="color:var(--body);margin-bottom:16px">${connected() ? 'Записи лежать на сервері й на цьому пристрої. Копія у файл — запасний варіант.' : 'Поки сервер не підключено, записи зберігаються лише в цьому браузері. Зберігай копію у файл, щоб не втратити їх.'}</p>
      <div class="stack-btns"><button class="btn primary" data-act="backup">Зберегти копію</button><button class="btn outline" data-act="restore">Завантажити з копії</button><input type="file" id="restoreFile" accept="application/json,.json" hidden></div></div>
  </section>
  <section class="card"><div class="card-head"><h2>Небезпечна зона</h2></div><button class="btn danger" data-act="wipe">Стерти всі записи</button>
    <p class="caption" style="margin-top:16px">Залишок · версія ${VERSION} · записів: ${state.ops.length}</p></section>`;
}

/* ── Отрисовка ── */
function render() {
  if (!VIEWS.some(v => v[0] === ui.view) && ui.view !== 'settings') ui.view = 'home';
  if (state.products.length < 2 || (ui.scope !== 'all' && !product(ui.scope))) ui.scope = state.products[0].id;
  const nDebts = openDebts('all').length, nOrders = openOrders('all').length;
  const dots = { debts: nDebts, orders: nOrders };
  $('#tabs').innerHTML = VIEWS.map(([k, t]) => `<a href="#${k}" class="${ui.view === k ? 'on' : ''}"><span class="pill">${ic(k)}${dots[k] ? `<span class="dot ${k}">${dots[k]}</span>` : ''}</span>${t}</a>`).join('');
  $('#gearBtn').innerHTML = ic('gear');
  $('#syncBtn').innerHTML = ic('cloud'); $('#syncBtn').hidden = !connected();
  $('#gearBtn').classList.toggle('on', ui.view === 'settings');
  $('#scope').innerHTML = state.products.length > 1 && ui.view !== 'settings'
    ? [['all', 'Усі товари'], ...state.products.map(p => [p.id, p.name])].map(([k, t]) => `<button class="chip ${ui.scope === k ? 'on' : ''}" data-act="scope" data-v="${k}">${esc(t)}</button>`).join('') : '';
  $('#app').innerHTML = { home: viewHome, stock: viewStock, sales: viewSales, orders: viewOrders, debts: viewDebts, report: viewReport, settings: viewSettings }[ui.view]();
  dealOut(); stockOut();
  $('#tip').hidden = true;
}
function go(view) { if (location.hash !== '#' + view) location.hash = view; else { ui.view = view; render(); } }
window.addEventListener('hashchange', () => { ui.view = location.hash.slice(1) || 'home'; render(); window.scrollTo(0, 0); });

/* ── Сервер ──
   Сайт всегда работает с локальной копией, а с сервером обменивается в фоне:
   шлёт записи, изменённые после прошлого обмена, и получает полный список.
   У записи с одним id побеждает более поздняя метка времени u. */
const SHARED = ['lowStock', 'debtDays'];   // настройки, общие для всех устройств
const sync = { status: 'idle', err: '', busy: false, again: false, timer: 0 };
const connected = () => !!(state.sync.url && state.sync.token);
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o && o[k] !== undefined).map(k => [k, o[k]]));
function strip(r) { const o = {}; for (const k in r) if (k[0] !== '_' && k !== 'u') o[k] = r[k]; o.updatedAt = r.u; return o; }
function outbox(kind) {
  const last = state.sync.last;
  return state[kind].filter(r => r.u && r.u > last).map(strip)
    .concat(Object.entries(state.gone[kind]).filter(([, u]) => u > last).map(([id, u]) => ({ id, updatedAt: u, deleted: true })));
}
function merge(kind, rows) {
  let changed = false;
  const at = new Map(state[kind].map(r => [r.id, r])), gone = state.gone[kind];
  for (const s of rows || []) {
    const mine = at.get(s.id), stamp = String(s.updatedAt || '');
    if (s.deleted) {
      if (mine && (mine.u || '') <= stamp) { at.delete(s.id); changed = true; }
      if (gone[s.id] && gone[s.id] <= stamp) delete gone[s.id];
      continue;
    }
    if (gone[s.id]) { if (gone[s.id] > stamp) continue; delete gone[s.id]; }   // удалено здесь позже, чем изменено там
    if (!mine || (mine.u || '') < stamp) {
      const r = Object.assign({}, s, { u: stamp }); delete r.updatedAt;
      if (kind === 'ops' && r.type === 'sale' && !Array.isArray(r.payments)) r.payments = [];
      at.set(s.id, r); changed = true;
    }
  }
  if (changed) state[kind] = [...at.values()];
  return changed;
}
function setSync(status, err) {
  sync.status = status; sync.err = err || '';
  const b = $('#syncBtn');
  b.hidden = !connected();
  b.className = 'icon-btn sync-' + status;
  b.title = syncText();
  const line = $('#syncLine'); if (line) line.textContent = syncText();
}
function syncText() {
  if (sync.status === 'busy') return 'Триває обмін із сервером…';
  if (sync.status === 'error') return 'Не вдалося: ' + sync.err;
  if (sync.status === 'offline') return 'Немає інтернету. Записи зберігаються на пристрої й підуть на сервер пізніше.';
  if (!state.sync.at) return 'Ще не обмінювалися';
  const d = new Date(state.sync.at);
  return `Дані на сервері. Останній обмін: ${iso(d) === today() ? 'сьогодні' : fmtDate(iso(d))} о ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function scheduleSync() { if (!connected()) return; clearTimeout(sync.timer); sync.timer = setTimeout(syncNow, 1200); }
async function syncNow() {
  if (!connected()) return false;
  if (sync.busy) { sync.again = true; return false; }
  if (navigator.onLine === false) { setSync('offline'); return false; }
  sync.busy = true; setSync('busy');
  const started = now();
  let ok = false;
  try {
    const body = {
      token: state.sync.token,
      changes: { products: outbox('products'), ops: outbox('ops') },
      settings: state.settingsAt > state.sync.last ? { value: JSON.stringify(pick(state.settings, SHARED)), updatedAt: state.settingsAt } : null,
    };
    let res, j;
    // Тело без заголовка JSON — так браузер не делает предварительный запрос, который Apps Script не понимает
    try { res = await fetch(state.sync.url, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' }); }
    catch (e) { throw new Error('немає зв’язку із сервером'); }
    try { j = await res.json(); } catch (e) { throw new Error('сервер відповів незрозуміло — перевір адресу, вона має закінчуватися на /exec'); }
    if (j.error) throw new Error(j.error);
    let changed = merge('products', j.data && j.data.products);
    changed = merge('ops', j.data && j.data.ops) || changed;
    if (j.settings && j.settings.updatedAt > state.settingsAt) {
      try { Object.assign(state.settings, pick(JSON.parse(j.settings.value), SHARED)); state.settingsAt = j.settings.updatedAt; changed = true; } catch (e) { /* чужой формат — пропускаем */ }
    }
    // Нетронутый стартовый товар не нужен, если с сервера пришли настоящие
    if (state.products.length > 1 && state.products.some(x => x.id === 'p1' && x.u === '') && !state.ops.some(o => o.productId === 'p1')) {
      state.products = state.products.filter(x => x.id !== 'p1'); changed = true;
    }
    if (!state.products.length) state.products = fresh().products;
    state.sync.last = started; state.sync.at = started;
    saveLocal(); ok = true; setSync('ok');
    if (changed) {
      if (!product(ui.sale.pid)) resetSale();
      if (!product(ui.inForm.pid) || !product(ui.offForm.pid)) resetStockForms();
      if (!dlg.open && !document.activeElement?.closest?.('form')) render();
    }
  } catch (e) { setSync('error', e.message); }
  sync.busy = false;
  if (sync.again) { sync.again = false; scheduleSync(); }
  return ok;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
window.addEventListener('online', () => syncNow());
setInterval(() => { if (!document.hidden) syncNow(); }, 60000);

/* ── Тема ── */
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = state.settings.theme, dark = t === 'dark' || (t !== 'light' && darkMq.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('meta[name=theme-color]').content = dark ? '#0e0f0c' : '#e8ebe6';
  try { localStorage.setItem('ostatok.theme', t); } catch (e) { /* не страшно */ }
}
darkMq.addEventListener('change', applyTheme);

/* ── Диалоги ── */
const dlg = $('#dlg');
function openDlg(html) { dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); }
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

function editDlg(id) {
  const op = state.ops.find(o => o.id === id); if (!op) return;
  const common = `<label class="field"><span>Дата</span><input name="date" type="date" value="${op.date}" max="${today()}" required></label>`;
  const qty = '<label class="field"><span>Штук</span><input name="qty" type="number" inputmode="numeric" min="1" step="1" value="' + op.qty + '" required></label>';
  let body, title;
  if (op.type === 'in') {
    title = 'Прихід';
    body = qty + common;
  } else if (op.type === 'writeoff') {
    title = 'Списання';
    body = `${qty}
      <label class="field"><span>Причина</span><select name="reason">${REASONS.map(r => `<option ${op.reason === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>${common}`;
  } else if (op.type === 'order') {
    title = 'Замовлення';
    body = `${qty}
      <label class="field"><span>Примітка</span><input name="note" type="text" maxlength="40" value="${esc(op.note || '')}"></label>${common}`;
  } else {
    title = 'Продаж';
    body = `${qty}
      <label class="field"><span>Оплата</span><select name="pay">${Object.entries(PAY).map(([k, t]) => `<option value="${k}" ${op.pay === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field"><span>Примітка</span><input name="note" type="text" maxlength="40" value="${esc(op.note || '')}"></label>${common}
      ${op.pay === 'debt' ? `<label class="check"><input type="checkbox" name="returned" ${op._left ? '' : 'checked'}> Борг повернули</label>` : ''}`;
  }
  openDlg(`<form class="form" data-form="edit" data-id="${op.id}"><h2>${title}</h2>${body}
    <div class="dlg-acts"><button type="button" class="btn danger" data-act="del-op" data-id="${op.id}">Видалити</button>
    <span class="stack-btns"><button type="button" class="btn" data-act="close">Скасувати</button><button class="btn primary">Зберегти</button></span></div></form>`);
}
const paidFull = op => [{ id: uid(), date: today(), qty: op.qty, pay: 'cash' }];
function pinDlg() {
  openDlg(`<form class="form" data-form="pin"><h2>Код на вхід</h2>
    <label class="field"><span>Новий код, від 4 цифр</span><input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" autocomplete="new-password" required></label>
    <label class="field"><span>Ще раз</span><input name="pin2" type="password" inputmode="numeric" minlength="4" maxlength="8" autocomplete="new-password" required></label>
    <p class="caption">Якщо забудеш код, дані можна буде повернути лише зі збереженої копії.</p>
    <div class="dlg-acts"><button type="button" class="btn" data-act="close">Скасувати</button><button class="btn primary">Зберегти</button></div></form>`);
}

/* ── Код на вход ── */
async function hashPin(pin, salt) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function lockIfNeeded() {
  const pin = state.settings.pin, lock = $('#lock');
  if (!pin || sessionStorage.getItem('ostatok.open') === '1') { lock.hidden = true; return; }
  lock.hidden = false;
  lock.innerHTML = `<form data-form="unlock"><div class="logo">Залишок</div><input name="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="Код" aria-label="Код" autofocus><button class="btn primary wide">Увійти</button><div class="small" id="lockMsg">&nbsp;</div></form>`;
}

/* ── Файлы ── */
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportCsv() {
  const r = ui.rep, [from, to] = range(r.type, r.anchor, r.custom);
  const T = { in: 'Прихід', writeoff: 'Списання', sale: 'Продаж', order: 'Замовлення' };
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Дата', 'Операція', 'Товар', 'Штук', 'Оплата', 'Борг', 'Примітка']];
  for (const o of D.sorted) {
    if (o.date < from || o.date > to || !inScope(o, ui.scope)) continue;
    const name = product(o.productId)?.name || '';
    if (o.type === 'in') rows.push([o.date, T.in, name, o.qty, '', '', '']);
    else if (o.type === 'writeoff') rows.push([o.date, T.writeoff, name, o.qty, '', '', o.reason || '']);
    else if (o.type === 'order') rows.push([o.date, T.order, name, o.qty, '', 'не закрите', o.note || '']);
    else rows.push([o.date, T.sale, name, o.qty, PAY[o.pay], o.pay === 'debt' ? (o._left ? 'не повернули' : 'повернули') : '', o.note || '']);
  }
  download(`ostatok-${from === '0000-01-01' ? 'vse' : from + '_' + to}.csv`, '\ufeff' + rows.map(r => r.map(q).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
}

/* ── События ── */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act, v = b.dataset.v, id = b.dataset.id;
  switch (act) {
    case 'scope': ui.scope = v; resetSale(ui.sale); if (v !== 'all') ui.sale.pid = v; resetStockForms(); render(); break;
    case 'home-period': ui.homePeriod = v; render(); break;
    case 'go-in': ui.stockTab = 'in'; break;
    case 'go-off': ui.stockTab = 'off'; break;
    case 'new-debt': ui.sale.pay = 'debt'; break;
    case 'stock-tab': ui.stockTab = v; render(); break;
    case 'reason': ui.offForm.reason = v; render(); break;
    case 'sales-filter': ui.salesFilter = v; render(); break;
    case 'step': {
      const inp = b.parentElement.querySelector('input');
      inp.value = Math.max(1, (Math.floor(+inp.value) || 0) + +b.dataset.d);
      inp.dispatchEvent(new Event('input', { bubbles: true })); break;
    }
    case 'edit': editDlg(id); break;
    case 'repay': {
      const op = state.ops.find(o => o.id === id); if (!op) break;
      op.payments = paidFull(op); op.u = now(); save(); render(); toast('Борг повернули'); break;
    }
    case 'make-order': {
      const f = ui.sale, qty = Math.floor(+f.qty) || 0;
      if (qty < 1) { toast('Вкажи кількість', true); break; }
      if (qty > free(f.pid)) { toast(`Вільно лише ${num(Math.max(0, free(f.pid)))} шт`, true); break; }
      state.ops.push({ id: uid(), type: 'order', productId: f.pid, date: f.date || today(), ts: Date.now(), qty, base: 0, disc: 0, price: 0, pay: '', note: f.note.trim(), payments: [], u: now() });
      save(); resetSale(f); render(); toast(`Замовлення записано: ${pcs(qty)}`); break;
    }
    case 'close-order': {
      const op = state.ops.find(o => o.id === id && o.type === 'order'); if (!op) break;
      if (op.qty > D.stock[op.productId].qty) { toast(`В наявності лише ${num(Math.max(0, D.stock[op.productId].qty))} шт`, true); break; }
      Object.assign(op, { type: 'sale', pay: v, date: today(), ts: Date.now(), payments: [], u: now() });
      save(); render(); toast(`${v === 'debt' ? 'Замовлення закрито, записано у борг' : 'Замовлення закрито, продано'}: ${pcs(op.qty)}`); break;
    }
    case 'close': dlg.close(); break;
    case 'del-op':
      if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Точно видалити?'; break; }
      state.gone.ops[id] = now(); state.ops = state.ops.filter(o => o.id !== id); save(); dlg.close(); render(); toast('Запис видалено'); break;
    case 'rep-type': ui.rep.type = v; ui.rep.anchor = today(); render(); break;
    case 'rep-shift': if (!b.disabled) { ui.rep.anchor = shift(ui.rep.type, ui.rep.anchor, +b.dataset.d); render(); } break;
    case 'csv': exportCsv(); break;
    case 'print': window.print(); break;
    case 'add-product': state.products.push({ id: uid(), name: `Товар ${state.products.length + 1}`, price: 0, u: now() }); save(); render(); break;
    case 'del-product': {
      if (state.products.length < 2) break;
      const n = state.ops.filter(o => o.productId === id).length;
      if (!b.classList.contains('on')) { b.classList.add('on'); toast(n ? `Натисни ще раз: видалиться товар і його записи (${n})` : 'Натисни ще раз, щоб видалити товар', true); break; }
      const t = now(); state.gone.products[id] = t; state.ops.forEach(o => { if (o.productId === id) state.gone.ops[o.id] = t; });
      state.products = state.products.filter(p => p.id !== id); state.ops = state.ops.filter(o => o.productId !== id);
      save(); resetSale(); resetStockForms(); render(); break;
    }
    case 'theme': state.settings.theme = v; saveLocal(); applyTheme(); render(); break;
    case 'sync-now': syncNow().then(ok => toast(ok ? 'Дані на сервері' : syncText(), !ok)); break;
    case 'sync-off': state.sync.url = ''; state.sync.token = ''; saveLocal(); setSync('idle'); render(); toast('Сервер відключено, записи залишилися на пристрої'); break;
    case 'pin': pinDlg(); break;
    case 'pin-off': state.settings.pin = null; save(); render(); toast('Код прибрано'); break;
    case 'backup': download(`ostatok-kopiya-${today()}.json`, JSON.stringify(Object.assign({}, state, { sync: undefined }), (k, v) => k[0] === '_' ? undefined : v), 'application/json'); break;
    case 'restore': $('#restoreFile').click(); break;
    case 'wipe':
      if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Точно стерти всі записи?'; break; }
      { const t = now(); state.ops.forEach(o => { state.gone.ops[o.id] = t; }); state.ops = []; }
      save(); resetSale(); resetStockForms(); render(); toast('Записи стерто'); break;
  }
});

document.addEventListener('input', e => {
  const t = e.target, form = t.closest('form[data-form]');
  if (form && form.dataset.form === 'sale') {
    const f = ui.sale;
    if (t.name === 'pid') f.pid = t.value;
    else if (t.name === 'pay') f.pay = t.value;
    else f[t.name] = t.value;
    dealOut();
  } else if (form && (form.dataset.form === 'in' || form.dataset.form === 'off')) {
    const f = form.dataset.form === 'in' ? ui.inForm : ui.offForm;
    f[t.name] = t.value;
    if (t.name === 'pid') { render(); return; }
    stockOut();
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.set) {
    const k = t.dataset.set;
    state.settings[k] = Math.max(k === 'debtDays' ? 1 : 0, Math.min(1e6, Math.floor(+t.value) || 0));
    state.settingsAt = now(); save(); toast('Збережено');
  } else if (t.dataset.prod) {
    const p = product(t.closest('[data-pid]').dataset.pid);
    p.name = t.value.trim() || 'Товар';
    p.u = now();
    save(); resetSale(); toast('Збережено');
  } else if (t.dataset.custom) {
    if (t.value) { ui.rep.custom[+t.dataset.custom] = t.value; render(); }
  } else if (t.id === 'restoreFile' && t.files[0]) {
    t.files[0].text().then(txt => {
      const s = JSON.parse(txt);
      if (!s || !Array.isArray(s.ops) || !Array.isArray(s.products) || !s.products.length) throw new Error('bad');
      normalize(s);
      // Копия становится самой свежей версией: при обмене она перезапишет то, что лежит на сервере
      { const t = now(); s.ops.forEach(o => { o.u = t; }); s.products.forEach(x => { x.u = t; }); s.settingsAt = t; s.sync = state.sync; s.gone = state.gone; }
      state = s; save(); ui.scope = state.products.length > 1 ? 'all' : state.products[0].id; resetSale(); resetStockForms(); render();
      toast(`Завантажено записів: ${state.ops.length}`);
    }).catch(() => toast('Це не файл копії «Залишку»', true));
    t.value = '';
  }
});

document.addEventListener('submit', async e => {
  const form = e.target.closest('form[data-form]'); if (!form) return;
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(form)), kind = form.dataset.form;
  const int = v => Math.floor(+v || 0);
  if (kind === 'sale') {
    const f = ui.sale, qty = int(f.qty), s = D.stock[f.pid];
    if (qty < 1) return toast('Вкажи кількість', true);
    if (qty > s.qty - s.held) return toast(`${s.held ? 'Вільно' : 'В наявності'} лише ${num(Math.max(0, s.qty - s.held))} шт`, true);
    const op = { id: uid(), type: 'sale', productId: f.pid, date: f.date || today(), ts: Date.now(), qty, base: 0, disc: 0, price: 0, pay: f.pay, note: f.note.trim(), payments: [], u: now() };
    state.ops.push(op); save(); resetSale(f); render();
    toast(`${op.pay === 'debt' ? 'Записано у борг' : 'Продано'}: ${pcs(qty)}`);
  } else if (kind === 'in') {
    const f = ui.inForm, qty = int(f.qty);
    if (qty < 1) return toast('Вкажи кількість', true);
    state.ops.push({ id: uid(), type: 'in', productId: f.pid, date: f.date || today(), ts: Date.now(), qty, cost: 0, u: now() });
    save(); resetStockForms(); render(); toast(`Прихід: +${num(qty)} шт`);
  } else if (kind === 'off') {
    const f = ui.offForm, qty = int(f.qty), s = D.stock[f.pid];
    if (qty < 1) return toast('Вкажи кількість', true);
    if (qty > s.qty - s.held) return toast(`${s.held ? 'Вільно' : 'В наявності'} лише ${num(Math.max(0, s.qty - s.held))} шт`, true);
    state.ops.push({ id: uid(), type: 'writeoff', productId: f.pid, date: f.date || today(), ts: Date.now(), qty, reason: f.reason, u: now() });
    save(); resetStockForms(); render(); toast(`Списано: ${num(qty)} шт`);
  } else if (kind === 'edit') {
    const op = state.ops.find(o => o.id === form.dataset.id); if (!op) return;
    const qty = int(fd.qty); if (qty < 1) return toast('Вкажи кількість', true);
    op.qty = qty; op.date = fd.date || op.date; op.u = now();
    if (op.type === 'writeoff') op.reason = fd.reason;
    else if (op.type === 'order') op.note = fd.note.trim();
    else if (op.type === 'sale') {
      op.note = fd.note.trim();
      if (op.pay !== fd.pay) { op.pay = fd.pay; op.payments = []; }
      else if (op.pay === 'debt') op.payments = fd.returned ? paidFull(op) : [];
    }
    save(); dlg.close(); render(); toast('Збережено');
  } else if (kind === 'connect') {
    const url = fd.url.trim(), token = fd.token;
    if (!/^https:\/\/\S+$/.test(url)) return toast('Адреса має починатися з https://', true);
    // Записи, сделанные до подключения, помечаем временем — так они уйдут на сервер
    const t = now();
    for (const r of [...state.ops, ...state.products]) if (r.u === undefined) r.u = t;
    if (!state.settingsAt) state.settingsAt = t;
    state.sync = { url, token, last: '', at: '' };
    const ok = await syncNow();
    if (!ok) { const why = syncText(); state.sync.url = ''; state.sync.token = ''; saveLocal(); setSync('idle'); return toast(why, true); }
    render(); toast('Сервер підключено');
  } else if (kind === 'pin') {
    if (!/^\d{4,8}$/.test(fd.pin)) return toast('Код — від 4 до 8 цифр', true);
    if (fd.pin !== fd.pin2) return toast('Коди не збігаються', true);
    const salt = uid();
    state.settings.pin = { salt, hash: await hashPin(fd.pin, salt) };
    sessionStorage.setItem('ostatok.open', '1'); save(); dlg.close(); render(); toast('Код встановлено');
  } else if (kind === 'unlock') {
    const p = state.settings.pin;
    if (await hashPin(fd.pin, p.salt) === p.hash) { sessionStorage.setItem('ostatok.open', '1'); lockIfNeeded(); }
    else { $('#lockMsg').textContent = 'Невірний код'; form.elements.pin.value = ''; form.elements.pin.focus(); }
  }
});

/* Подсказка над столбиком графика */
const tip = $('#tip');
function showTip(col) {
  const [a, b] = col.dataset.tip.split('|'), r = col.getBoundingClientRect(), bar = col.querySelector('.cbar');
  tip.innerHTML = `${a}<b>${b}</b>`; tip.hidden = false;
  const top = bar ? Math.min(bar.getBoundingClientRect().top, r.bottom - 20) : r.bottom - 20;
  const half = tip.offsetWidth / 2 + 8;
  tip.style.left = Math.max(half, Math.min(innerWidth - half, r.left + r.width / 2)) + 'px';
  tip.style.top = Math.max(60, top) + 'px';
}
document.addEventListener('pointerover', e => { const c = e.target.closest('.col[data-tip]'); if (c) showTip(c); else if (!tip.hidden) tip.hidden = true; });
document.addEventListener('focusin', e => { const c = e.target.closest?.('.col[data-tip]'); if (c) showTip(c); });
document.addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });

/* Если сайт открыт в двух вкладках, подхватываем изменения из соседней. */
window.addEventListener('storage', e => { if (e.key === KEY) { state = load(); D = derive(); applyTheme(); if (!dlg.open) render(); } });

/* ── Старт ── */
ui.view = location.hash.slice(1) || 'home';
applyTheme();
render();
setSync(sync.status);
syncNow();
lockIfNeeded();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
