import { api } from '../api.js';
import { icon } from '../icons.js';
import { L, formatMoney, formatQty, formatDate, formatDateTime, esc } from '../i18n.js';
import { toast, openModal, closeModal, confirmDialog, alertDialog, pageHeader, emptyState, badge, spinner } from '../ui.js';

/* ------------------------------------------------------------------ */
/* Constants & module state                                            */
/* ------------------------------------------------------------------ */

const METHODS = ['Cash', 'bKash', 'Nagad', 'Bank'];
const RANGES = ['today', 'week', 'month', 'all'];
const STATUSES = ['all', 'paid', 'due', 'void'];

function createDraft() {
  return { supplierId: '', items: [], paid: '', paidTouched: false, method: 'Cash', note: '' };
}

const ui = {
  tab: 'new',
  category: 'all',
  pickerQuery: '',
  draft: createDraft(),
  hist: { range: 'month', search: '', status: 'all' },
};

const cache = { ready: false, products: [], suppliers: [], purchases: null };

let rootEl = null;
let ctxRef = null;
let renderCtrl = null;
let renderSeq = 0;
let histSeq = 0;
let searchTimer = null;
let focusTimer = null;
let submitting = false;
let exporting = false;

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function round2(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 100) / 100 : 0;
}

function round3(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 1000) / 1000 : 0;
}

function isPositiveNum(v) {
  if (String(v ?? '').trim() === '') return false;
  const n = Number(v);
  return Number.isFinite(n) && n > 0;
}

function isNonNegNum(v) {
  if (String(v ?? '').trim() === '') return false;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0;
}

function plainNum(n) {
  const v = round2(n);
  return Number.isInteger(v) ? String(v) : String(v);
}

function initialsOf(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const chars = (w) => Array.from(w);
  if (words.length === 1) return chars(words[0]).slice(0, 2).join('').toUpperCase();
  return (chars(words[0])[0] + chars(words[1])[0]).toUpperCase();
}

function tintFor(str) {
  const s = String(str || '');
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 4;
}

function normalizeList(res) {
  const items = Array.isArray(res?.items) ? res.items : [];
  let totals = res?.totals;
  if (!totals || typeof totals !== 'object') {
    totals = { count: items.length, total: 0, paid: 0, due: 0, voided: 0 };
    for (const it of items) {
      if (it.status === 'void') continue;
      totals.total += Number(it.total) || 0;
      totals.paid += Number(it.paid) || 0;
      totals.due += Number(it.due_amount) || 0;
    }
    totals.total = round2(totals.total);
    totals.paid = round2(totals.paid);
    totals.due = round2(totals.due);
  }
  return { items, totals };
}

function historyPayload() {
  const p = { range: ui.hist.range, status: ui.hist.status };
  const q = ui.hist.search.trim();
  if (q) p.search = q;
  return p;
}

function rangeLabel(r) {
  switch (r) {
    case 'today': return L('Today', 'আজ');
    case 'week': return L('This week', 'এই সপ্তাহ');
    case 'month': return L('This month', 'এই মাস');
    default: return L('All', 'সব');
  }
}

function statusOptionLabel(s) {
  switch (s) {
    case 'paid': return L('Paid', 'পরিশোধিত');
    case 'due': return L('Due', 'বাকি');
    case 'void': return L('Void', 'বাতিল');
    default: return L('All statuses', 'সব স্ট্যাটাস');
  }
}

function purchaseStatus(p) {
  const row = p || {};
  if (row.status === 'void') return { key: 'void', tone: 'danger', label: L('Void', 'বাতিল') };
  if ((Number(row.due_amount) || 0) > 0.005) return { key: 'due', tone: 'warning', label: L('Due', 'বাকি') };
  return { key: 'paid', tone: 'success', label: L('Paid', 'পরিশোধিত') };
}

function normalizeDetail(res) {
  if (!res || typeof res !== 'object') return null;
  let purchase = null;
  if (res.purchase && typeof res.purchase === 'object') purchase = res.purchase;
  else if (res.invoice_no || res.id != null) purchase = res;
  if (!purchase) return null;
  const items = Array.isArray(res.items) ? res.items : (Array.isArray(purchase.items) ? purchase.items : []);
  const sup = res.supplier && typeof res.supplier === 'object' ? res.supplier : {};
  return {
    purchase,
    items,
    supplier_name: purchase.supplier_name ?? res.supplier_name ?? sup.name ?? '',
    supplier_phone: purchase.supplier_phone ?? res.supplier_phone ?? sup.phone ?? '',
  };
}

/* ------------------------------------------------------------------ */
/* Draft helpers                                                       */
/* ------------------------------------------------------------------ */

function resetDraft() {
  ui.draft = createDraft();
  ui.pickerQuery = '';
  ui.category = 'all';
}

function findProduct(id) {
  return cache.products.find((p) => Number(p.id) === Number(id)) || null;
}

function draftQty(id) {
  const item = ui.draft.items.find((it) => Number(it.product_id) === Number(id));
  if (!item) return 0;
  const q = Number(item.quantity);
  return Number.isFinite(q) && q > 0 ? q : 0;
}

function lineTotalOf(item) {
  if (!isPositiveNum(item.quantity) || !isNonNegNum(item.unit_cost)) return 0;
  return round2(Number(item.quantity) * Number(item.unit_cost));
}

function calcTotals() {
  let qty = 0;
  let total = 0;
  for (const it of ui.draft.items) {
    if (isPositiveNum(it.quantity)) qty += Number(it.quantity);
    total += lineTotalOf(it);
  }
  return { count: ui.draft.items.length, qty: round3(qty), total: round2(total) };
}

function paidState(total, rawOverride) {
  const raw = rawOverride !== undefined
    ? rawOverride
    : (ui.draft.paidTouched ? ui.draft.paid : plainNum(total));
  const trimmed = String(raw ?? '').trim();
  const n = Number(trimmed);
  const parsed = trimmed !== '' && Number.isFinite(n) ? n : NaN;
  const over = Number.isFinite(parsed) && parsed > total + 0.005;
  const bad = !Number.isFinite(parsed) || parsed < 0 || over;
  const paidNum = Number.isFinite(parsed) ? parsed : 0;
  const due = Math.max(0, round2(total - paidNum));
  const fullActive = total > 0.005 && Number.isFinite(parsed) && Math.abs(parsed - total) <= 0.005;
  const noneActive = total > 0.005 && Number.isFinite(parsed) && parsed === 0;
  let note;
  if (over) note = L('Paid is more than the total', 'পরিশোধ মোটের চেয়ে বেশি');
  else if (due > 0.005) note = L('Remaining with supplier', 'সরবরাহকারীর কাছে বাকি থাকবে');
  else if (total > 0.005) note = L('Paid in full', 'সম্পূর্ণ পরিশোধিত');
  else note = L('No amount due', 'কোনো বাকি নেই');
  return { raw: String(raw ?? ''), parsed, paidNum, due, over, bad, fullActive, noneActive, note };
}

/* ------------------------------------------------------------------ */
/* Data loading                                                        */
/* ------------------------------------------------------------------ */

function notifyError(reason, fallback) {
  toast(reason?.message || fallback, 'error');
}

async function reloadProducts() {
  const res = await api('products.list', {});
  const items = Array.isArray(res?.items) ? res.items : [];
  cache.products = items.filter((p) => Number(p.is_active ?? 1) !== 0);
  if (ui.category !== 'all' && !cache.products.some((p) => categoryKey(p) === ui.category)) ui.category = 'all';
}

async function reloadSuppliers() {
  const res = await api('suppliers.list', { filter: 'all' });
  const items = Array.isArray(res?.items) ? res.items : [];
  cache.suppliers = items.filter((s) => Number(s.is_active ?? 1) !== 0);
  if (ui.draft.supplierId && !cache.suppliers.some((s) => String(s.id) === String(ui.draft.supplierId))) {
    ui.draft.supplierId = '';
  }
}

async function reloadPurchasesQuiet() {
  const res = await api('purchases.list', historyPayload());
  cache.purchases = normalizeList(res);
}

async function loadAll(seq) {
  const results = await Promise.allSettled([
    api('products.list', {}),
    api('suppliers.list', { filter: 'all' }),
    api('purchases.list', historyPayload()),
  ]);
  if (seq !== renderSeq) return;
  const [pr, sr, hr] = results;
  if (pr.status === 'fulfilled') {
    const items = Array.isArray(pr.value?.items) ? pr.value.items : [];
    cache.products = items.filter((p) => Number(p.is_active ?? 1) !== 0);
    if (ui.category !== 'all' && !cache.products.some((p) => categoryKey(p) === ui.category)) ui.category = 'all';
  } else {
    notifyError(pr.reason, L('Could not load products.', 'পণ্য লোড করা যায়নি।'));
  }
  if (sr.status === 'fulfilled') {
    const items = Array.isArray(sr.value?.items) ? sr.value.items : [];
    cache.suppliers = items.filter((s) => Number(s.is_active ?? 1) !== 0);
    if (ui.draft.supplierId && !cache.suppliers.some((s) => String(s.id) === String(ui.draft.supplierId))) {
      ui.draft.supplierId = '';
    }
  } else {
    notifyError(sr.reason, L('Could not load suppliers.', 'সরবরাহকারী লোড করা যায়নি।'));
  }
  if (hr.status === 'fulfilled') {
    cache.purchases = normalizeList(hr.value);
  } else {
    if (!cache.purchases) cache.purchases = normalizeList(null);
    notifyError(hr.reason, L('Could not load purchases.', 'ক্রয়ের তালিকা লোড করা যায়নি।'));
  }
  cache.ready = true;
}

/* ------------------------------------------------------------------ */
/* Params, render & paint                                              */
/* ------------------------------------------------------------------ */

