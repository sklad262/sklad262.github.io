'use strict';
/* Остаток — учёт штук: приход, списание, продажи, долги, выписка.
   Все данные лежат в браузере (localStorage, ключ KEY). Сервера нет.
   Операция (ops[]):
     in       { qty, cost }                       — приход, cost = закупочная цена за шт
     writeoff { qty, reason }                     — списание (не на продажу)
     sale     { qty, base, disc, price, pay, note, payments[] }
              price = цена за шт после скидки; pay = card | cash | debt;
              payments = возвраты долга [{ id, date, amount, pay }]
   Себестоимость — средневзвешенная, пересчитывается в derive() при каждом изменении. */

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

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MON_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const PAY = { card: 'Карта', cash: 'Наличные', debt: 'В долг' };
const REASONS = ['Брак', 'Себе', 'Подарок', 'Пробник', 'Другое'];
const cap = s => s[0].toUpperCase() + s.slice(1);

const ICON = {
  home: '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z"/>',
  stock: '<path d="M12 3v10m0 0l-4-4m4 4l4-4"/><path d="M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>',
  sales: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
  debts: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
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
    settings: { currency: 'грн', discount: 10, lowStock: 10, debtDays: 14, pin: null, hide: false, mode: 'net', theme: 'auto' },
    // У стартового товара постоянный id и пустая метка времени: на новом устройстве он не затрёт товар с сервера
    products: [{ id: 'p1', name: 'Товар', price: 500, u: '' }],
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
  catch (e) { toast('Не удалось сохранить: память браузера заполнена', true); }
  D = derive();
}
function save() {
  saveLocal();
  scheduleSync();
}

/* Пересчёт остатков и себестоимости. Проходим операции по порядку дат. */
function derive() {
  const stock = {};
  for (const p of state.products) stock[p.id] = { qty: 0, avg: 0, lastCost: 0 };
  const sorted = [...state.ops].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.ts - b.ts);
  for (const op of sorted) {
    const s = stock[op.productId] || (stock[op.productId] = { qty: 0, avg: 0, lastCost: 0 });
    if (op.type === 'in') {
      s.avg = s.qty > 0 ? (s.qty * s.avg + op.qty * op.cost) / (s.qty + op.qty) : op.cost;
      s.qty += op.qty; s.lastCost = op.cost;
      op._sum = op.qty * op.cost;
    } else {
      op._cogs = s.avg * op.qty;
      s.qty -= op.qty;
      if (op.type === 'sale') {
        op._total = op.price * op.qty;
        op._profit = op._total - op._cogs;
        op._paid = (op.payments || []).reduce((a, p) => a + p.amount, 0);
        op._left = op.pay === 'debt' ? Math.max(0, op._total - op._paid) : 0;
      }
    }
  }
  return { stock, sorted };
}
let D = derive();

const product = id => state.products.find(p => p.id === id);
const inScope = (op, pid) => !pid || pid === 'all' || op.productId === pid;

function stats(from, to, pid) {
  const r = { qty: 0, revenue: 0, cogs: 0, card: 0, cash: 0, debt: 0, deals: 0, inQty: 0, inSum: 0, offQty: 0, offSum: 0, reasons: {} };
  for (const op of state.ops) {
    if (op.date < from || op.date > to || !inScope(op, pid)) continue;
    if (op.type === 'in') { r.inQty += op.qty; r.inSum += op._sum; }
    else if (op.type === 'writeoff') {
      r.offQty += op.qty; r.offSum += op._cogs;
      const k = op.reason || 'Другое';
      r.reasons[k] = (r.reasons[k] || 0) + op.qty;
    } else {
      r.deals++; r.qty += op.qty; r.revenue += op._total; r.cogs += op._cogs;
      if (op.pay === 'debt') {
        for (const p of op.payments || []) r[p.pay] += p.amount;
        r.debt += op._left;
      } else r[op.pay] += op._total;
    }
  }
  r.profit = r.revenue - r.cogs - r.offSum;
  return r;
}
function scopeStock(pid) {
  const ps = pid === 'all' ? state.products : [product(pid)].filter(Boolean);
  let qty = 0, rev = 0, cost = 0;
  for (const p of ps) { const s = D.stock[p.id]; const q = Math.max(0, s.qty); qty += s.qty; rev += q * p.price; cost += q * s.avg; }
  return { qty, rev, profit: rev - cost };
}
const openDebts = pid => D.sorted.filter(o => o.type === 'sale' && o.pay === 'debt' && o._left > 0 && inScope(o, pid));

/* ── Формат ── */
const nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const num = n => nf.format(Math.round(n));
const money = n => state.settings.hide ? '•••' : `${num(n)} ${esc(state.settings.currency)}`;
const signed = n => state.settings.hide ? '•••' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${num(Math.abs(n))} ${esc(state.settings.currency)}`;
function fmtDate(s, long) {
  const d = parse(s), y = d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '';
  return `${d.getDate()} ${(long ? MON_GEN : MON)[d.getMonth()]}${y}`;
}
function dayTitle(s) {
  const t = today();
  return s === t ? 'Сегодня' : s === addDays(t, -1) ? 'Вчера' : fmtDate(s, true);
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
  return 'Всё время';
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
const VIEWS = [['home', 'Главная'], ['stock', 'Приход'], ['sales', 'Продажи'], ['debts', 'Долги'], ['report', 'Выписка']];
const ui = {
  view: 'home', scope: state.products.length > 1 ? 'all' : state.products[0].id,
  homePeriod: 'month', stockTab: 'in', salesFilter: 'all',
  rep: { type: 'month', anchor: today(), custom: [addDays(today(), -29), today()], metric: 'revenue' },
  sale: null, inForm: null, offForm: null,
};
function formProduct() { return ui.scope !== 'all' && product(ui.scope) ? ui.scope : state.products[0].id; }
function resetSale(keep) {
  const pid = keep && product(keep.pid) ? keep.pid : formProduct();
  ui.sale = { pid, qty: 1, base: product(pid).price, disc: false, pay: keep ? keep.pay : 'card', note: '', date: today() };
}
function resetStockForms() {
  const pid = formProduct();
  ui.inForm = { pid, qty: '', cost: D.stock[pid].lastCost || '', date: today() };
  ui.offForm = { pid, qty: 1, reason: REASONS[0], date: today() };
}
resetSale(); resetStockForms();

/* ── Мелкие блоки ── */
function toast(text, err) {
  const t = $('#toast'); t.textContent = text; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', err ? 3500 : 2400);
}
const productSelect = (name, val) => state.products.length < 2 ? '' :
  `<label class="field"><span>Товар</span><select name="${name}">${state.products.map(p => `<option value="${p.id}" ${p.id === val ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>`;
const prodName = op => state.products.length > 1 ? ` · ${esc(product(op.productId)?.name || 'удалён')}` : '';

function opRow(op) {
  const st = state.settings;
  if (op.type === 'in') return `<button class="op" data-act="edit" data-id="${op.id}"><span class="mark">+</span>
    <span><span class="t">Приход · ${num(op.qty)} шт${prodName(op)}</span><br><span class="s">${fmtDate(op.date)} · по ${money(op.cost)}</span></span>
    <span class="r"><b>${money(op._sum)}</b><span>закупка</span></span></button>`;
  if (op.type === 'writeoff') return `<button class="op" data-act="edit" data-id="${op.id}"><span class="mark">×</span>
    <span><span class="t">Списание · ${num(op.qty)} шт${prodName(op)}</span><br><span class="s">${fmtDate(op.date)} · ${esc(op.reason || 'без причины')}</span></span>
    <span class="r"><b>${signed(-op._cogs)}</b><span>потеря</span></span></button>`;
  const debt = op.pay === 'debt', open = debt && op._left > 0;
  const late = open && daysBetween(op.date, today()) > st.debtDays;
  const tag = open ? ` <span class="badge ${late ? 'late' : 'debt'}">ДОЛГ${op._paid ? ' ' + money(op._left) : ''}</span>` : debt ? ' <span class="badge ok">долг возвращён</span>' : '';
  const sub = [fmtDate(op.date), debt ? (op.note ? esc(op.note) : 'в долг') : PAY[op.pay].toLowerCase(), op.disc ? `−${op.disc}%` : ''].filter(Boolean).join(' · ');
  return `<button class="op ${open ? 'debt' : ''}" data-act="edit" data-id="${op.id}"><span class="mark">−</span>
    <span><span class="t">Продажа · ${num(op.qty)} шт${prodName(op)}${tag}</span><br><span class="s">${sub}</span></span>
    <span class="r"><b>${money(op._total)}</b><span class="${op._profit < 0 ? 'down' : ''}">${signed(op._profit)}</span></span></button>`;
}
function opList(ops, withDays) {
  if (!ops.length) return '<div class="empty">Пока пусто</div>';
  if (!withDays) return `<div class="ops">${ops.map(opRow).join('')}</div>`;
  let html = '', day = null;
  const groups = {};
  for (const o of ops) (groups[o.date] = groups[o.date] || []).push(o);
  for (const o of ops) {
    if (o.date === day) continue;
    day = o.date;
    const g = groups[day], sales = g.filter(x => x.type === 'sale');
    const sum = sales.reduce((a, x) => a + x._total, 0), q = sales.reduce((a, x) => a + x.qty, 0);
    html += `<div class="day"><span>${dayTitle(day)}</span><span>${sales.length ? `${num(q)} шт · ${money(sum)}` : ''}</span></div><div class="ops">${g.map(opRow).join('')}</div>`;
  }
  return html;
}

/* Форма продажи — «карточка сделки»: сразу видно сумму и прибыль. */
function saleForm() {
  const f = ui.sale, d = state.settings.discount;
  return `<form class="form" data-form="sale" autocomplete="off">
    ${productSelect('pid', f.pid)}
    <div class="two">
      <label class="field"><span>Сколько штук</span>
        <div class="stepper"><button type="button" data-act="step" data-d="-1" aria-label="Меньше">−</button>
        <input name="qty" type="number" inputmode="numeric" min="1" step="1" value="${f.qty}" required>
        <button type="button" data-act="step" data-d="1" aria-label="Больше">+</button></div></label>
      <label class="field"><span>Цена за шт</span><div class="suffix"><input name="base" type="number" inputmode="decimal" min="0" step="any" value="${f.base}" required><i>${esc(state.settings.currency)}</i></div></label>
    </div>
    <label class="check"><input type="checkbox" name="disc" ${f.disc ? 'checked' : ''}> Скидка ${d}%</label>
    <div class="field"><span>Оплата</span><div class="seg full">
      ${['card', 'cash', 'debt'].map(p => `<label class="${p}"><input type="radio" name="pay" value="${p}" ${f.pay === p ? 'checked' : ''}><span>${PAY[p]}</span></label>`).join('')}
    </div></div>
    <label class="field" id="noteField" ${f.pay === 'debt' ? '' : 'hidden'}><span>Пометка к долгу</span><input name="note" type="text" maxlength="40" placeholder="Коротко, чтобы вспомнить" value="${esc(f.note)}"></label>
    <label class="field"><span>Дата</span><input name="date" type="date" value="${f.date}" max="${today()}" required></label>
    <div id="dealOut"></div>
    <button class="btn primary wide">Продать</button>
  </form>`;
}
function dealOut() {
  const f = ui.sale, el = $('#dealOut'); if (!el) return;
  const qty = Math.max(0, Math.floor(+f.qty || 0)), base = Math.max(0, +f.base || 0);
  const pct = f.disc ? state.settings.discount : 0;
  const price = Math.round(base * (100 - pct)) / 100;
  const total = price * qty, s = D.stock[f.pid], cogs = s.avg * qty, profit = total - cogs;
  const known = s.avg > 0;
  const over = qty > s.qty;
  el.innerHTML = `<div class="deal-out ${f.pay === 'debt' ? 'debt' : ''} ${known && profit < 0 ? 'minus' : ''}">
    <div class="line"><span class="eyebrow">${f.pay === 'debt' ? 'В долг' : 'К оплате'}</span><span class="sum">${pct ? `<s>${num(base * qty)}</s>` : ''}${money(total)}</span></div>
    <div class="line"><span class="small">Прибыль со сделки</span><span class="profit ${profit < 0 ? 'down' : 'up'}">${known ? signed(profit) : 'нет закупочной цены'}</span></div>
    ${pct ? `<div class="line"><span class="small">Скидка</span><span class="small">${signed(-(base * qty - total))}</span></div>` : ''}
    ${known && profit < 0 ? '<div class="small down">Продажа ниже закупочной цены</div>' : ''}
    ${over ? `<div class="small down">В наличии только ${num(Math.max(0, s.qty))} шт</div>` : ''}
  </div>`;
}

/* ── Экраны ── */
const HOME_PERIODS = [['day', 'Сегодня'], ['week', 'Неделя'], ['month', 'Месяц'], ['all', 'Всё время']];
function viewHome() {
  const st = state.settings, sc = scopeStock(ui.scope), p = ui.scope === 'all' ? null : product(ui.scope);
  const low = sc.qty <= st.lowStock;
  const [from, to] = range(ui.homePeriod, today());
  const s = stats(from, to, ui.scope), net = st.mode === 'net';
  const debts = openDebts(ui.scope), debtSum = debts.reduce((a, o) => a + o._left, 0);
  const pl = HOME_PERIODS.find(x => x[0] === ui.homePeriod)[1].toLowerCase();
  const recent = D.sorted.filter(o => inScope(o, ui.scope)).slice(-6).reverse();
  const many = ui.scope === 'all' && state.products.length > 1;
  return `<section class="hero">
    <div class="hero-main">
      <div class="eyebrow">В наличии${p && state.products.length > 1 ? ' · ' + esc(p.name) : ''}${low && state.ops.length ? ' <span class="badge warn">заканчивается</span>' : ''}</div>
      <div class="mega ${low && state.ops.length ? 'low' : ''}">${num(sc.qty)}<span class="unit">шт</span></div>
      ${state.ops.length
        ? `<p class="lead">Если продать остаток${p ? ` по ${money(p.price)}` : ''}, выйдет <b>${money(sc.rev)}</b>, из них прибыль примерно <b>${money(sc.profit)}</b>.</p>`
        : '<p class="lead">Начни с прихода: укажи, сколько штук пришло и почём они куплены. После этого можно продавать.</p>'}
      <div class="hero-actions"><a class="btn" href="#stock" data-act="go-in">+ Приход</a><a class="btn outline" href="#stock" data-act="go-off">Списать</a></div>
      ${many ? `<div class="rows" style="margin-top:20px">${state.products.map(x => `<div><span>${esc(x.name)} <span class="muted">· ${money(x.price)}</span></span><b>${num(D.stock[x.id].qty)} шт</b></div>`).join('')}</div>` : ''}
    </div>
    <div class="card outlined"><div class="card-head"><h2>Продажа</h2></div>${saleForm()}</div>
  </section>
  <section class="split">
    <div class="card dark result">
      <div class="controls">
        <div class="seg">${[['net', 'Чистыми'], ['gross', 'Грязными']].map(([k, t]) => `<button data-act="mode" data-v="${k}" class="${st.mode === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <div class="seg">${HOME_PERIODS.map(([k, t]) => `<button data-act="home-period" data-v="${k}" class="${ui.homePeriod === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      </div>
      <div class="big">${net ? signed(s.profit) : money(s.revenue)}</div>
      <div class="sub">${net ? `Прибыль, ${pl}: выручка ${money(s.revenue)} минус закупка проданного ${money(s.cogs)}${s.offSum ? ` и списания ${money(s.offSum)}` : ''}` : `Выручка, ${pl}: всё, что продано, без вычета закупки`}</div>
    </div>
    <div class="tiles">
      <div class="tile"><div class="eyebrow">Продано</div><div class="v">${num(s.qty)} шт</div><div class="d">${num(s.deals)} ${plural(s.deals, 'сделка', 'сделки', 'сделок')}, ${pl}</div></div>
      <a class="tile ${debtSum ? 'peach' : ''}" href="#debts" style="text-decoration:none"><div class="eyebrow">В долгах</div><div class="v">${money(debtSum)}</div><div class="d">${debts.length ? `${debts.length} ${plural(debts.length, 'долг', 'долга', 'долгов')} не возвращено` : 'долгов нет'}</div></a>
      <div class="tile"><div class="eyebrow">На карту</div><div class="v">${money(s.card)}</div><div class="d">${pl}</div></div>
      <div class="tile"><div class="eyebrow">Наличными</div><div class="v">${money(s.cash)}</div><div class="d">${pl}</div></div>
    </div>
  </section>
  <section class="card"><div class="card-head"><h2>Последние операции</h2><a class="btn small" href="#report">Выписка</a></div>${opList(recent)}</section>`;
}

function viewStock() {
  const tab = ui.stockTab, fi = ui.inForm, fo = ui.offForm;
  const pid = tab === 'in' ? fi.pid : fo.pid, s = D.stock[pid];
  const list = D.sorted.filter(o => o.type !== 'sale' && inScope(o, ui.scope)).reverse();
  const form = tab === 'in'
    ? `<form class="form" data-form="in" autocomplete="off">
        ${productSelect('pid', fi.pid)}
        <div class="two">
          <label class="field"><span>Штук пришло</span><input name="qty" type="number" inputmode="numeric" min="1" step="1" value="${fi.qty}" placeholder="100" required></label>
          <label class="field"><span>Закупка за шт</span><div class="suffix"><input name="cost" type="number" inputmode="decimal" min="0" step="any" value="${fi.cost}" placeholder="300" required><i>${esc(state.settings.currency)}</i></div></label>
        </div>
        <label class="field"><span>Дата</span><input name="date" type="date" value="${fi.date}" max="${today()}" required></label>
        <div id="inOut"></div>
        <button class="btn primary wide">Добавить приход</button>
      </form>`
    : `<form class="form" data-form="off" autocomplete="off">
        ${productSelect('pid', fo.pid)}
        <label class="field"><span>Сколько штук не пойдёт на продажу</span>
          <div class="stepper"><button type="button" data-act="step" data-d="-1" aria-label="Меньше">−</button>
          <input name="qty" type="number" inputmode="numeric" min="1" step="1" value="${fo.qty}" required>
          <button type="button" data-act="step" data-d="1" aria-label="Больше">+</button></div></label>
        <div class="field"><span>Причина</span><div class="chips">${REASONS.map(r => `<button type="button" class="chip ${fo.reason === r ? 'on' : ''}" data-act="reason" data-v="${r}">${r}</button>`).join('')}</div></div>
        <label class="field"><span>Дата</span><input name="date" type="date" value="${fo.date}" max="${today()}" required></label>
        <div id="inOut"></div>
        <button class="btn primary wide">Списать</button>
      </form>`;
  return `<section class="split wide-left">
    <div class="card outlined">
      <div class="card-head"><div class="seg">${[['in', 'Приход'], ['off', 'Списание']].map(([k, t]) => `<button data-act="stock-tab" data-v="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
      ${form}
    </div>
    <div class="tiles">
      <div class="tile dark"><div class="eyebrow">В наличии</div><div class="v">${num(s.qty)} шт</div><div class="d" style="color:inherit;opacity:.75">${esc(product(pid).name)}</div></div>
      <div class="tile"><div class="eyebrow">Средняя закупка</div><div class="v">${s.avg ? money(s.avg) : '—'}</div><div class="d">за штуку, по всем партиям</div></div>
    </div>
  </section>
  <section class="card"><div class="card-head"><h2>Приходы и списания</h2></div>${opList(list, true)}</section>`;
}
function stockOut() {
  const el = $('#inOut'); if (!el) return;
  if (ui.stockTab === 'in') {
    const q = Math.max(0, Math.floor(+ui.inForm.qty || 0)), c = Math.max(0, +ui.inForm.cost || 0), p = product(ui.inForm.pid);
    el.innerHTML = `<div class="deal-out"><div class="line"><span class="eyebrow">Сумма закупки</span><span class="sum">${money(q * c)}</span></div>
      <div class="line"><span class="small">Прибыль, если продать по ${money(p.price)}</span><span class="profit ${p.price < c ? 'down' : 'up'}">${signed(q * (p.price - c))}</span></div></div>`;
  } else {
    const q = Math.max(0, Math.floor(+ui.offForm.qty || 0)), s = D.stock[ui.offForm.pid];
    el.innerHTML = `<div class="deal-out"><div class="line"><span class="eyebrow">Потеря по закупке</span><span class="sum">${money(q * s.avg)}</span></div>
      ${q > s.qty ? `<div class="small down">В наличии только ${num(Math.max(0, s.qty))} шт</div>` : `<div class="small">Останется ${num(s.qty - q)} шт</div>`}</div>`;
  }
}

function viewSales() {
  const f = ui.salesFilter;
  const list = D.sorted.filter(o => o.type === 'sale' && inScope(o, ui.scope) && (f === 'all' || o.pay === f)).reverse();
  return `<section class="split wide-left">
    <div class="card outlined"><div class="card-head"><h2>Новая продажа</h2></div>${saleForm()}</div>
    <div class="card"><div class="card-head"><h2>Продажи</h2></div>
      <div class="chips" style="margin-bottom:8px">${[['all', 'Все'], ['card', 'Карта'], ['cash', 'Наличные'], ['debt', 'В долг']].map(([k, t]) => `<button class="chip ${f === k ? 'on' : ''}" data-act="sales-filter" data-v="${k}">${t}</button>`).join('')}</div>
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
      <div class="top"><div><span class="badge ${isLate ? 'late' : 'debt'}">${isLate ? 'ДОЛГ · просрочен' : 'ДОЛГ'}</span>
        <div class="note" style="margin-top:8px">${o.note ? esc(o.note) : 'Без пометки'}</div>
        <div class="small muted">${num(o.qty)} шт${prodName(o)} · ${fmtDate(o.date)} · ${age === 0 ? 'сегодня' : `${age} ${plural(age, 'день', 'дня', 'дней')} назад`}</div></div>
        <div class="left">${money(o._left)}</div></div>
      ${o._paid ? `<div><div class="progress"><i style="width:${Math.min(100, o._paid / o._total * 100)}%"></i></div><div class="caption" style="margin-top:6px">Вернули ${money(o._paid)} из ${money(o._total)}</div></div>` : ''}
      <div class="acts"><button class="btn primary small" data-act="repay" data-id="${o.id}">Вернул</button><button class="btn small on-tint" data-act="edit" data-id="${o.id}">Изменить</button></div>
    </div>`;
  }).join('');
  return `<section class="split">
    <div class="card ${sum ? 'peach' : ''}"><div class="eyebrow">Не возвращено</div><div class="big">${money(sum)}</div>
      <div class="small">${open.length ? `${open.length} ${plural(open.length, 'долг', 'долга', 'долгов')}${late.length ? `, из них ${late.length} старше ${st.debtDays} дн.` : ''}` : 'Все долги возвращены'}</div></div>
    <div class="card"><h3>Как записать долг</h3><p class="small" style="margin:8px 0 16px;color:var(--body)">Долг — это продажа с оплатой «В долг». Пока деньги не вернули, сделка подсвечена оранжевым. Можно вернуть частями.</p>
      <a class="btn outline" href="#sales" data-act="new-debt">Продать в долг</a></div>
  </section>
  ${open.length ? `<section class="debts">${cards}</section>` : ''}
  <section class="card"><div class="card-head"><h2>Возвращённые</h2></div>${opList(closed)}</section>`;
}

const REP_TYPES = [['day', 'День'], ['week', 'Неделя'], ['month', 'Месяц'], ['year', 'Год'], ['all', 'Всё время'], ['custom', 'Свои даты']];
const METRICS = [['revenue', 'Выручка'], ['profit', 'Прибыль'], ['qty', 'Штуки']];
function niceMax(v) { if (v <= 0) return 0; const p = 10 ** Math.floor(Math.log10(v)), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }
function barChart(bs, metric) {
  const vals = bs.map(b => b.s[metric]), isQty = metric === 'qty';
  const top = niceMax(Math.max(0, ...vals)), bot = -niceMax(Math.max(0, ...vals.map(v => -v)));
  const span = top - bot;
  if (!span) return '<div class="empty">За этот период продаж нет</div>';
  const fmt = v => isQty ? `${num(v)} шт` : money(v);
  const y = v => (v - bot) / span * 100;
  const ticks = [...new Set([top, top / 2, 0, bot].filter(v => v >= bot))];
  const step = Math.ceil(bs.length / 7);
  return `<div class="chart" role="img" aria-label="${METRICS.find(m => m[0] === metric)[1]} по периодам">
    ${ticks.map(t => `<div class="tick ${t === 0 ? 'zero' : ''}" style="bottom:${y(t)}%"><span>${state.settings.hide && !isQty ? '' : num(t)}</span></div>`).join('')}
    <div class="cols">${bs.map((b, i) => {
      const v = b.s[metric];
      const bar = v > 0 ? `<i class="cbar pos" style="bottom:${y(0)}%;height:${v / span * 100}%"></i>` : v < 0 ? `<i class="cbar neg" style="top:${100 - y(0)}%;height:${-v / span * 100}%"></i>` : '';
      return `<div class="col" tabindex="0" data-tip="${esc(b.label)}|${esc(fmt(v))}">${bar}${i % step === 0 ? `<em>${b.short}</em>` : ''}</div>`;
    }).join('')}</div>
  </div>`;
}
function delta(cur, prev, what) {
  if (!prev) return '';
  const d = Math.round((cur - prev) / Math.abs(prev) * 100);
  if (!isFinite(d) || d === 0) return `<div class="d">как ${what}</div>`;
  return `<div class="d ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${Math.abs(d)}% к ${what}</div>`;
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
    prevName = { day: 'прошлому дню', week: 'прошлой неделе', month: 'прошлому месяцу', year: 'прошлому году' }[r.type];
  }
  const bs = buckets(r.type, from, to);
  const paySum = s.card + s.cash + s.debt;
  const pct = v => paySum ? Math.round(v / paySum * 100) + '%' : '—';
  const rows = bs.filter(b => b.s.qty || b.s.offQty || b.s.inQty);
  const reasons = Object.entries(s.reasons).sort((a, b) => b[1] - a[1]);
  const avgCheck = s.deals ? s.revenue / s.deals : 0;
  const ops = D.sorted.filter(o => o.date >= from && o.date <= to && inScope(o, ui.scope)).reverse();
  return `<section class="card">
    <div class="chips no-print" style="margin-bottom:16px">${REP_TYPES.map(([k, t]) => `<button class="chip ${r.type === k ? 'on' : ''}" data-act="rep-type" data-v="${k}">${t}</button>`).join('')}</div>
    ${r.type === 'custom' ? `<div class="two no-print" style="margin-bottom:16px"><label class="field"><span>С</span><input type="date" data-custom="0" value="${r.custom[0]}"></label><label class="field"><span>По</span><input type="date" data-custom="1" value="${r.custom[1]}"></label></div>` : ''}
    <div class="period-nav">
      ${nav ? `<button class="icon-btn no-print" data-act="rep-shift" data-d="-1" aria-label="Раньше">${ic('left')}</button>` : ''}
      <h1>${periodLabel(r.type, r.anchor, r.custom)}</h1>
      ${nav ? `<button class="icon-btn no-print" data-act="rep-shift" data-d="1" aria-label="Позже" ${isNow ? 'disabled style="opacity:.3"' : ''}>${ic('right')}</button>` : ''}
    </div>
  </section>
  <section class="kpis">
    <div class="tile"><div class="eyebrow">Продано</div><div class="v">${num(s.qty)} шт</div>${delta(s.qty, prev && prev.qty, prevName)}</div>
    <div class="tile"><div class="eyebrow">Выручка</div><div class="v">${money(s.revenue)}</div>${delta(s.revenue, prev && prev.revenue, prevName)}</div>
    <div class="tile dark"><div class="eyebrow">Прибыль чистыми</div><div class="v">${signed(s.profit)}</div><div class="d" style="color:inherit;opacity:.75">${s.revenue ? `${Math.round(s.profit / s.revenue * 100)}% от выручки` : 'продаж нет'}</div></div>
    <div class="tile"><div class="eyebrow">Закуплено</div><div class="v">${money(s.inSum)}</div><div class="d">${num(s.inQty)} шт пришло</div></div>
  </section>
  ${bs.length ? `<section class="card"><div class="card-head"><h2>${bs[0].from === bs[0].to ? 'По дням' : 'По месяцам'}</h2>
    <div class="seg no-print">${METRICS.map(([k, t]) => `<button data-act="rep-metric" data-v="${k}" class="${r.metric === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
    ${barChart(bs, r.metric)}</section>` : ''}
  <section class="split">
    <div class="card"><div class="card-head"><h2>Как платили</h2></div>
      ${paySum ? `<div class="stack">${[['card', s.card], ['cash', s.cash], ['debt', s.debt]].filter(x => x[1] > 0).map(([k, v]) => `<i class="c-${k}" style="flex:${v}"></i>`).join('')}</div>` : ''}
      <div class="legend">
        <div><i class="c-card"></i><span>На карту</span><b>${money(s.card)}</b><span>${pct(s.card)}</span></div>
        <div><i class="c-cash"></i><span>Наличными</span><b>${money(s.cash)}</b><span>${pct(s.cash)}</span></div>
        <div><i class="c-debt"></i><span>Ещё в долгу</span><b>${money(s.debt)}</b><span>${pct(s.debt)}</span></div>
      </div>
    </div>
    <div class="card"><div class="card-head"><h2>Итог</h2></div>
      <div class="rows">
        <div><span>Выручка (грязными)</span><b>${money(s.revenue)}</b></div>
        <div><span>Закупка проданного</span><b>${signed(-s.cogs)}</b></div>
        <div><span>Списано${s.offQty ? ` · ${num(s.offQty)} шт${reasons.length ? ' (' + reasons.map(([k, v]) => `${esc(k.toLowerCase())} ${v}`).join(', ') + ')' : ''}` : ''}</span><b>${signed(-s.offSum)}</b></div>
        <div class="total"><span>Прибыль (чистыми)</span><b>${signed(s.profit)}</b></div>
        <div><span>Сделок</span><b>${num(s.deals)}</b></div>
        <div><span>Средний чек</span><b>${money(avgCheck)}</b></div>
      </div>
    </div>
  </section>
  ${rows.length > 1 ? `<section class="card"><div class="card-head"><h2>Сводка</h2></div><div class="scroll-x"><table class="table">
    <thead><tr><th>Период</th><th>Продано</th><th>Выручка</th><th>Прибыль</th><th>Приход</th><th>Списано</th></tr></thead>
    <tbody>${rows.map(b => `<tr><td>${esc(b.label)}</td><td>${num(b.s.qty)}</td><td>${money(b.s.revenue)}</td><td class="${b.s.profit < 0 ? 'down' : ''}">${signed(b.s.profit)}</td><td>${b.s.inQty ? num(b.s.inQty) : ''}</td><td>${b.s.offQty ? num(b.s.offQty) : ''}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>Всего</td><td>${num(s.qty)}</td><td>${money(s.revenue)}</td><td>${signed(s.profit)}</td><td>${num(s.inQty)}</td><td>${num(s.offQty)}</td></tr></tfoot>
  </table></div></section>` : ''}
  <section class="card"><div class="card-head"><h2>Операции за период</h2><div class="stack-btns no-print"><button class="btn small" data-act="csv">Скачать для Excel</button><button class="btn small" data-act="print">Печать</button></div></div>${opList(ops, true)}</section>`;
}

function viewSettings() {
  const st = state.settings;
  return `<section class="card"><div class="card-head"><h2>Товары и цены</h2><button class="btn small" data-act="add-product">+ Товар</button></div>
    ${state.products.map(p => `<div class="prod" data-pid="${p.id}">
      <label class="field"><span>Название</span><input type="text" data-prod="name" maxlength="30" value="${esc(p.name)}"></label>
      <label class="field"><span>Цена за шт</span><input type="number" inputmode="decimal" min="0" step="any" data-prod="price" value="${p.price}"></label>
      <button class="icon-btn" data-act="del-product" data-id="${p.id}" aria-label="Удалить товар" title="Удалить" ${state.products.length < 2 ? 'disabled style="opacity:.3"' : ''}>${ic('trash')}</button>
    </div>`).join('')}
  </section>
  <section class="card"><div class="card-head"><h2>Правила</h2></div><div class="form">
    <div class="two">
      <label class="field"><span>Скидка по галочке, %</span><input type="number" inputmode="numeric" min="0" max="100" data-set="discount" value="${st.discount}"></label>
      <label class="field"><span>Валюта</span><input type="text" maxlength="5" data-set="currency" value="${esc(st.currency)}"></label>
    </div>
    <div class="two">
      <label class="field"><span>Предупреждать, когда осталось, шт</span><input type="number" inputmode="numeric" min="0" data-set="lowStock" value="${st.lowStock}"></label>
      <label class="field"><span>Долг просрочен через, дней</span><input type="number" inputmode="numeric" min="1" data-set="debtDays" value="${st.debtDays}"></label>
    </div>
  </div></section>
  <section class="split">
    <div class="card"><div class="card-head"><h2>Оформление</h2></div>
      <div class="seg full">${[['auto', 'Как в системе'], ['light', 'Светлая'], ['dark', 'Тёмная']].map(([k, t]) => `<button data-act="theme" data-v="${k}" class="${st.theme === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
    <div class="card"><div class="card-head"><h2>Сервер</h2>${connected() ? '<span class="badge ok">подключён</span>' : ''}</div>
      ${connected()
        ? `<p class="small" id="syncLine" style="color:var(--body);margin-bottom:16px">${esc(syncText())}</p>
           <div class="stack-btns"><button class="btn primary" data-act="sync-now">Обменяться сейчас</button><button class="btn" data-act="sync-off">Отключить</button></div>`
        : `<p class="small" style="color:var(--body);margin-bottom:16px">Записи будут храниться в твоей Google Таблице и совпадать на всех устройствах. Как получить адрес и пароль — в файле backend/README.md.</p>
           <form class="form" data-form="connect" autocomplete="off">
             <label class="field"><span>Адрес сервера</span><input name="url" type="text" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec" required></label>
             <label class="field"><span>Пароль сервера</span><input name="token" type="password" autocomplete="off" required></label>
             <button class="btn primary">Подключить</button></form>`}
    </div>
  </section>
  <section class="split">
    <div class="card"><div class="card-head"><h2>Код на вход</h2></div>
      <p class="small" style="color:var(--body);margin-bottom:16px">${st.pin ? 'Код включён: его спросят при открытии сайта.' : 'Сайт будет спрашивать код при открытии. Это защита от случайного взгляда, а не шифрование.'}</p>
      <div class="stack-btns"><button class="btn outline" data-act="pin">${st.pin ? 'Сменить код' : 'Поставить код'}</button>${st.pin ? '<button class="btn" data-act="pin-off">Убрать код</button>' : ''}</div></div>
    <div class="card"><div class="card-head"><h2>Копия данных</h2></div>
      <p class="small" style="color:var(--body);margin-bottom:16px">${connected() ? 'Записи лежат на сервере и на этом устройстве. Копия в файл — запасной вариант.' : 'Пока сервер не подключён, записи хранятся только в этом браузере. Сохраняй копию в файл, чтобы не потерять их.'}</p>
      <div class="stack-btns"><button class="btn primary" data-act="backup">Сохранить копию</button><button class="btn outline" data-act="restore">Загрузить из копии</button><input type="file" id="restoreFile" accept="application/json,.json" hidden></div></div>
  </section>
  <section class="card"><div class="card-head"><h2>Опасная зона</h2></div><button class="btn danger" data-act="wipe">Стереть все записи</button>
    <p class="caption" style="margin-top:16px">Остаток · версия ${VERSION} · записей: ${state.ops.length}</p></section>`;
}

/* ── Отрисовка ── */
function render() {
  if (!VIEWS.some(v => v[0] === ui.view) && ui.view !== 'settings') ui.view = 'home';
  if (state.products.length < 2 || (ui.scope !== 'all' && !product(ui.scope))) ui.scope = state.products[0].id;
  const nDebts = openDebts('all').length;
  $('#tabs').innerHTML = VIEWS.map(([k, t]) => `<a href="#${k}" class="${ui.view === k ? 'on' : ''}"><span class="pill">${ic(k)}${k === 'debts' && nDebts ? `<span class="dot">${nDebts}</span>` : ''}</span>${t}</a>`).join('');
  $('#hideBtn').innerHTML = ic(state.settings.hide ? 'eyeOff' : 'eye');
  $('#hideBtn').classList.toggle('on', state.settings.hide);
  $('#gearBtn').innerHTML = ic('gear');
  $('#syncBtn').innerHTML = ic('cloud'); $('#syncBtn').hidden = !connected();
  $('#gearBtn').classList.toggle('on', ui.view === 'settings');
  $('#scope').innerHTML = state.products.length > 1 && ui.view !== 'settings'
    ? [['all', 'Все товары'], ...state.products.map(p => [p.id, p.name])].map(([k, t]) => `<button class="chip ${ui.scope === k ? 'on' : ''}" data-act="scope" data-v="${k}">${esc(t)}</button>`).join('') : '';
  $('#app').innerHTML = { home: viewHome, stock: viewStock, sales: viewSales, debts: viewDebts, report: viewReport, settings: viewSettings }[ui.view]();
  dealOut(); stockOut();
  $('#tip').hidden = true;
}
function go(view) { if (location.hash !== '#' + view) location.hash = view; else { ui.view = view; render(); } }
window.addEventListener('hashchange', () => { ui.view = location.hash.slice(1) || 'home'; render(); window.scrollTo(0, 0); });

/* ── Сервер ──
   Сайт всегда работает с локальной копией, а с сервером обменивается в фоне:
   шлёт записи, изменённые после прошлого обмена, и получает полный список.
   У записи с одним id побеждает более поздняя метка времени u. */
const SHARED = ['currency', 'discount', 'lowStock', 'debtDays'];   // настройки, общие для всех устройств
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
  if (sync.status === 'busy') return 'Идёт обмен с сервером…';
  if (sync.status === 'error') return 'Не получилось: ' + sync.err;
  if (sync.status === 'offline') return 'Нет интернета. Записи сохраняются на устройстве и уйдут на сервер позже.';
  if (!state.sync.at) return 'Ещё не обменивались';
  const d = new Date(state.sync.at);
  return `Данные на сервере. Последний обмен: ${iso(d) === today() ? 'сегодня' : fmtDate(iso(d))} в ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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
    catch (e) { throw new Error('нет связи с сервером'); }
    try { j = await res.json(); } catch (e) { throw new Error('сервер ответил непонятно — проверь адрес, он должен заканчиваться на /exec'); }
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
  const cur = esc(state.settings.currency);
  const common = `<label class="field"><span>Дата</span><input name="date" type="date" value="${op.date}" max="${today()}" required></label>`;
  let body, title;
  if (op.type === 'in') {
    title = 'Приход';
    body = `<div class="two"><label class="field"><span>Штук</span><input name="qty" type="number" inputmode="numeric" min="1" step="1" value="${op.qty}" required></label>
      <label class="field"><span>Закупка за шт</span><div class="suffix"><input name="cost" type="number" inputmode="decimal" min="0" step="any" value="${op.cost}" required><i>${cur}</i></div></label></div>${common}`;
  } else if (op.type === 'writeoff') {
    title = 'Списание';
    body = `<label class="field"><span>Штук</span><input name="qty" type="number" inputmode="numeric" min="1" step="1" value="${op.qty}" required></label>
      <label class="field"><span>Причина</span><select name="reason">${REASONS.map(r => `<option ${op.reason === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>${common}`;
  } else {
    title = 'Продажа';
    const pays = (op.payments || []).map(p => `<div><span>${fmtDate(p.date)} · ${PAY[p.pay].toLowerCase()}</span><b>${money(p.amount)}</b></div>`).join('');
    body = `<div class="two"><label class="field"><span>Штук</span><input name="qty" type="number" inputmode="numeric" min="1" step="1" value="${op.qty}" required></label>
      <label class="field"><span>Цена за шт</span><div class="suffix"><input name="price" type="number" inputmode="decimal" min="0" step="any" value="${op.price}" required><i>${cur}</i></div></label></div>
      <label class="field"><span>Оплата</span><select name="pay">${Object.entries(PAY).map(([k, t]) => `<option value="${k}" ${op.pay === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field"><span>Пометка</span><input name="note" type="text" maxlength="40" value="${esc(op.note || '')}"></label>${common}
      ${pays ? `<div><div class="eyebrow">Возвраты долга</div><div class="rows">${pays}</div></div>` : ''}`;
  }
  openDlg(`<form class="form" data-form="edit" data-id="${op.id}"><h2>${title}</h2>${body}
    <div class="dlg-acts"><button type="button" class="btn danger" data-act="del-op" data-id="${op.id}">Удалить</button>
    <span class="stack-btns"><button type="button" class="btn" data-act="close">Отмена</button><button class="btn primary">Сохранить</button></span></div></form>`);
}
function repayDlg(id) {
  const op = state.ops.find(o => o.id === id); if (!op) return;
  openDlg(`<form class="form" data-form="repay" data-id="${op.id}"><h2>Возврат долга</h2>
    <p class="small" style="color:var(--body)">${op.note ? esc(op.note) + ' · ' : ''}осталось вернуть ${money(op._left)}</p>
    <label class="field"><span>Сколько вернули</span><div class="suffix"><input name="amount" type="number" inputmode="decimal" min="0.01" step="any" max="${op._left}" value="${op._left}" required><i>${esc(state.settings.currency)}</i></div></label>
    <div class="field"><span>Как вернули</span><div class="seg full">${['card', 'cash'].map((p, i) => `<label><input type="radio" name="pay" value="${p}" ${i ? '' : 'checked'}><span>${PAY[p]}</span></label>`).join('')}</div></div>
    <label class="field"><span>Дата</span><input name="date" type="date" value="${today()}" min="${op.date}" max="${today()}" required></label>
    <div class="dlg-acts"><button type="button" class="btn" data-act="close">Отмена</button><button class="btn primary">Записать возврат</button></div></form>`);
}
function pinDlg() {
  openDlg(`<form class="form" data-form="pin"><h2>Код на вход</h2>
    <label class="field"><span>Новый код, от 4 цифр</span><input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" autocomplete="new-password" required></label>
    <label class="field"><span>Ещё раз</span><input name="pin2" type="password" inputmode="numeric" minlength="4" maxlength="8" autocomplete="new-password" required></label>
    <p class="caption">Если забудешь код, данные можно будет вернуть только из сохранённой копии.</p>
    <div class="dlg-acts"><button type="button" class="btn" data-act="close">Отмена</button><button class="btn primary">Сохранить</button></div></form>`);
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
  lock.innerHTML = `<form data-form="unlock"><div class="logo">Остаток</div><input name="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="Код" aria-label="Код" autofocus><button class="btn primary wide">Войти</button><div class="small" id="lockMsg">&nbsp;</div></form>`;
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
  const T = { in: 'Приход', writeoff: 'Списание', sale: 'Продажа' };
  const n = v => String(Math.round(v * 100) / 100).replace('.', ',');
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Дата', 'Операция', 'Товар', 'Штук', 'Цена за шт', 'Сумма', 'Оплата', 'Скидка %', 'Закупка', 'Прибыль', 'Остаток долга', 'Пометка']];
  for (const o of D.sorted) {
    if (o.date < from || o.date > to || !inScope(o, ui.scope)) continue;
    const name = product(o.productId)?.name || '';
    if (o.type === 'in') rows.push([o.date, T.in, name, o.qty, n(o.cost), n(o._sum), '', '', n(o._sum), '', '', '']);
    else if (o.type === 'writeoff') rows.push([o.date, T.writeoff, name, o.qty, '', '', '', '', n(o._cogs), n(-o._cogs), '', o.reason || '']);
    else rows.push([o.date, T.sale, name, o.qty, n(o.price), n(o._total), PAY[o.pay], o.disc || '', n(o._cogs), n(o._profit), o.pay === 'debt' ? n(o._left) : '', o.note || '']);
  }
  download(`ostatok-${from === '0000-01-01' ? 'vse' : from + '_' + to}.csv`, '﻿' + rows.map(r => r.map(q).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
}

/* ── События ── */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act, v = b.dataset.v, id = b.dataset.id;
  switch (act) {
    case 'toggle-hide': state.settings.hide = !state.settings.hide; save(); render(); break;
    case 'scope': ui.scope = v; resetSale(ui.sale); if (v !== 'all') { ui.sale.pid = v; ui.sale.base = product(v).price; } resetStockForms(); render(); break;
    case 'mode': state.settings.mode = v; save(); render(); break;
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
    case 'repay': repayDlg(id); break;
    case 'close': dlg.close(); break;
    case 'del-op':
      if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Точно удалить?'; break; }
      state.gone.ops[id] = now(); state.ops = state.ops.filter(o => o.id !== id); save(); dlg.close(); render(); toast('Запись удалена'); break;
    case 'rep-type': ui.rep.type = v; ui.rep.anchor = today(); render(); break;
    case 'rep-shift': if (!b.disabled) { ui.rep.anchor = shift(ui.rep.type, ui.rep.anchor, +b.dataset.d); render(); } break;
    case 'rep-metric': ui.rep.metric = v; render(); break;
    case 'csv': exportCsv(); break;
    case 'print': window.print(); break;
    case 'add-product': state.products.push({ id: uid(), name: `Товар ${state.products.length + 1}`, price: 500, u: now() }); save(); render(); break;
    case 'del-product': {
      if (state.products.length < 2) break;
      const n = state.ops.filter(o => o.productId === id).length;
      if (!b.classList.contains('on')) { b.classList.add('on'); toast(n ? `Нажми ещё раз: удалится товар и его записи (${n})` : 'Нажми ещё раз, чтобы удалить товар', true); break; }
      const t = now(); state.gone.products[id] = t; state.ops.forEach(o => { if (o.productId === id) state.gone.ops[o.id] = t; });
      state.products = state.products.filter(p => p.id !== id); state.ops = state.ops.filter(o => o.productId !== id);
      save(); resetSale(); resetStockForms(); render(); break;
    }
    case 'theme': state.settings.theme = v; saveLocal(); applyTheme(); render(); break;
    case 'sync-now': syncNow().then(ok => toast(ok ? 'Данные на сервере' : syncText(), !ok)); break;
    case 'sync-off': state.sync.url = ''; state.sync.token = ''; saveLocal(); setSync('idle'); render(); toast('Сервер отключён, записи остались на устройстве'); break;
    case 'pin': pinDlg(); break;
    case 'pin-off': state.settings.pin = null; save(); render(); toast('Код убран'); break;
    case 'backup': download(`ostatok-kopiya-${today()}.json`, JSON.stringify(Object.assign({}, state, { sync: undefined }), (k, v) => k[0] === '_' ? undefined : v), 'application/json'); break;
    case 'restore': $('#restoreFile').click(); break;
    case 'wipe':
      if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Точно стереть все записи?'; break; }
      { const t = now(); state.ops.forEach(o => { state.gone.ops[o.id] = t; }); state.ops = []; }
      save(); resetSale(); resetStockForms(); render(); toast('Записи стёрты'); break;
  }
});

document.addEventListener('input', e => {
  const t = e.target, form = t.closest('form[data-form]');
  if (form && form.dataset.form === 'sale') {
    const f = ui.sale;
    if (t.name === 'pid') { f.pid = t.value; f.base = product(f.pid).price; form.elements.base.value = f.base; }
    else if (t.name === 'disc') f.disc = t.checked;
    else if (t.name === 'pay') { f.pay = t.value; $('#noteField').hidden = f.pay !== 'debt'; }
    else f[t.name] = t.value;
    dealOut();
  } else if (form && (form.dataset.form === 'in' || form.dataset.form === 'off')) {
    const f = form.dataset.form === 'in' ? ui.inForm : ui.offForm;
    f[t.name] = t.value;
    if (t.name === 'pid') { if (form.dataset.form === 'in') f.cost = D.stock[f.pid].lastCost || ''; render(); return; }
    stockOut();
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.set) {
    const k = t.dataset.set;
    state.settings[k] = k === 'currency' ? (t.value.trim() || 'грн') : Math.max(k === 'debtDays' ? 1 : 0, Math.min(k === 'discount' ? 100 : 1e6, Math.floor(+t.value) || 0));
    state.settingsAt = now(); save(); toast('Сохранено');
  } else if (t.dataset.prod) {
    const p = product(t.closest('[data-pid]').dataset.pid);
    if (t.dataset.prod === 'name') p.name = t.value.trim() || 'Товар'; else p.price = Math.max(0, +t.value || 0);
    p.u = now();
    save(); resetSale(); toast('Сохранено');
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
      toast(`Загружено записей: ${state.ops.length}`);
    }).catch(() => toast('Это не файл копии «Остатка»', true));
    t.value = '';
  }
});

document.addEventListener('submit', async e => {
  const form = e.target.closest('form[data-form]'); if (!form) return;
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(form)), kind = form.dataset.form;
  const int = v => Math.floor(+v || 0), pos = v => Math.max(0, +v || 0);
  if (kind === 'sale') {
    const f = ui.sale, qty = int(f.qty), s = D.stock[f.pid];
    if (qty < 1) return toast('Укажи количество', true);
    if (qty > s.qty) return toast(`В наличии только ${num(Math.max(0, s.qty))} шт`, true);
    const pct = f.disc ? state.settings.discount : 0, base = pos(f.base);
    const op = { id: uid(), type: 'sale', productId: f.pid, date: f.date || today(), ts: Date.now(), qty, base, disc: pct, price: Math.round(base * (100 - pct)) / 100, pay: f.pay, note: f.pay === 'debt' ? f.note.trim() : '', payments: [], u: now() };
    state.ops.push(op); save(); resetSale(f); render();
    toast(`${op.pay === 'debt' ? 'Записано в долг' : 'Продано'}: ${num(qty)} шт · ${money(op._total)}`);
  } else if (kind === 'in') {
    const f = ui.inForm, qty = int(f.qty);
    if (qty < 1) return toast('Укажи количество', true);
    state.ops.push({ id: uid(), type: 'in', productId: f.pid, date: f.date || today(), ts: Date.now(), qty, cost: pos(f.cost), u: now() });
    save(); resetStockForms(); render(); toast(`Приход: +${num(qty)} шт`);
  } else if (kind === 'off') {
    const f = ui.offForm, qty = int(f.qty), s = D.stock[f.pid];
    if (qty < 1) return toast('Укажи количество', true);
    if (qty > s.qty) return toast(`В наличии только ${num(Math.max(0, s.qty))} шт`, true);
    state.ops.push({ id: uid(), type: 'writeoff', productId: f.pid, date: f.date || today(), ts: Date.now(), qty, reason: f.reason, u: now() });
    save(); resetStockForms(); render(); toast(`Списано: ${num(qty)} шт`);
  } else if (kind === 'edit') {
    const op = state.ops.find(o => o.id === form.dataset.id); if (!op) return;
    const qty = int(fd.qty); if (qty < 1) return toast('Укажи количество', true);
    op.qty = qty; op.date = fd.date || op.date; op.u = now();
    if (op.type === 'in') op.cost = pos(fd.cost);
    else if (op.type === 'writeoff') op.reason = fd.reason;
    else {
      op.price = pos(fd.price); op.note = fd.note.trim();
      if (op.price !== Math.round(op.base * (100 - op.disc)) / 100) { op.base = op.price; op.disc = 0; }
      if (op.pay !== fd.pay) { op.pay = fd.pay; op.payments = []; }
    }
    save(); dlg.close(); render(); toast('Сохранено');
  } else if (kind === 'repay') {
    const op = state.ops.find(o => o.id === form.dataset.id); if (!op) return;
    const amount = Math.min(op._left, pos(fd.amount)); if (amount <= 0) return toast('Укажи сумму', true);
    (op.payments = op.payments || []).push({ id: uid(), date: fd.date || today(), amount, pay: fd.pay }); op.u = now();
    save(); dlg.close(); render();
    toast(op._left > 0 ? `Вернули ${money(amount)}, осталось ${money(op._left)}` : 'Долг возвращён полностью');
  } else if (kind === 'connect') {
    const url = fd.url.trim(), token = fd.token;
    if (!/^https:\/\/\S+$/.test(url)) return toast('Адрес должен начинаться с https://', true);
    // Записи, сделанные до подключения, помечаем временем — так они уйдут на сервер
    const t = now();
    for (const r of [...state.ops, ...state.products]) if (r.u === undefined) r.u = t;
    if (!state.settingsAt) state.settingsAt = t;
    state.sync = { url, token, last: '', at: '' };
    const ok = await syncNow();
    if (!ok) { const why = syncText(); state.sync.url = ''; state.sync.token = ''; saveLocal(); setSync('idle'); return toast(why, true); }
    render(); toast('Сервер подключён');
  } else if (kind === 'pin') {
    if (!/^\d{4,8}$/.test(fd.pin)) return toast('Код — от 4 до 8 цифр', true);
    if (fd.pin !== fd.pin2) return toast('Коды не совпадают', true);
    const salt = uid();
    state.settings.pin = { salt, hash: await hashPin(fd.pin, salt) };
    sessionStorage.setItem('ostatok.open', '1'); save(); dlg.close(); render(); toast('Код установлен');
  } else if (kind === 'unlock') {
    const p = state.settings.pin;
    if (await hashPin(fd.pin, p.salt) === p.hash) { sessionStorage.setItem('ostatok.open', '1'); lockIfNeeded(); }
    else { $('#lockMsg').textContent = 'Неверный код'; form.elements.pin.value = ''; form.elements.pin.focus(); }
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