function consumeParams(ctx) {
  const p = ctx?.params;
  if (!p || typeof p !== 'object') return null;
  let openId = null;
  const requestedTab = (p.tab === 'new' || p.tab === 'history') ? p.tab : null;
  if (p.fresh) {
    resetDraft();
    ui.tab = 'new';
  }
  if (requestedTab) ui.tab = requestedTab;
  if (typeof p.search === 'string' && p.search.trim() !== '') {
    ui.hist.search = p.search;
    if (!requestedTab && !p.fresh) ui.tab = 'history';
  }
  if (p.openId !== undefined && p.openId !== null && p.openId !== '') {
    openId = p.openId;
    if (!requestedTab && !p.fresh) ui.tab = 'history';
  }
  delete p.fresh;
  delete p.tab;
  delete p.search;
  delete p.openId;
  return openId;
}

export async function render(root, ctx) {
  if (!root) return;
  const seq = ++renderSeq;
  rootEl = root;
  ctxRef = ctx || {};
  if (renderCtrl) renderCtrl.abort();
  renderCtrl = new AbortController();
  clearTimeout(searchTimer);
  searchTimer = null;
  clearTimeout(focusTimer);
  focusTimer = null;

  const openId = consumeParams(ctxRef);

  if (!cache.ready) {
    root.innerHTML = `<div class="page pur-page">${pageHeaderHtml()}${loadingHtml()}</div>`;
  } else {
    paint();
  }
  bindEvents(renderCtrl.signal);

  await loadAll(seq);
  if (seq !== renderSeq) return;
  paint();

  if (openId != null) {
    await openDetailById(openId, seq);
  } else if (ui.tab === 'new') {
    focusPicker();
  }
}

function loadingHtml() {
  return `<div class="pur-loading">${spinner(L('Loading purchases…', 'ক্রয় লোড হচ্ছে…'))}</div>`;
}

function paint() {
  if (!rootEl) return;
  rootEl.innerHTML = pageHtml();
}

function focusPicker() {
  clearTimeout(focusTimer);
  focusTimer = setTimeout(() => {
    focusTimer = null;
    if (ui.tab !== 'new') return;
    const backdrop = typeof document !== 'undefined' ? document.querySelector('#modal-root .modal-backdrop') : null;
    if (backdrop && !backdrop.hidden && backdrop.getAttribute('aria-hidden') !== 'true') return;
    const input = rootEl?.querySelector('[data-picker-search]');
    if (input && document.activeElement !== input) input.focus({ preventScroll: true });
  }, 30);
}

function pageHeaderHtml() {
  const isNew = ui.tab === 'new';
  const header = pageHeader({
    title: L('Purchases', 'ক্রয়'),
    subtitle: isNew
      ? L('Buy stock from suppliers — stock and bills update together.', 'সরবরাহকারীর কাছ থেকে স্টক কিনুন — স্টক ও বিল একসাথে আপডেট হয়।')
      : L('Every supplier bill in one place — see what is paid and what is still due.', 'সব সরবরাহকারীর বিল এক জায়গায় — কোনটা পরিশোধিত আর কোনটা বাকি দেখে নিন।'),
    actions: isNew
      ? ''
      : `<button type="button" class="btn btn-outline pur-export-btn" data-action="export-csv">${icon('download', 17)} <span>${L('Export CSV', 'CSV এক্সপোর্ট')}</span></button>`,
  });
  return header;
}

function pageHtml() {
  const isNew = ui.tab === 'new';
  return `
  <div class="page pur-page pur-tab-${isNew ? 'new' : 'history'}">
    ${pageHeaderHtml()}
    <div class="pur-topbar">
      <div class="segmented pur-tabs" role="tablist" aria-label="${esc(L('Purchases sections', 'ক্রয়ের বিভাগ'))}">
        <button type="button" role="tab" id="pur-tab-new" class="seg-btn${isNew ? ' active' : ''}" aria-selected="${isNew}" aria-controls="pur-panel" data-tab="new">${icon('plus', 16, 2.1)}<span>${L('New Purchase', 'নতুন ক্রয়')}</span></button>
        <button type="button" role="tab" id="pur-tab-history" class="seg-btn${!isNew ? ' active' : ''}" aria-selected="${!isNew}" aria-controls="pur-panel" data-tab="history">${icon('receipt', 16)}<span>${L('Purchase History', 'ক্রয়ের ইতিহাস')}</span></button>
      </div>
      <p class="pur-topbar-note">${isNew
        ? `${icon('shield', 14)} <span>${L('Saved offline on this computer', 'এই কম্পিউটারেই অফলাইনে সংরক্ষিত')}</span>`
        : `${icon('truck', 14)} <span>${L('Voiding a bill reverses its stock', 'বিল বাতিল করলে স্টকও সমন্বয় হয়')}</span>`}</p>
    </div>
    <section id="pur-panel" class="pur-panel" role="tabpanel" aria-labelledby="${isNew ? 'pur-tab-new' : 'pur-tab-history'}" tabindex="-1">
      ${isNew ? newTabHtml() : historyTabHtml()}
    </section>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* New purchase — product picker                                       */
/* ------------------------------------------------------------------ */

function categoryKey(p) {
  if (p.category_id !== null && p.category_id !== undefined && p.category_id !== '') return `c${p.category_id}`;
  if (p.category_name) return `n:${p.category_name}`;
  return 'none';
}

function productCategories() {
  const map = new Map();
  for (const p of cache.products) {
    const key = categoryKey(p);
    if (!map.has(key)) {
      map.set(key, { key, label: p.category_name || L('Uncategorized', 'অশ্রেণিবদ্ধ'), count: 0 });
    }
    map.get(key).count += 1;
  }
  return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
}

function visibleProducts() {
  let list = cache.products.slice();
  if (ui.category !== 'all') list = list.filter((p) => categoryKey(p) === ui.category);
  const q = ui.pickerQuery.trim().toLowerCase();
  if (q) {
    list = list.filter((p) => `${p.name || ''} ${p.sku || ''} ${p.category_name || ''}`.toLowerCase().includes(q));
  }
  return list;
}

function stockInfo(p) {
  const stock = Number(p.stock) || 0;
  const unit = p.unit || 'pcs';
  const status = p.stock_status || (stock <= 0 ? 'out' : (stock <= Number(p.low_stock_level ?? 5) ? 'low' : 'ok'));
  const qty = `${formatQty(Math.max(0, stock))} ${unit}`;
  if (status === 'out' || stock <= 0) {
    return { key: 'out', text: L('Out of stock', 'স্টক নেই'), title: L('Out of stock', 'স্টক নেই') };
  }
  if (status === 'low') {
    return { key: 'low', text: `${L('Low', 'কম')} · ${qty}`, title: L(`Low stock: ${qty}`, `স্টক কম: ${qty}`) };
  }
  return { key: 'ok', text: qty, title: L(`In stock: ${qty}`, `স্টকে আছে: ${qty}`) };
}

function pickerCountText() {
  const total = cache.products.length;
  if (!total) return L('No products', 'কোনো পণ্য নেই');
  const shown = visibleProducts().length;
  if (shown === total) return L(`${formatQty(total)} products`, `${formatQty(total)}টি পণ্য`);
  return L(`${formatQty(shown)} of ${formatQty(total)} products`, `মোট ${formatQty(total)}টির মধ্যে ${formatQty(shown)}টি পণ্য`);
}

function newTabHtml() {
  return `<div class="pur-grid">${pickerHtml()}${slipHtml()}</div>`;
}

function chipsHtml() {
  const cats = productCategories();
  const total = cache.products.length;
  const allActive = ui.category === 'all';
  const all = `<button type="button" class="chip${allActive ? ' active' : ''}" data-cat="all" aria-pressed="${allActive}">${L('All', 'সব')}<span class="pur-chip-count">${formatQty(total)}</span></button>`;
  return all + cats.map((c) => {
    const active = ui.category === c.key;
    return `<button type="button" class="chip${active ? ' active' : ''}" data-cat="${esc(c.key)}" aria-pressed="${active}">${esc(c.label)}<span class="pur-chip-count">${formatQty(c.count)}</span></button>`;
  }).join('');
}

function pickerHtml() {
  return `
  <section class="card pur-picker" aria-labelledby="pur-picker-title">
    <div class="pur-picker-head">
      <div class="pur-picker-head-text">
        <h2 class="pur-section-title" id="pur-picker-title">${L('Pick stock items', 'স্টকের পণ্য বাছুন')}</h2>
        <p class="pur-section-sub">${L('Click a product to add it, or scan / type a SKU and press Enter.', 'পণ্যে ক্লিক করলে যোগ হবে, অথবা SKU লিখে বা স্ক্যান করে Enter চাপুন।')}</p>
      </div>
      <span class="pur-count-pill" data-picker-count>${esc(pickerCountText())}</span>
    </div>
    <div class="pur-picker-tools">
      <div class="pur-search has-kbd">
        <span class="pur-search-icon" aria-hidden="true">${icon('search', 18)}</span>
        <input type="search" class="pur-search-input" data-picker-search autocomplete="off" spellcheck="false" placeholder="${esc(L('Search product, SKU or barcode…', 'পণ্য, SKU বা বারকোড খুঁজুন…'))}" aria-label="${esc(L('Search products to add', 'যোগ করার জন্য পণ্য খুঁজুন'))}" value="${esc(ui.pickerQuery)}">
        <span class="pur-kbd" aria-hidden="true">${icon('barcode', 13)}<span>Enter</span></span>
      </div>
      <div class="pur-chips" role="group" aria-label="${esc(L('Filter by category', 'বিভাগ অনুযায়ী ফিল্টার'))}" data-chips>${chipsHtml()}</div>
    </div>
    <div class="pur-picker-body" data-picker-body>${pickerBodyHtml()}</div>
  </section>`;
}

function pickerBodyHtml() {
  if (!cache.products.length) {
    return `<div class="pur-empty">${emptyState({
      icon: 'box',
      title: L('No products to buy yet', 'এখনও কেনার মতো কোনো পণ্য নেই'),
      text: L('Add your products first — then record purchases here to fill up stock.', 'আগে আপনার পণ্য যোগ করুন — তারপর এখানে ক্রয় লিখে স্টক পূর্ণ করুন।'),
      action: `<button type="button" class="btn btn-blue" data-goto="products">${icon('plus', 17)} ${L('Add products', 'পণ্য যোগ করুন')}</button>`,
    })}</div>`;
  }
  const list = visibleProducts();
  if (!list.length) {
    return `<div class="pur-empty">${emptyState({
      icon: 'search',
      title: L('No products match', 'কোনো পণ্য মেলেনি'),
      text: L('Try a different name or SKU, or clear the category filter.', 'অন্য নাম বা SKU দিয়ে খুঁজুন, অথবা বিভাগের ফিল্টার মুছে দিন।'),
      action: `<button type="button" class="btn btn-outline" data-clear-picker>${icon('refresh', 16)} ${L('Clear search & filter', 'খোঁজা ও ফিল্টার মুছুন')}</button>`,
    })}</div>`;
  }
  return `<div class="pur-grid-prod">${list.map(productCardHtml).join('')}</div>`;
}

function productCardHtml(p) {
  const id = Number(p.id);
  const inSlip = draftQty(id);
  const stock = stockInfo(p);
  const cost = Number(p.purchase_price) || 0;
  const cat = p.category_name || L('Uncategorized', 'অশ্রেণিবদ্ধ');
  const unit = p.unit || 'pcs';
  const label = inSlip > 0
    ? L(`Add another ${p.name} to the purchase slip. ${formatQty(inSlip)} already in slip.`, `${p.name} আরেকটি ক্রয়ের স্লিপে যোগ করুন। ${formatQty(inSlip)}টি ইতিমধ্যে আছে।`)
    : L(`Add ${p.name} to the purchase slip. Last cost ${formatMoney(cost)}.`, `${p.name} ক্রয়ের স্লিপে যোগ করুন। শেষ দাম ${formatMoney(cost)}।`);
  return `
  <button type="button" class="pur-prod${inSlip > 0 ? ' in-slip' : ''}" data-prod-id="${esc(String(id))}" aria-label="${esc(label)}">
    <span class="pur-prod-top">
      <span class="pur-mono tint-${tintFor(cat)}" aria-hidden="true">${esc(initialsOf(p.name))}</span>
      <span class="pur-prod-mark${inSlip > 0 ? ' has-qty' : ''}" data-prod-mark aria-hidden="true">${inSlip > 0 ? `×${esc(formatQty(inSlip))}` : icon('plus', 15, 2.2)}</span>
    </span>
    <span class="pur-prod-name">${esc(p.name || '—')}</span>
    <span class="pur-prod-cat">${esc(cat)} · ${esc(unit)}</span>
    <span class="pur-prod-foot">
      <span class="pur-stock pur-stock-${stock.key}" title="${esc(stock.title)}">${esc(stock.text)}</span>
      <span class="pur-prod-cost"><span class="pur-prod-cost-label">${L('Last cost', 'শেষ দাম')}</span><span class="pur-prod-cost-val">${formatMoney(cost)}</span></span>
    </span>
  </button>`;
}

/* ------------------------------------------------------------------ */
/* New purchase — slip                                                 */
/* ------------------------------------------------------------------ */

function slipHtml() {
  const hasSup = cache.suppliers.length > 0;
  const options = cache.suppliers.map((s) => {
    const selected = String(s.id) === String(ui.draft.supplierId) ? ' selected' : '';
    const label = `${s.name || ''}${s.phone ? ` · ${s.phone}` : ''}`;
    return `<option value="${esc(String(s.id))}"${selected}>${esc(label)}</option>`;
  }).join('');
  return `
  <form class="pur-slip" data-slip novalidate autocomplete="off" aria-label="${esc(L('Purchase slip', 'ক্রয়ের স্লিপ'))}">
    <div class="pur-slip-head">
      <div class="pur-slip-title">
        <span class="pur-slip-icon" aria-hidden="true">${icon('truck', 21)}</span>
        <div>
          <h2 class="pur-slip-name">${L('Purchase slip', 'ক্রয়ের স্লিপ')}</h2>
          <p class="pur-slip-sub">${L('Invoice number is added when you save', 'সংরক্ষণ করলেই ইনভয়েস নম্বর তৈরি হবে')}</p>
        </div>
      </div>
      <span class="pur-slip-tag">${icon('fileText', 12)} ${L('Draft', 'খসড়া')}</span>
    </div>
    <div class="pur-slip-rule" aria-hidden="true"></div>
    <div class="pur-sup">
      <div class="pur-sup-head">
        <label class="pur-label" for="pur-supplier">${L('Supplier', 'সরবরাহকারী')} <span class="pur-req" aria-hidden="true">*</span></label>
        <button type="button" class="pur-mini-btn" data-action="new-supplier" title="${esc(L('Add a new supplier', 'নতুন সরবরাহকারী যোগ করুন'))}">${icon('plus', 13, 2.4)} ${L('New', 'নতুন')}</button>
      </div>
      <div class="pur-select-wrap">
        <span class="pur-select-ic" aria-hidden="true">${icon('supplier', 17)}</span>
        <select id="pur-supplier" class="pur-supplier-select" data-supplier-select aria-required="true">
          <option value="">${L('Select supplier', 'সরবরাহকারী নির্বাচন করুন')}</option>
          ${options}
        </select>
      </div>
      ${!hasSup ? `<p class="pur-sup-hint">${icon('info', 14)} <span>${L('No suppliers yet. Add one with the New button.', 'এখনও কোনো সরবরাহকারী নেই। “নতুন” বাটনে চাপ দিয়ে যোগ করুন।')}</span></p>` : ''}
    </div>
    <div class="pur-slip-dyn" data-slip-dynamic>${slipDynamicHtml()}</div>
  </form>`;
}

function slipDynamicHtml() {
  return `${linesHtml()}${summaryHtml()}${payHtml()}`;
}

function linesHtml() {
  if (!ui.draft.items.length) {
    return `<div class="pur-lines-empty">
      <span class="pur-lines-empty-ic" aria-hidden="true">${icon('packagePlus', 22)}</span>
      <strong>${L('No items on this slip yet', 'এই স্লিপে এখনও কোনো পণ্য নেই')}</strong>
      <span>${L('Pick products from the left and they will line up here.', 'বাম দিক থেকে পণ্য বাছুন, সেগুলো এখানে আসবে।')}</span>
    </div>`;
  }
  return `<div class="pur-lines" data-lines>${ui.draft.items.map(lineHtml).join('')}</div>`;
}

function lineHtml(item) {
  const p = findProduct(item.product_id);
  const stock = p ? Math.max(0, Number(p.stock) || 0) : Math.max(0, Number(item.stock) || 0);
  const unit = item.unit || p?.unit || 'pcs';
  const meta = `${L('Stock', 'স্টক')} ${formatQty(stock)} ${esc(unit)}${item.sku ? ` · SKU ${esc(item.sku)}` : ''}`;
  const qtyBad = !isPositiveNum(item.quantity);
  const costBad = !isNonNegNum(item.unit_cost);
  const pid = esc(String(item.product_id));
  const nm = item.name || '';
  return `
  <div class="pur-line" data-line-id="${pid}">
    <div class="pur-line-head">
      <div class="pur-line-info">
        <span class="pur-line-name">${esc(nm)}</span>
        <span class="pur-line-meta">${meta}</span>
      </div>
      <button type="button" class="pur-line-remove" data-remove-line="${pid}" aria-label="${esc(L(`Remove ${nm} from the slip`, `স্লিপ থেকে ${nm} বাদ দিন`))}" title="${esc(L('Remove', 'বাদ দিন'))}">${icon('close', 15)}</button>
    </div>
    <div class="pur-line-ctrl">
      <div class="pur-qty${qtyBad ? ' is-invalid' : ''}" role="group" aria-label="${esc(L(`Quantity for ${nm}`, `${nm} এর পরিমাণ`))}">
        <button type="button" class="pur-step" data-step="-1" aria-label="${esc(L('Decrease quantity', 'পরিমাণ কমান'))}">${icon('minus', 14, 2.2)}</button>
        <input class="pur-ctrl-input pur-qty-input" data-field="qty" type="number" inputmode="decimal" min="0" step="any" value="${esc(String(item.quantity))}" aria-label="${esc(L(`Quantity for ${nm}`, `${nm} এর পরিমাণ`))}">
        <button type="button" class="pur-step" data-step="1" aria-label="${esc(L('Increase quantity', 'পরিমাণ বাড়ান'))}">${icon('plus', 14, 2.2)}</button>
      </div>
      <label class="pur-cost${costBad ? ' is-invalid' : ''}">
        <span class="pur-cost-cur" aria-hidden="true">৳</span>
        <input class="pur-ctrl-input pur-cost-input" data-field="cost" type="number" inputmode="decimal" min="0" step="any" value="${esc(String(item.unit_cost))}" aria-label="${esc(L(`Unit cost for ${nm}`, `${nm} এর একক ক্রয়মূল্য`))}">
      </label>
      <span class="pur-line-total" data-line-total="${pid}">${formatMoney(lineTotalOf(item))}</span>
    </div>
  </div>`;
}

function summaryItemsText(t) {
  if (!t.count) return '—';
  return L(`${formatQty(t.count)} items · ${formatQty(t.qty)} qty`, `${formatQty(t.count)}টি পণ্য · ${formatQty(t.qty)} পরিমাণ`);
}

function summaryHtml() {
  const t = calcTotals();
  return `
  <div class="pur-summary" data-summary>
    <div class="pur-sum-row"><span>${L('Items', 'পণ্য')}</span><strong data-sum-items>${esc(summaryItemsText(t))}</strong></div>
    <div class="pur-sum-total"><span>${L('Total', 'মোট')}</span><strong data-sum-total>${formatMoney(t.total)}</strong></div>
  </div>`;
}

function methodIcon(m) {
  if (m === 'Cash') return 'banknote';
  if (m === 'Bank') return 'creditCard';
  return 'phone';
}

function methodBtnHtml(m) {
  const active = ui.draft.method === m;
  return `<button type="button" class="pur-method${active ? ' is-active' : ''}" data-method="${esc(m)}" aria-pressed="${active}">${icon(methodIcon(m), 15)}<span>${esc(m)}</span></button>`;
}

function payHtml() {
  const t = calcTotals();
  const pay = paidState(t.total);
  return `
  <div class="pur-pay-grid">
    <div class="pur-paid${pay.bad ? ' is-invalid' : ''}" data-paid-box>
      <div class="pur-paid-head">
        <label class="pur-label" for="pur-paid">${L('Paid', 'পরিশোধিত')}</label>
        <span class="pur-quick" role="group" aria-label="${esc(L('Quick paid amount', 'দ্রুত পরিশোধের পরিমাণ'))}">
          <button type="button" class="pur-quick-btn${pay.fullActive ? ' is-active' : ''}" data-quick-paid="full" aria-pressed="${pay.fullActive}" title="${esc(L('Pay the full total', 'সম্পূর্ণ টাকা পরিশোধ'))}">${L('Full', 'সম্পূর্ণ')}</button>
          <button type="button" class="pur-quick-btn${pay.noneActive ? ' is-active' : ''}" data-quick-paid="none" aria-pressed="${pay.noneActive}" title="${esc(L('No payment now — the whole bill becomes due', 'এখন কিছু না দিলে পুরো বিল বাকি থাকবে'))}">${L('None', 'কিছু না')}</button>
        </span>
      </div>
      <div class="pur-money">
        <span class="pur-money-cur" aria-hidden="true">৳</span>
        <input id="pur-paid" class="pur-money-input" data-paid type="number" inputmode="decimal" min="0" step="any" value="${esc(pay.raw)}" placeholder="0" aria-label="${esc(L('Paid amount', 'পরিশোধিত টাকা'))}">
      </div>
    </div>
    <div class="pur-due${pay.due > 0.005 ? ' has-due' : ''}${pay.over ? ' is-over' : ''}" data-due-box>
      <span class="pur-due-label">${L('Due', 'বাকি')}</span>
      <strong class="pur-due-val" data-due-val title="${esc(formatMoney(pay.due))}">${formatMoney(pay.due)}</strong>
      <span class="pur-due-note" data-due-note>${esc(pay.note)}</span>
    </div>
  </div>
  <div class="pur-methods">
    <span class="pur-label" id="pur-method-label">${L('Payment method', 'পেমেন্ট পদ্ধতি')}</span>
    <div class="pur-method-row" role="group" aria-labelledby="pur-method-label">
      ${METHODS.map(methodBtnHtml).join('')}
    </div>
  </div>
  <div class="pur-note">
    <label class="pur-label" for="pur-note-input">${L('Note', 'নোট')} <span class="pur-optional">${L('optional', 'ঐচ্ছিক')}</span></label>
    <input id="pur-note-input" class="pur-note-input" data-note type="text" maxlength="200" autocomplete="off" placeholder="${esc(L('Supplier bill no., transport, remarks…', 'সরবরাহকারীর বিল নম্বর, ভাড়া, মন্তব্য…'))}" value="${esc(ui.draft.note)}">
  </div>
  <div class="pur-form-error" data-slip-error role="alert" hidden>
    <span class="pur-form-error-ic" aria-hidden="true">${icon('alert', 16)}</span>
    <span data-slip-error-text></span>
  </div>
  <button type="submit" class="btn btn-blue pur-submit" data-submit-purchase${ui.draft.items.length ? '' : ' disabled'}>
    ${icon('truck', 19)} <span data-submit-label>${L('Complete Purchase', 'ক্রয় সম্পন্ন করুন')}</span>
  </button>
  <p class="pur-rule-hint">${icon('info', 15)} <span>${L('Stock updates automatically when the purchase is saved.', 'ক্রয় সংরক্ষণ করলেই স্টক স্বয়ংক্রিয়ভাবে আপডেট হবে।')}</span></p>`;
}

/* ------------------------------------------------------------------ */
/* Purchase history                                                    */
/* ------------------------------------------------------------------ */

function historyTabHtml() {
  return `
  <div class="pur-hist">
    <div class="pur-hist-tools">
      <div class="pur-search pur-search-hist">
        <span class="pur-search-icon" aria-hidden="true">${icon('search', 18)}</span>
        <input type="search" class="pur-search-input" data-hist-search autocomplete="off" spellcheck="false" placeholder="${esc(L('Search invoice or supplier…', 'ইনভয়েস বা সরবরাহকারী খুঁজুন…'))}" aria-label="${esc(L('Search purchases', 'ক্রয় খুঁজুন'))}" value="${esc(ui.hist.search)}">
      </div>
      <div class="pur-range" role="group" aria-label="${esc(L('Date range', 'তারিখের পরিসীমা'))}">
        ${RANGES.map((r) => `<button type="button" class="chip pur-range-chip${ui.hist.range === r ? ' active' : ''}" data-range="${r}" aria-pressed="${ui.hist.range === r}">${esc(rangeLabel(r))}</button>`).join('')}
      </div>
      <span class="pur-tool-spacer" aria-hidden="true"></span>
      <div class="pur-status-wrap">
        <span class="pur-status-ic" aria-hidden="true">${icon('filter', 15)}</span>
        <select class="pur-status-select" data-hist-status aria-label="${esc(L('Filter by status', 'স্ট্যাটাস অনুযায়ী ফিল্টার'))}">
          ${STATUSES.map((s) => `<option value="${s}"${ui.hist.status === s ? ' selected' : ''}>${esc(statusOptionLabel(s))}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="pur-hist-region" data-hist-region aria-live="polite">${historyRegionHtml()}</div>
  </div>`;
}

function historyRegionHtml() {
  const list = cache.purchases || normalizeList(null);
  return `${kpisHtml(list.totals)}${tableCardHtml(list.items)}`;
}

function kpisHtml(t) {
  const count = Number(t?.count) || 0;
  const total = Number(t?.total) || 0;
  const paid = Number(t?.paid) || 0;
  const due = Number(t?.due) || 0;
  const paidPct = total > 0.005 ? Math.max(0, Math.min(100, Math.round((paid / total) * 100))) : 0;
  const rangeName = rangeLabel(ui.hist.range);
  const dueActive = due > 0.005;
  return `
  <div class="pur-kpis">
    <article class="pur-kpi pur-kpi-dark">
      <div class="pur-kpi-top"><span class="pur-kpi-label">${L('Total purchases', 'মোট ক্রয়')}</span><span class="pur-kpi-ic" aria-hidden="true">${icon('truck', 18)}</span></div>
      <strong class="pur-kpi-val" title="${esc(formatMoney(total))}">${formatMoney(total)}</strong>
      <span class="pur-kpi-meta">${L('Value of bills in this view', 'এই তালিকার বিলের মোট মূল্য')}</span>
    </article>
    <article class="pur-kpi pur-kpi-paid">
      <div class="pur-kpi-top"><span class="pur-kpi-label">${L('Paid', 'পরিশোধিত')}</span><span class="pur-kpi-ic pur-ic-green" aria-hidden="true">${icon('checkCircle', 18)}</span></div>
      <strong class="pur-kpi-val" title="${esc(formatMoney(paid))}">${formatMoney(paid)}</strong>
      <div class="pur-kpi-bar" aria-hidden="true"><span style="width:${paidPct}%"></span></div>
      <span class="pur-kpi-meta">${esc(L(`${formatQty(paidPct)}% of bills paid`, `বিলের ${formatQty(paidPct)}% পরিশোধিত`))}</span>
    </article>
    <article class="pur-kpi pur-kpi-due${dueActive ? ' has-due' : ''}">
      <div class="pur-kpi-top"><span class="pur-kpi-label">${L('Due to suppliers', 'সরবরাহকারীর পাওনা')}</span><span class="pur-kpi-ic${dueActive ? ' pur-ic-amber' : ' pur-ic-green'}" aria-hidden="true">${icon(dueActive ? 'alert' : 'checkCircle', 18)}</span></div>
      <strong class="pur-kpi-val" title="${esc(formatMoney(due))}">${formatMoney(due)}</strong>
      <span class="pur-kpi-meta">${dueActive ? L('Unpaid balance on these bills', 'এই বিলগুলোর বাকি') : L('All bills in this view are settled', 'এই তালিকার সব বিল পরিশোধিত')}</span>
    </article>
    <article class="pur-kpi pur-kpi-count">
      <div class="pur-kpi-top"><span class="pur-kpi-label">${L('Bills', 'বিল')}</span><span class="pur-kpi-ic pur-ic-sky" aria-hidden="true">${icon('receipt', 18)}</span></div>
      <strong class="pur-kpi-val" title="${esc(formatQty(count))}">${esc(formatQty(count))}</strong>
      <span class="pur-kpi-meta">${esc(L(`Purchases · ${rangeName}`, `ক্রয় · ${rangeName}`))}</span>
    </article>
  </div>`;
}

function tableCardHtml(items) {
  const list = Array.isArray(items) ? items : [];
  const isFiltered = ui.hist.range !== 'all' || ui.hist.status !== 'all' || ui.hist.search.trim() !== '';
  const shownText = L(`${formatQty(list.length)} shown`, `${formatQty(list.length)}টি দেখানো হচ্ছে`);
  let body;
  if (!list.length) {
    body = `<div class="pur-table-empty">${emptyState({
      icon: isFiltered ? 'search' : 'receipt',
      title: isFiltered ? L('No purchases match these filters', 'এই ফিল্টারে কোনো ক্রয় মেলেনি') : L('No purchases yet', 'এখনও কোনো ক্রয় নেই'),
      text: isFiltered
        ? L('Try a wider date range, a different status, or clear the search.', 'বড় তারিখের পরিসীমা বা অন্য স্ট্যাটাস বেছে নিন, অথবা সার্চ মুছে দিন।')
        : L('Record your first purchase to add stock and start tracking supplier bills.', 'প্রথম ক্রয় লিখে স্টক বাড়ান এবং সরবরাহকারীর বিলের হিসাব শুরু করুন।'),
      action: isFiltered
        ? `<button type="button" class="btn btn-outline" data-action="clear-hist-filters">${icon('refresh', 16)} ${L('Clear filters', 'ফিল্টার মুছুন')}</button>`
        : `<button type="button" class="btn btn-blue" data-action="new-purchase">${icon('plus', 17)} ${L('New Purchase', 'নতুন ক্রয়')}</button>`,
    })}</div>`;
  } else {
    body = `<div class="table-wrap pur-table-wrap">
      <table class="table pur-table">
        <thead>
          <tr>
            <th scope="col">${L('Invoice', 'ইনভয়েস')}</th>
            <th scope="col">${L('Date & time', 'তারিখ ও সময়')}</th>
            <th scope="col">${L('Supplier', 'সরবরাহকারী')}</th>
            <th scope="col" class="num">${L('Total', 'মোট')}</th>
            <th scope="col" class="num">${L('Paid', 'পরিশোধিত')}</th>
            <th scope="col" class="num">${L('Due', 'বাকি')}</th>
            <th scope="col">${L('Status', 'স্ট্যাটাস')}</th>
            <th scope="col" class="num"><span class="pur-sr-only">${L('Actions', 'অ্যাকশন')}</span></th>
          </tr>
        </thead>
        <tbody>${list.map(tableRowHtml).join('')}</tbody>
      </table>
    </div>`;
  }
  return `
  <div class="card card-flush pur-table-card">
    <div class="pur-table-head">
      <div>
        <h3 class="card-title">${L('Purchase bills', 'ক্রয়ের বিল')}</h3>
        <p class="card-sub">${L('Newest first. Open a bill for its items, or void one to reverse its stock.', 'সর্বশেষ বিল আগে। পণ্য দেখতে বিল খুলুন, স্টক ফেরাতে বিল বাতিল করুন।')}</p>
      </div>
      <span class="pur-table-count">${esc(shownText)}</span>
    </div>
    ${body}
  </div>`;
}

function tableRowHtml(it) {
  const st = purchaseStatus(it);
  const isVoid = st.key === 'void';
  const inv = it.invoice_no || '—';
  const dt = formatDateTime(it.purchased_at || it.created_at || '');
  const parts = String(dt).split(' · ');
  const dateMain = parts[0] || dt;
  const timeSub = parts.slice(1).join(' · ');
  const due = Number(it.due_amount) || 0;
  const dueCls = !isVoid && due > 0.005 ? ' pur-due-text' : '';
  const itemsCount = Number(it.items_count) || 0;
  const totalQty = Number(it.total_qty) || 0;
  const meta = L(`${formatQty(itemsCount)} items · ${formatQty(totalQty)} qty`, `${formatQty(itemsCount)}টি পণ্য · ${formatQty(totalQty)} পরিমাণ`);
  return `
  <tr class="pur-row${isVoid ? ' is-void' : ''}" data-row-id="${esc(String(it.id))}">
    <td>
      <div class="cell-main pur-invoice">${esc(inv)}</div>
      <div class="cell-sub">${esc(meta)}</div>
    </td>
    <td>
      <div class="cell-main pur-date">${esc(dateMain)}</div>
      <div class="cell-sub">${esc(timeSub)}</div>
    </td>
    <td>
      <div class="cell-main pur-supplier-name">${esc(it.supplier_name || '—')}</div>
      ${it.supplier_phone ? `<div class="cell-sub">${esc(it.supplier_phone)}</div>` : ''}
    </td>
    <td class="num pur-money">${formatMoney(it.total)}</td>
    <td class="num pur-money">${formatMoney(it.paid)}</td>
    <td class="num pur-money${dueCls}">${isVoid ? '—' : formatMoney(due)}</td>
    <td>${badge(st.label, st.tone)}</td>
    <td class="num">
      <div class="row-actions pur-row-actions">
        <button type="button" class="icon-btn pur-row-btn" data-action="view" data-id="${esc(String(it.id))}" title="${esc(L('View details', 'বিস্তারিত দেখুন'))}" aria-label="${esc(L(`View purchase ${inv}`, `ক্রয় ${inv} দেখুন`))}">${icon('eye', 18)}</button>
        ${!isVoid ? `<button type="button" class="icon-btn pur-row-btn pur-row-btn-danger" data-action="void" data-id="${esc(String(it.id))}" title="${esc(L('Void purchase', 'ক্রয় বাতিল করুন'))}" aria-label="${esc(L(`Void purchase ${inv}`, `ক্রয় ${inv} বাতিল করুন`))}">${icon('undo', 18)}</button>` : ''}
      </div>
    </td>
  </tr>`;
}

async function refreshHistoryUi({ busy = true } = {}) {
  const seq = ++histSeq;
  const region = rootEl?.querySelector('[data-hist-region]');
  if (busy && region) {
    region.classList.add('is-loading');
    region.setAttribute('aria-busy', 'true');
  }
  let failed = false;
  try {
    const res = await api('purchases.list', historyPayload());
    if (seq !== histSeq) return;
    cache.purchases = normalizeList(res);
  } catch (err) {
    if (seq !== histSeq) return;
    failed = true;
    notifyError(err, L('Could not load purchases.', 'ক্রয়ের তালিকা লোড করা যায়নি।'));
  }
  if (seq !== histSeq) return;
  if (ui.tab === 'history' && rootEl) {
    const r = rootEl.querySelector('[data-hist-region]');
    if (r) {
      r.innerHTML = historyRegionHtml();
      r.classList.remove('is-loading');
      r.removeAttribute('aria-busy');
    } else if (!failed) {
      paint();
    }
  }
}

function scheduleHistSearch() {
  clearTimeout(searchTimer);
  histSeq += 1; // discard any in-flight response for older keystrokes
  const region = rootEl?.querySelector('[data-hist-region]');
  if (region) region.classList.add('is-loading');
  searchTimer = setTimeout(() => {
    searchTimer = null;
    refreshHistoryUi({ busy: false });
  }, 260);
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

function bindEvents(signal) {
  rootEl.addEventListener('click', onClick, { signal });
  rootEl.addEventListener('input', onInput, { signal });
  rootEl.addEventListener('change', onChange, { signal });
  rootEl.addEventListener('keydown', onKeydown, { signal });
  rootEl.addEventListener('submit', onSubmit, { signal });
}

function onClick(e) {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;

  const tabBtn = t.closest('[data-tab]');
  if (tabBtn) {
    switchTab(tabBtn.dataset.tab);
    return;
  }

  const catBtn = t.closest('[data-cat]');
  if (catBtn) {
    setCategory(catBtn.dataset.cat);
    return;
  }

  const prodBtn = t.closest('[data-prod-id]');
  if (prodBtn) {
    addProduct(prodBtn.dataset.prodId);
    return;
  }

  const clearPicker = t.closest('[data-clear-picker]');
  if (clearPicker) {
    ui.pickerQuery = '';
    ui.category = 'all';
    const input = rootEl.querySelector('[data-picker-search]');
    if (input) {
      input.value = '';
      input.focus();
    }
    updateChipsUi();
    renderPickerBody();
    return;
  }

  const stepBtn = t.closest('[data-step]');
  if (stepBtn) {
    stepLine(stepBtn);
    return;
  }

  const removeBtn = t.closest('[data-remove-line]');
  if (removeBtn) {
    removeLine(removeBtn.dataset.removeLine);
    return;
  }

  const methodBtn = t.closest('[data-method]');
  if (methodBtn) {
    ui.draft.method = methodBtn.dataset.method;
    clearSlipError();
    updateMethodUi();
    return;
  }

  const quickBtn = t.closest('[data-quick-paid]');
  if (quickBtn) {
    applyQuickPaid(quickBtn.dataset.quickPaid);
    return;
  }

  const rangeBtn = t.closest('[data-range]');
  if (rangeBtn) {
    if (ui.hist.range === rangeBtn.dataset.range) return;
    ui.hist.range = rangeBtn.dataset.range;
    updateRangeUi();
    refreshHistoryUi();
    return;
  }

  const actionBtn = t.closest('[data-action]');
  if (actionBtn) {
    handleAction(actionBtn.dataset.action, actionBtn);
  }
}

function onInput(e) {
  const t = e.target;
  if (!t || typeof t.matches !== 'function') return;

  if (t.matches('[data-picker-search]')) {
    ui.pickerQuery = t.value;
    renderPickerBody();
    return;
  }
  if (t.matches('[data-hist-search]')) {
    ui.hist.search = t.value;
    scheduleHistSearch();
    return;
  }
  const field = t.dataset ? t.dataset.field : null;
  if (field === 'qty' || field === 'cost') {
    const lineEl = t.closest('[data-line-id]');
    const id = Number(lineEl?.dataset.lineId);
    const item = ui.draft.items.find((it) => Number(it.product_id) === id);
    if (!item) return;
    if (field === 'qty') item.quantity = t.value;
    else item.unit_cost = t.value;
    t.closest('.pur-qty, .pur-cost')?.classList.remove('is-invalid');
    refreshSummary();
    clearSlipError();
    return;
  }
  if (t.matches('[data-paid]')) {
    ui.draft.paid = t.value;
    ui.draft.paidTouched = true;
    clearSlipError();
    refreshSummary();
    return;
  }
  if (t.matches('[data-note]')) {
    ui.draft.note = t.value;
  }
}

function onChange(e) {
  const t = e.target;
  if (!t || typeof t.matches !== 'function') return;
  if (t.matches('[data-supplier-select]')) {
    ui.draft.supplierId = t.value;
    t.classList.remove('is-invalid');
    clearSlipError();
    return;
  }
  if (t.matches('[data-hist-status]')) {
    ui.hist.status = t.value;
    refreshHistoryUi();
  }
}

function onKeydown(e) {
  const t = e.target;
  if (!t || typeof t.matches !== 'function') return;
  if (t.matches('[data-picker-search]')) {
    if (e.key === 'Enter') {
      e.preventDefault();
      handlePickerEnter();
    } else if (e.key === 'Escape' && t.value) {
      e.preventDefault();
      t.value = '';
      ui.pickerQuery = '';
      renderPickerBody();
    }
    return;
  }
  if (t.matches('[data-hist-search]') && e.key === 'Escape' && t.value) {
    e.preventDefault();
    t.value = '';
    ui.hist.search = '';
    scheduleHistSearch();
  }
}

function onSubmit(e) {
  const form = e.target && e.target.closest ? e.target.closest('[data-slip]') : null;
  if (!form) return;
  e.preventDefault();
  submitPurchase();
}

async function switchTab(tab) {
  if (tab !== 'new' && tab !== 'history') return;
  if (ui.tab === tab) {
    if (tab === 'new') focusPicker();
    return;
  }
  ui.tab = tab;
  clearTimeout(searchTimer);
  searchTimer = null;
  if (ctxRef && typeof ctxRef.navigate === 'function') {
    await ctxRef.navigate('purchases', { tab });
  } else if (rootEl) {
    paint();
    if (tab === 'new') focusPicker();
    else refreshHistoryUi({ busy: false });
  }
}

function handleAction(action, btn) {
  switch (action) {
    case 'new-supplier':
      openSupplierModal();
      break;
    case 'export-csv':
      exportCsv(btn);
      break;
    case 'view':
      openDetailById(btn.dataset.id, renderSeq);
      break;
    case 'void':
      voidPurchase(btn.dataset.id);
      break;
    case 'clear-hist-filters':
      ui.hist = { range: 'all', search: '', status: 'all' };
      paint();
      refreshHistoryUi({ busy: true });
      break;
    case 'new-purchase':
      resetDraft();
      switchTab('new');
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Picker interactions                                                 */
/* ------------------------------------------------------------------ */

function updateChipsUi() {
  rootEl?.querySelectorAll('[data-chips] [data-cat]').forEach((chip) => {
    const active = chip.dataset.cat === ui.category;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-pressed', String(active));
  });
}

function updatePickerMeta() {
  const pill = rootEl?.querySelector('[data-picker-count]');
  if (pill) pill.textContent = pickerCountText();
}

function renderPickerBody() {
  const body = rootEl?.querySelector('[data-picker-body]');
  updatePickerMeta();
  if (!body) return;
  body.innerHTML = pickerBodyHtml();
}

function updatePickerStates() {
  const body = rootEl?.querySelector('[data-picker-body]');
  if (!body) return;
  body.querySelectorAll('[data-prod-id]').forEach((card) => {
    const id = Number(card.dataset.prodId);
    const qty = draftQty(id);
    card.classList.toggle('in-slip', qty > 0);
    const mark = card.querySelector('[data-prod-mark]');
    if (mark) {
      if (qty > 0) {
        mark.classList.add('has-qty');
        mark.textContent = `×${formatQty(qty)}`;
      } else {
        mark.classList.remove('has-qty');
        mark.innerHTML = icon('plus', 15, 2.2);
      }
    }
  });
}

function setCategory(key) {
  const next = key && key !== '' ? key : 'all';
  if (ui.category === next) return;
  ui.category = next;
  updateChipsUi();
  renderPickerBody();
}

function addProduct(rawId) {
  const id = Number(rawId);
  const p = cache.products.find((x) => Number(x.id) === id);
  if (!p) return false;
  const existing = ui.draft.items.find((it) => Number(it.product_id) === id);
  if (existing) {
    const q = Number(existing.quantity);
    existing.quantity = String(Number.isFinite(q) && q > 0 ? round3(q + 1) : 1);
  } else {
    const cost = Number(p.purchase_price);
    ui.draft.items.push({
      product_id: id,
      name: p.name || '',
      unit: p.unit || 'pcs',
      sku: p.sku || '',
      stock: Number(p.stock) || 0,
      quantity: '1',
      unit_cost: String(Number.isFinite(cost) && cost >= 0 ? round2(cost) : 0),
    });
  }
  clearSlipError();
  paintSlipDynamic();
  updatePickerStates();
  return true;
}

function handlePickerEnter() {
  const raw = ui.pickerQuery.trim();
  if (!raw) return;
  const lower = raw.toLowerCase();
  let target = cache.products.find((p) => String(p.sku ?? '').trim().toLowerCase() === lower) || null;
  if (!target) {
    const exact = cache.products.filter((p) => String(p.name ?? '').trim().toLowerCase() === lower);
    if (exact.length === 1) target = exact[0];
  }
  if (!target) {
    const visible = visibleProducts();
    if (visible.length === 1) target = visible[0];
  }
  if (!target) {
    toast(L(`No product matches “${raw}”.`, `“${raw}” নামে কোনো পণ্য পাওয়া যায়নি।`), 'info');
    return;
  }
  addProduct(target.id);
  ui.pickerQuery = '';
  if (ui.category !== 'all' && categoryKey(target) !== ui.category) {
    ui.category = 'all';
    updateChipsUi();
  }
  const input = rootEl?.querySelector('[data-picker-search]');
  if (input) {
    input.value = '';
    input.focus();
  }
  renderPickerBody();
}

/* ------------------------------------------------------------------ */
/* Slip interactions & submit                                          */
/* ------------------------------------------------------------------ */

function paintSlipDynamic() {
  const dyn = rootEl?.querySelector('[data-slip-dynamic]');
  if (!dyn) {
    paint();
    return;
  }
  dyn.innerHTML = slipDynamicHtml();
}

function refreshSummary() {
  const slip = rootEl?.querySelector('[data-slip]');
  if (!slip) return;
  const t = calcTotals();

  const itemsEl = slip.querySelector('[data-sum-items]');
  if (itemsEl) itemsEl.textContent = summaryItemsText(t);
  const totalEl = slip.querySelector('[data-sum-total]');
  if (totalEl) totalEl.textContent = formatMoney(t.total);

  for (const it of ui.draft.items) {
    const el = slip.querySelector(`[data-line-total="${String(it.product_id)}"]`);
    if (el) el.textContent = formatMoney(lineTotalOf(it));
  }

  const pay = paidState(t.total);
  const paidInput = slip.querySelector('[data-paid]');
  if (paidInput) {
    if (!ui.draft.paidTouched) paidInput.value = pay.raw;
    else if (document.activeElement !== paidInput) paidInput.value = String(ui.draft.paid ?? '');
  }
  const paidBox = slip.querySelector('[data-paid-box]');
  if (paidBox) paidBox.classList.toggle('is-invalid', pay.bad && ui.draft.paidTouched);

  const dueBox = slip.querySelector('[data-due-box]');
  if (dueBox) {
    dueBox.classList.toggle('has-due', pay.due > 0.005);
    dueBox.classList.toggle('is-over', pay.over);
  }
  const dueVal = slip.querySelector('[data-due-val]');
  if (dueVal) {
    dueVal.textContent = formatMoney(pay.due);
    dueVal.title = formatMoney(pay.due);
  }
  const dueNote = slip.querySelector('[data-due-note]');
  if (dueNote) dueNote.textContent = pay.note;

  slip.querySelectorAll('[data-quick-paid]').forEach((btn) => {
    const active = btn.dataset.quickPaid === 'full' ? pay.fullActive : pay.noneActive;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  const submit = slip.querySelector('[data-submit-purchase]');
  if (submit && !submitting) submit.disabled = t.count === 0;
}

function updateMethodUi() {
  rootEl?.querySelectorAll('[data-method]').forEach((btn) => {
    const active = btn.dataset.method === ui.draft.method;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function updateRangeUi() {
  rootEl?.querySelectorAll('[data-range]').forEach((chip) => {
    const active = chip.dataset.range === ui.hist.range;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-pressed', String(active));
  });
}

function applyQuickPaid(kind) {
  if (kind === 'full') {
    ui.draft.paid = '';
    ui.draft.paidTouched = false;
  } else {
    ui.draft.paid = '0';
    ui.draft.paidTouched = true;
  }
  clearSlipError();
  refreshSummary();
}

function stepLine(btn) {
  const lineEl = btn.closest('[data-line-id]');
  const id = Number(lineEl?.dataset.lineId);
  const item = ui.draft.items.find((it) => Number(it.product_id) === id);
  if (!item) return;
  const cur = Number(item.quantity);
  const delta = Number(btn.dataset.step) || 0;
  let next;
  if (delta > 0) {
    next = Number.isFinite(cur) && cur > 0 ? round3(cur + 1) : 1;
  } else {
    if (!Number.isFinite(cur) || cur <= 1) return;
    next = Math.max(1, round3(cur - 1));
  }
  item.quantity = String(next);
  const input = lineEl.querySelector('[data-field="qty"]');
  if (input) input.value = String(next);
  lineEl.querySelector('.pur-qty')?.classList.remove('is-invalid');
  clearSlipError();
  refreshSummary();
}

function removeLine(rawId) {
  const id = Number(rawId);
  ui.draft.items = ui.draft.items.filter((it) => Number(it.product_id) !== id);
  clearSlipError();
  paintSlipDynamic();
  updatePickerStates();
  focusPicker();
}

function clearSlipError() {
  const slip = rootEl?.querySelector('[data-slip]');
  if (!slip) return;
  const box = slip.querySelector('[data-slip-error]');
  if (box) {
    box.hidden = true;
    const txt = box.querySelector('[data-slip-error-text]');
    if (txt) txt.textContent = '';
  }
  slip.querySelectorAll('.pur-qty.is-invalid, .pur-cost.is-invalid, .pur-supplier-select.is-invalid').forEach((el) => {
    el.classList.remove('is-invalid');
  });
}

function showSlipError(message, target) {
  const slip = rootEl?.querySelector('[data-slip]');
  if (slip) {
    const box = slip.querySelector('[data-slip-error]');
    const txt = slip.querySelector('[data-slip-error-text]');
    if (txt) txt.textContent = message;
    if (box) box.hidden = false;
  }
  if (target && typeof target.focus === 'function') {
    target.focus({ preventScroll: true });
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'center' });
  }
  toast(message, 'error');
}

function validateDraft() {
  const slip = rootEl?.querySelector('[data-slip]');
  const supplierId = String(ui.draft.supplierId || '');
  const supplier = cache.suppliers.find((s) => String(s.id) === supplierId);
  if (!supplier) {
    const sel = slip?.querySelector('[data-supplier-select]');
    sel?.classList.add('is-invalid');
    return {
      message: L('Select a supplier for this purchase.', 'এই ক্রয়ের জন্য একজন সরবরাহকারী নির্বাচন করুন।'),
      target: sel || null,
    };
  }
  if (!ui.draft.items.length) {
    return {
      message: L('Add at least one product to the purchase slip.', 'ক্রয়ের স্লিপে অন্তত একটি পণ্য যোগ করুন।'),
      target: rootEl?.querySelector('[data-picker-search]') || null,
    };
  }
  for (const it of ui.draft.items) {
    const lineEl = slip?.querySelector(`[data-line-id="${String(it.product_id)}"]`);
    if (!isPositiveNum(it.quantity)) {
      lineEl?.querySelector('.pur-qty')?.classList.add('is-invalid');
      return {
        message: L(`Enter a quantity greater than 0 for “${it.name}”.`, `“${it.name}” এর জন্য ০-এর বেশি পরিমাণ লিখুন।`),
        target: lineEl?.querySelector('[data-field="qty"]') || null,
      };
    }
    if (!isNonNegNum(it.unit_cost)) {
      lineEl?.querySelector('.pur-cost')?.classList.add('is-invalid');
      return {
        message: L(`Enter a valid unit cost (0 or more) for “${it.name}”.`, `“${it.name}” এর জন্য সঠিক একক দাম (০ বা বেশি) লিখুন।`),
        target: lineEl?.querySelector('[data-field="cost"]') || null,
      };
    }
  }
  const t = calcTotals();
  const pay = paidState(t.total);
  if (!Number.isFinite(pay.parsed) || pay.parsed < 0) {
    slip?.querySelector('[data-paid-box]')?.classList.add('is-invalid');
    return {
      message: pay.raw.trim() === ''
        ? L('Enter the paid amount — use 0 if nothing is paid yet.', 'পরিশোধিত টাকা লিখুন — এখন কিছু না দিলে ০ লিখুন।')
        : L('Paid amount must be 0 or more.', 'পরিশোধিত টাকা ০ বা তার বেশি হতে হবে।'),
      target: slip?.querySelector('[data-paid]') || null,
    };
  }
  if (pay.parsed > t.total + 0.005) {
    slip?.querySelector('[data-paid-box]')?.classList.add('is-invalid');
    return {
      message: L(`Paid cannot be more than the total (${formatMoney(t.total)}).`, `পরিশোধিত টাকা মোটের (${formatMoney(t.total)}) চেয়ে বেশি হতে পারবে না।`),
      target: slip?.querySelector('[data-paid]') || null,
    };
  }
  return null;
}

function setSubmitBusy(busy) {
  const btn = rootEl?.querySelector('[data-submit-purchase]');
  if (!btn) return;
  btn.disabled = busy || calcTotals().count === 0;
  btn.classList.toggle('is-busy', busy);
  btn.setAttribute('aria-busy', String(busy));
  if (busy) {
    btn.innerHTML = `<span class="pur-btn-spin" aria-hidden="true"></span><span>${L('Saving purchase…', 'ক্রয় সংরক্ষণ হচ্ছে…')}</span>`;
  } else {
    btn.innerHTML = `${icon('truck', 19)} <span data-submit-label>${L('Complete Purchase', 'ক্রয় সম্পন্ন করুন')}</span>`;
  }
}

async function submitPurchase() {
  if (submitting) return;
  clearSlipError();
  const err = validateDraft();
  if (err) {
    showSlipError(err.message, err.target);
    return;
  }
  const t = calcTotals();
  const pay = paidState(t.total);
  const payload = {
    supplier_id: Number(ui.draft.supplierId),
    items: ui.draft.items.map((it) => ({
      product_id: Number(it.product_id),
      quantity: Number(it.quantity),
      unit_cost: Number(it.unit_cost),
    })),
    paid: round2(pay.parsed),
    payment_method: ui.draft.method,
    note: String(ui.draft.note || '').trim(),
  };
  const startSeq = renderSeq;
  submitting = true;
  setSubmitBusy(true);

  let created;
  try {
    created = await api('purchases.create', payload);
  } catch (error) {
    submitting = false;
    const msg = error?.message || L('Could not save the purchase. Please try again.', 'ক্রয় সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    if (startSeq === renderSeq) {
      setSubmitBusy(false);
      showSlipError(msg, null);
    } else {
      toast(msg, 'error');
    }
    return;
  }

  submitting = false;
  const newId = created?.purchase?.id ?? created?.id ?? created?.purchase_id ?? null;
  ui.draft = createDraft();
  toast(L('Purchase recorded — stock updated', 'ক্রয় সংরক্ষিত হয়েছে — স্টক আপডেট হয়েছে'), 'success');

  await Promise.allSettled([reloadProducts(), reloadSuppliers(), reloadPurchasesQuiet()]);

  if (startSeq === renderSeq && rootEl) {
    if (ui.tab === 'new') {
      paint();
    } else if (ui.tab === 'history') {
      const r = rootEl.querySelector('[data-hist-region]');
      if (r) r.innerHTML = historyRegionHtml();
      else paint();
    }
  }

  let detail = created;
  if (newId != null) {
    try {
      const full = await api('purchases.get', { id: newId });
      if (full && (full.purchase || full.invoice_no || full.id != null)) detail = full;
    } catch {
      /* fall back to the create response */
    }
  }
  if (startSeq === renderSeq) openDetailModal(detail, { justCreated: true });
}

/* ------------------------------------------------------------------ */
/* Quick-add supplier modal                                            */
/* ------------------------------------------------------------------ */

function openSupplierModal() {
  const modal = openModal({
    title: L('Add supplier', 'নতুন সরবরাহকারী'),
    subtitle: L('Save a supplier once and reuse it on every purchase bill.', 'একবার যোগ করলেই সব ক্রয়ের বিলে ব্যবহার করতে পারবেন।'),
    size: 'md',
    className: 'pur-modal',
    body: `
      <form id="pur-sup-form" class="pur-modal-form" novalidate autocomplete="off">
        <div class="field">
          <label class="label" for="pur-sup-name">${L('Supplier name', 'সরবরাহকারীর নাম')} <span class="pur-req" aria-hidden="true">*</span></label>
          <input class="input" id="pur-sup-name" name="name" type="text" maxlength="120" placeholder="${esc(L('e.g. Rahim Traders', 'যেমন: রহিম ট্রেডার্স'))}" required>
        </div>
        <div class="form-grid">
          <div class="field">
            <label class="label" for="pur-sup-phone">${L('Phone', 'ফোন')} <span class="pur-optional">${L('optional', 'ঐচ্ছিক')}</span></label>
            <input class="input" id="pur-sup-phone" name="phone" type="tel" maxlength="40" placeholder="01XXXXXXXXX">
          </div>
          <div class="field">
            <label class="label" for="pur-sup-address">${L('Address', 'ঠিকানা')} <span class="pur-optional">${L('optional', 'ঐচ্ছিক')}</span></label>
            <input class="input" id="pur-sup-address" name="address" type="text" maxlength="240" placeholder="${esc(L('Market, road, city', 'মার্কেট, রোড, শহর'))}">
          </div>
        </div>
        <div class="form-error pur-modal-error" data-sup-error role="alert" hidden></div>
      </form>`,
    footer: `
      <button type="button" class="btn btn-outline" data-sup-cancel>${L('Cancel', 'বাতিল')}</button>
      <button type="submit" form="pur-sup-form" class="btn btn-blue" data-sup-save>${icon('save', 16)} <span>${L('Save supplier', 'সরবরাহকারী সংরক্ষণ করুন')}</span></button>`,
  });
  const el = modal?.el;
  if (!el) return;
  const form = el.querySelector('#pur-sup-form');
  const nameInput = el.querySelector('#pur-sup-name');
  const saveBtn = el.querySelector('[data-sup-save]');
  const errBox = el.querySelector('[data-sup-error]');
  const origSaveHtml = saveBtn ? saveBtn.innerHTML : '';

  el.querySelector('[data-sup-cancel]')?.addEventListener('click', () => {
    closeModal();
    if (ui.tab === 'new') focusPicker();
  });
  setTimeout(() => nameInput?.focus(), 40);

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saveBtn?.disabled) return;
    const name = (nameInput?.value || '').trim();
    const phone = (el.querySelector('#pur-sup-phone')?.value || '').trim();
    const address = (el.querySelector('#pur-sup-address')?.value || '').trim();
    if (!name) {
      const msg = L('Enter the supplier name.', 'সরবরাহকারীর নাম লিখুন।');
      if (errBox) {
        errBox.hidden = false;
        errBox.textContent = msg;
      }
      nameInput?.focus();
      toast(msg, 'error');
      return;
    }
    if (errBox) {
      errBox.hidden = true;
      errBox.textContent = '';
    }
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = `<span class="pur-btn-spin pur-btn-spin-blue" aria-hidden="true"></span><span>${L('Saving…', 'সংরক্ষণ হচ্ছে…')}</span>`;
    }
    try {
      const payload = { name };
      if (phone) payload.phone = phone;
      if (address) payload.address = address;
      const saved = await api('suppliers.save', payload);
      const savedSup = saved?.supplier && typeof saved.supplier === 'object' ? saved.supplier : (saved || {});
      const sid = savedSup.id ?? saved?.id ?? null;
      closeModal();
      toast(L('Supplier added', 'সরবরাহকারী যোগ হয়েছে'), 'success');
      try {
        await reloadSuppliers();
      } catch (reloadErr) {
        notifyError(reloadErr, L('Could not refresh the supplier list.', 'সরবরাহকারীর তালিকা রিফ্রেশ করা যায়নি।'));
      }
      if (sid != null) {
        if (!cache.suppliers.some((s) => String(s.id) === String(sid))) {
          cache.suppliers.push({ ...savedSup, id: sid, name: savedSup.name || name });
        }
        ui.draft.supplierId = String(sid);
      } else {
        const byName = cache.suppliers.find((s) => String(s.name || '').trim().toLowerCase() === name.toLowerCase());
        if (byName) ui.draft.supplierId = String(byName.id);
      }
      if (ui.tab === 'new' && rootEl) {
        paint();
        focusPicker();
      }
    } catch (error) {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = origSaveHtml;
      }
      const msg = error?.message || L('Could not save the supplier.', 'সরবরাহকারী সংরক্ষণ করা যায়নি।');
      if (errBox) {
        errBox.hidden = false;
        errBox.textContent = msg;
      }
      toast(msg, 'error');
    }
  });
}

/* ------------------------------------------------------------------ */
/* Purchase detail modal                                               */
/* ------------------------------------------------------------------ */

async function openDetailById(id, seq) {
  if (id === undefined || id === null || id === '') return;
  const num = Number(id);
  const key = Number.isFinite(num) ? num : id;
  try {
    const res = await api('purchases.get', { id: key });
    if (seq != null && seq !== renderSeq) return;
    openDetailModal(res);
  } catch (err) {
    if (seq != null && seq !== renderSeq) return;
    notifyError(err, L('Could not load purchase details.', 'ক্রয়ের বিস্তারিত লোড করা যায়নি।'));
  }
}

function openDetailModal(raw, opts = {}) {
  const d = normalizeDetail(raw);
  if (!d) {
    toast(L('Could not load purchase details.', 'ক্রয়ের বিস্তারিত লোড করা যায়নি।'), 'error');
    return;
  }
  const p = d.purchase;
  const st = purchaseStatus(p);
  const isVoid = st.key === 'void';
  const total = Number(p.total) || 0;
  const paid = Number(p.paid) || 0;
  const due = Number(p.due_amount ?? Math.max(0, round2(total - paid))) || 0;
  const items = Array.isArray(d.items) ? d.items : [];
  const inv = p.invoice_no || `#${p.id ?? ''}`;
  const when = formatDateTime(p.purchased_at || p.created_at || '');

  const itemsHtml = items.length
    ? `<ul class="pur-detail-list">${items.map((it) => {
      const q = Number(it.quantity) || 0;
      const c = Number(it.unit_cost) || 0;
      const sub = it.subtotal !== undefined && it.subtotal !== null ? Number(it.subtotal) : round2(q * c);
      return `<li class="pur-detail-item">
        <div class="pur-detail-item-main">
          <strong>${esc(it.product_name || '—')}</strong>
          <span>${formatQty(q)} ${esc(it.unit || '')} × ${formatMoney(c)}</span>
        </div>
        <span class="pur-detail-item-total">${formatMoney(sub)}</span>
      </li>`;
    }).join('')}</ul>`
    : `<p class="pur-detail-none">${L('No line items recorded for this purchase.', 'এই ক্রয়ের কোনো পণ্য তালিকা নেই।')}</p>`;

  const body = `
  <div class="pur-detail${isVoid ? ' is-void' : ''}">
    ${isVoid ? `<div class="pur-detail-void" role="status">
      <span class="pur-detail-void-ic" aria-hidden="true">${icon('alert', 17)}</span>
      <div>
        <strong>${L('This purchase was voided', 'এই ক্রয়টি বাতিল করা হয়েছে')}</strong>
        <span>${L('Its stock change was reversed and it no longer counts toward supplier payables.', 'এর স্টক পরিবর্তন ফিরিয়ে নেওয়া হয়েছে এবং এটি এখন সরবরাহকারীর পাওনায় গণ্য হয় না।')}</span>
      </div>
    </div>` : ''}
    <div class="pur-detail-top">
      <div class="pur-detail-id">
        <span class="pur-detail-label">${L('Invoice', 'ইনভয়েস')}</span>
        <strong class="pur-detail-inv">${esc(inv)}</strong>
        <span class="pur-detail-date">${icon('clock', 14)} ${esc(when)}</span>
      </div>
      <div class="pur-detail-badge">${badge(st.label, st.tone)}</div>
    </div>
    <div class="pur-detail-party">
      <div class="pur-detail-party-item">
        <span class="pur-detail-party-ic" aria-hidden="true">${icon('supplier', 18)}</span>
        <div class="pur-detail-party-text">
          <span class="pur-detail-label">${L('Supplier', 'সরবরাহকারী')}</span>
          <strong>${esc(d.supplier_name || '—')}</strong>
          ${d.supplier_phone ? `<span class="pur-detail-party-sub">${icon('phone', 12)} ${esc(d.supplier_phone)}</span>` : ''}
        </div>
      </div>
      <div class="pur-detail-party-item">
        <span class="pur-detail-party-ic" aria-hidden="true">${icon('wallet', 18)}</span>
        <div class="pur-detail-party-text">
          <span class="pur-detail-label">${L('Payment method', 'পেমেন্ট পদ্ধতি')}</span>
          <strong>${esc(p.payment_method || 'Cash')}</strong>
        </div>
      </div>
    </div>
    <div class="pur-detail-items">
      <div class="pur-detail-items-head"><span>${L('Items', 'পণ্য')} (${formatQty(items.length)})</span><span>${L('Line total', 'লাইন মোট')}</span></div>
      ${itemsHtml}
    </div>
    <div class="pur-detail-sums">
      <div class="pur-detail-sum"><span>${L('Total', 'মোট')}</span><strong>${formatMoney(total)}</strong></div>
      <div class="pur-detail-sum"><span>${L('Paid', 'পরিশোধিত')}</span><strong class="pur-tone-green">${formatMoney(paid)}</strong></div>
      <div class="pur-detail-sum pur-detail-due${due > 0.005 && !isVoid ? ' has-due' : ''}"><span>${L('Due', 'বাকি')}</span><strong>${formatMoney(due)}</strong></div>
    </div>
    ${p.note ? `<div class="pur-detail-note"><span class="pur-detail-label">${L('Note', 'নোট')}</span><p>${esc(p.note)}</p></div>` : ''}
  </div>`;

  const footer = `
    <button type="button" class="btn btn-outline" data-pur-close>${L('Close', 'বন্ধ করুন')}</button>
    <button type="button" class="btn btn-blue" data-pur-new-again>${icon('plus', 17)} <span>${L('New Purchase', 'নতুন ক্রয়')}</span></button>`;

  const modal = openModal({
    title: L('Purchase details', 'ক্রয়ের বিবরণ'),
    subtitle: opts.justCreated
      ? L('Saved — stock and supplier payable are updated.', 'সংরক্ষিত — স্টক ও সরবরাহকারীর পাওনা আপডেট হয়েছে।')
      : esc(inv),
    body,
    footer,
    size: 'md',
    className: 'pur-detail-modal',
  });
  const el = modal?.el;
  if (!el) return;

  el.querySelector('[data-pur-close]')?.addEventListener('click', () => {
    closeModal();
    if (ui.tab === 'new') focusPicker();
  });
  el.querySelector('[data-pur-new-again]')?.addEventListener('click', () => {
    closeModal();
    resetDraft();
    if (ctxRef && typeof ctxRef.navigate === 'function') {
      ctxRef.navigate('purchases', { tab: 'new' });
    } else if (rootEl) {
      ui.tab = 'new';
      paint();
      focusPicker();
    }
  });
}

/* ------------------------------------------------------------------ */
/* History actions: void & CSV export                                  */
/* ------------------------------------------------------------------ */

async function voidPurchase(rawId) {
  const id = Number(rawId);
  const row = (cache.purchases?.items || []).find((x) => Number(x.id) === id);
  const inv = row?.invoice_no || `#${rawId}`;
  const supName = row?.supplier_name ? ` (${esc(row.supplier_name)})` : '';
  const ok = await confirmDialog({
    title: L('Void this purchase?', 'এই ক্রয়টি বাতিল করবেন?'),
    message: `
      <p class="pur-confirm-lead">${L('Purchase', 'ক্রয়')} <strong>${esc(inv)}</strong>${supName}</p>
      <p class="pur-confirm-p">${L('Voiding will reduce stock by the purchased quantities and remove this bill from supplier payables.', 'বাতিল করলে ক্রয়কৃত পরিমাণ স্টক থেকে কমে যাবে এবং সরবরাহকারীর পাওনা থেকে এই বিলটি বাদ যাবে।')}</p>
      <p class="pur-confirm-p">${L('If any of these items have already been sold, the system will block the void.', 'এই পণ্যগুলোর মধ্যে কিছু ইতিমধ্যে বিক্রি হয়ে থাকলে সিস্টেমটি বাতিল করা আটকে দেবে।')}</p>`,
    confirmText: L('Void purchase', 'ক্রয় বাতিল করুন'),
    cancelText: L('Cancel', 'বাতিল'),
    tone: 'danger',
  });
  if (!ok) return;
  try {
    await api('purchases.void', { id });
    toast(L('Purchase voided', 'ক্রয় বাতিল হয়েছে'), 'success');
  } catch (err) {
    notifyError(err, L('Could not void the purchase.', 'ক্রয় বাতিল করা যায়নি।'));
    return;
  }
  await Promise.allSettled([reloadPurchasesQuiet(), reloadProducts(), reloadSuppliers()]);
  if (!rootEl) return;
  if (ui.tab === 'history') paint();
}

async function exportCsv(btn) {
  if (exporting) return;
  exporting = true;
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.classList.add('is-busy');
  btn.innerHTML = `<span class="pur-btn-spin pur-btn-spin-blue" aria-hidden="true"></span><span>${L('Exporting…', 'এক্সপোর্ট হচ্ছে…')}</span>`;
  try {
    const res = await api('exports.csv', {
      type: 'purchases',
      filters: { range: ui.hist.range, search: ui.hist.search.trim(), status: ui.hist.status },
    });
    if (res && res.canceled) return;
    const path = res?.path || '';
    toast(
      path
        ? L(`CSV saved to ${path}`, `CSV সংরক্ষিত হয়েছে: ${path}`)
        : L('CSV exported', 'CSV এক্সপোর্ট হয়েছে'),
      'success',
    );
  } catch (err) {
    notifyError(err, L('Could not export CSV.', 'CSV এক্সপোর্ট করা যায়নি।'));
  } finally {
    exporting = false;
    if (btn.isConnected) {
      btn.disabled = false;
      btn.classList.remove('is-busy');
      btn.innerHTML = original;
    }
  }
}






