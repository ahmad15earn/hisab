import { api } from '../api.js';
import { icon } from '../icons.js';
import { L, formatMoney, formatQty, formatDate, formatTime, formatDateTime, esc } from '../i18n.js';
import { toast, openModal, closeModal, confirmDialog, alertDialog, pageHeader, emptyState, badge, spinner } from '../ui.js';

/* ==========================================================================
   HISAB — Sales (POS + Sales History)
   Owned files: js/pages/sales.js, css/pages/sales.css
   ========================================================================== */

const METHOD_KEYS = ['Cash', 'bKash', 'Nagad', 'Card'];
const HIST_RANGES = ['today', 'week', 'month', 'all'];

/* ---------- pure helpers ---------- */

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
function round6(n) {
  return Math.round((Number(n) + Number.EPSILON) * 1e6) / 1e6;
}
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
function pad2(n) {
  return String(n).padStart(2, '0');
}
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function toAsciiDigits(value) {
  return String(value ?? '').replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
}
/** Parse a money input. Empty / half-typed values count as 0; invalid text gives NaN. */
function parseAmount(raw) {
  const s = toAsciiDigits(raw).replace(/[,\s৳]/g, '');
  if (s === '' || s === '.' || s === '-' || s === '-.' || s === '+') return 0;
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? round2(n) : NaN;
}
function fmtMoneyInput(n) {
  const r = round2(n);
  return Number.isInteger(r) ? String(r) : String(r.toFixed(2)).replace(/0+$/, '').replace(/\.$/, '');
}
function qtyInputText(q) {
  const r = round6(q);
  return Number.isInteger(r) ? String(r) : String(r.toFixed(6)).replace(/0+$/, '').replace(/\.$/, '');
}
/** Parse a quantity input (accepts Bangla digits). Returns NaN for invalid text, >= 0 otherwise. */
function parseQty(raw) {
  const s = toAsciiDigits(raw).replace(/,/g, '').trim();
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return NaN;
  return round6(n);
}
function qtyStepFor(unit) {
  const u = String(unit || '').toLowerCase();
  return u === 'kg' || u === 'ltr' || u === 'litre' || u === 'liter' ? 0.5 : 1;
}
function methodLabel(m) {
  switch (m) {
    case 'Cash': return L('Cash', 'ক্যাশ');
    case 'bKash': return L('bKash', 'বিকাশ');
    case 'Nagad': return L('Nagad', 'নগদ');
    case 'Card': return L('Card', 'কার্ড');
    case 'Due': return L('Due', 'বাকি');
    case 'Bank': return L('Bank', 'ব্যাংক');
    default: return String(m || '—');
  }
}
function itemsLabel(n) {
  const c = num(n);
  return c === 1 ? L('1 item', '১টি পণ্য') : L(`${formatQty(c)} items`, `${formatQty(c)}টি পণ্য`);
}
function saleStatus(sale) {
  if (sale && sale.status === 'void') return 'void';
  return num(sale && sale.due_amount) > 0.005 ? 'due' : 'paid';
}
function statusBadge(sale) {
  const st = saleStatus(sale);
  if (st === 'void') return badge(L('Void', 'বাতিল'), 'muted');
  if (st === 'due') return badge(L('Due', 'বাকি'), 'warning');
  return badge(L('Paid', 'পরিশোধিত'), 'success');
}
function customerOptionLabel(c) {
  const due = num(c && c.due);
  if (due > 0.005) return `${c.name} · ${L('Due', 'বাকি')} ${formatMoney(due)}`;
  if (due < -0.005) return `${c.name} · ${L('Advance', 'অগ্রিম')} ${formatMoney(Math.abs(due))}`;
  return String(c.name);
}
function stockLimitMsg(name, stock, unit) {
  return L(
    `Only ${formatQty(stock)} ${unit} of "${name}" is in stock.`,
    `"${name}" এর স্টকে মাত্র ${formatQty(stock)} ${unit} আছে।`
  );
}
function outOfStockMsg(name) {
  return L(`"${name}" is out of stock.`, `"${name}" স্টকে নেই।`);
}

/* ==========================================================================
   Page render
   ========================================================================== */

export async function render(root, ctx) {
  const params = ctx.params || {};
  const incoming = { ...params };
  // Consume one-shot params synchronously so a later rerender (language, etc.) does not replay them.
  delete params.search;
  delete params.openId;
  delete params.fresh;

  const bootTab = incoming.tab === 'history' ? 'history' : 'pos';
  const bootSearch = typeof incoming.search === 'string' ? incoming.search : '';
  const rawOpenId = incoming.openId;
  const bootOpenId = rawOpenId !== undefined && rawOpenId !== null && rawOpenId !== '' ? rawOpenId : null;
  const hasBootFocus = bootSearch.trim() !== '' || bootOpenId !== null;
  params.tab = bootTab;

  const state = {
    tab: bootTab,
    // POS data
    products: [],
    categories: [],
    customers: [],
    posError: null,
    // POS form
    posSearch: '',
    posCategory: 'all',
    cart: new Map(),
    customerId: null,
    discountRaw: '',
    paidRaw: '',
    paidMode: 'full', // 'full' follows the total automatically; 'manual' uses paidRaw
    paymentMethod: 'Cash',
    note: '',
    submitting: false,
    formError: '',
    // History
    histRange: hasBootFocus ? 'all' : 'today',
    histSearch: bootSearch,
    histStatus: 'all',
    histData: null,
    histLoading: false,
    histError: null,
    histReq: 0,
    openId: bootOpenId,
    viewingId: null,
    voidingId: null,
  };

  let histTimer = null;

  root.innerHTML = spinner(L('Loading sales…', 'বিক্রয় লোড হচ্ছে…'));

  const loaded = await loadPosData();

  root.innerHTML = pageHtml();
  const page = root.querySelector('.sales-page');

  page.addEventListener('click', onClick);
  page.addEventListener('input', onInput);
  page.addEventListener('change', onChange);
  page.addEventListener('keydown', onKeydown);

  syncTabs();
  populateCategories();
  renderProductGrid();
  renderCustomerSelect();
  renderCartItems();
  syncFormInputs();
  refreshTotals({ keepError: true });
  syncHistControls();
  renderHistKpis();
  renderHistBody();

  if (state.posError) toast(state.posError, 'error');

  if (state.tab === 'pos') {
    focusPosSearchSoon();
  } else {
    await loadHistory();
    await maybeOpenInitial();
  }
  // `loaded` intentionally not acted on beyond toasts: the retry empty-state takes over when false.
  void loaded;

  // ========================================================================
  // Data loading
  // ========================================================================

  async function loadPosData() {
    try {
      const [pRes, cRes, catRes] = await Promise.all([
        api('products.list', { stock_filter: 'all' }),
        api('customers.list', { filter: 'all' }),
        api('categories.list', {}),
      ]);
      state.products = Array.isArray(pRes?.items) ? pRes.items : [];
      state.customers = Array.isArray(cRes?.items) ? cRes.items : [];
      state.categories = Array.isArray(catRes) ? catRes : [];
      state.posError = null;
      reconcileCart();
      ensureValidCategory();
      return true;
    } catch (err) {
      state.posError = err?.message || L("Couldn't load products.", 'পণ্য লোড করা যায়নি।');
      return false;
    }
  }

  function reconcileCart() {
    if (state.cart.size === 0) return;
    for (const [id, entry] of [...state.cart.entries()]) {
      const p = state.products.find((x) => x.id === id);
      if (!p) {
        entry.missing = true;
        entry.stock = 0;
        continue;
      }
      entry.missing = false;
      entry.name = p.name;
      entry.unit = p.unit || 'pcs';
      entry.price = num(p.sale_price);
      entry.stock = num(p.stock);
    }
  }

  function ensureValidCategory() {
    if (state.posCategory === 'all') return;
    const exists = state.products.some((p) => String(p.category_id) === String(state.posCategory));
    if (!exists) state.posCategory = 'all';
  }

  // ========================================================================
  // Shell & markup
  // ========================================================================

  function pageHtml() {
    return `
    <div class="page sales-page">
      ${pageHeader({
        title: L('Sales', 'বিক্রয়'),
        subtitle: L('Bill customers, take payment and keep every sale on record.', 'গ্রাহককে বিল করুন, পেমেন্ট নিন এবং প্রতিটি বিক্রয়ের হিসাব রাখুন।'),
      })}
      <div class="sales-tabs-row">
        <div class="segmented sales-tabs" role="tablist" aria-label="${esc(L('Sales views', 'বিক্রয় ভিউ'))}">
          <button type="button" class="seg-btn active" role="tab" id="sales-tab-pos" aria-controls="sales-panel-pos" aria-selected="true" data-tab="pos">${icon('cart', 16)} <span>${L('New Sale', 'নতুন বিক্রয়')}</span></button>
          <button type="button" class="seg-btn" role="tab" id="sales-tab-history" aria-controls="sales-panel-history" aria-selected="false" tabindex="-1" data-tab="history">${icon('receipt', 16)} <span>${L('Sales History', 'বিক্রয়ের ইতিহাস')}</span></button>
        </div>
        <div class="sales-tabs-meta">
          <span class="sales-date-pill">${icon('calendar', 15)} <span>${esc(formatDate(localToday()))}</span></span>
        </div>
      </div>
      <section class="sales-panel" id="sales-panel-pos" data-panel="pos" role="tabpanel" aria-labelledby="sales-tab-pos">
        ${posHtml()}
      </section>
      <section class="sales-panel hidden" id="sales-panel-history" data-panel="history" role="tabpanel" aria-labelledby="sales-tab-history">
        ${historyHtml()}
      </section>
    </div>`;
  }

  function posHtml() {
    return `
    <div class="pos-layout">
      <div class="pos-left">
        <div class="card pos-toolbar">
          <div class="pos-search-row">
            <div class="search-box pos-search">
              ${icon('search', 18)}
              <input id="pos-search" class="pos-search-input" type="text" autocomplete="off" spellcheck="false"
                placeholder="${esc(L('Search products or scan barcode…', 'পণ্য খুঁজুন বা বারকোড স্ক্যান করুন…'))}"
                aria-label="${esc(L('Search products or scan barcode', 'পণ্য বা বারকোড খুঁজুন'))}" />
              <button type="button" class="pos-search-clear" data-search-clear aria-label="${esc(L('Clear search', 'সার্চ মুছুন'))}" title="${esc(L('Clear search', 'সার্চ মুছুন'))}">${icon('close', 14)}</button>
            </div>
            <span class="pos-scan-hint">${icon('barcode', 17)} <span>${L('Scan or type a SKU, then press Enter', 'বারকোড স্ক্যান করুন বা SKU লিখে Enter চাপুন')}</span></span>
          </div>
          <div class="chips pos-cats" id="pos-cats" role="group" aria-label="${esc(L('Filter by category', 'ক্যাটাগরি অনুযায়ী ফিল্টার'))}"></div>
        </div>
        <div class="pos-products" id="pos-products"></div>
      </div>
      ${cartHtml()}
    </div>`;
  }

  function cartHtml() {
    return `
    <aside class="card pos-cart" aria-label="${esc(L('Current sale cart', 'চলতি বিক্রয়ের কার্ট'))}">
      <div class="cart-head">
        <div class="cart-head-title">
          <h2 class="cart-title">${L('Current Sale', 'চলতি বিক্রয়')}</h2>
          <span class="cart-count" id="cart-count"></span>
        </div>
        <button type="button" class="btn btn-ghost btn-sm cart-clear-btn" id="cart-clear-btn" data-cart-clear hidden>${icon('trash', 14)} <span>${L('Clear', 'মুছুন')}</span></button>
      </div>
      <div class="cart-customer">
        <label class="label" for="pos-customer">${L('Customer', 'গ্রাহক')}</label>
        <div class="cart-customer-row">
          <select id="pos-customer" class="select pos-customer-select" aria-label="${esc(L('Select customer', 'গ্রাহক নির্বাচন করুন'))}"></select>
          <button type="button" class="btn btn-soft btn-sm cart-new-customer" data-new-customer title="${esc(L('Add new customer', 'নতুন গ্রাহক যোগ করুন'))}">${icon('userPlus', 15)} <span>${L('New', 'নতুন')}</span></button>
        </div>
        <div class="cart-customer-hint" id="pos-customer-hint"></div>
      </div>
      <div class="cart-items" id="cart-items"></div>
      ${cartSummaryHtml()}
    </aside>`;
  }

  function cartSummaryHtml() {
    return `
    <div class="cart-summary">
      <div class="sum-box">
        <div class="sum-row"><span>${L('Subtotal', 'উপমোট')}</span><b data-sum="subtotal">${formatMoney(0)}</b></div>
        <div class="sum-row sum-discount">
          <label for="pos-discount">${L('Discount', 'ছাড়')}</label>
          <div class="money-input money-input-sm">
            <span class="money-prefix">৳</span>
            <input id="pos-discount" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="" aria-label="${esc(L('Discount amount', 'ছাড়ের পরিমাণ'))}" />
          </div>
        </div>
        <div class="field-error sum-field-error" id="discount-error" role="alert"></div>
        <div class="sum-row sum-total"><span>${L('Total', 'মোট')}</span><b data-sum="total">${formatMoney(0)}</b></div>
      </div>
      <div class="sum-paid-row">
        <label for="pos-paid">${L('Paid', 'পরিশোধিত')}</label>
        <div class="money-input money-input-paid">
          <span class="money-prefix">৳</span>
          <input id="pos-paid" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="0" aria-label="${esc(L('Paid amount', 'পরিশোধিত পরিমাণ'))}" />
        </div>
        <div class="paid-chips" role="group" aria-label="${esc(L('Quick paid amounts', 'দ্রুত পরিশোধের পরিমাণ'))}">
          <button type="button" class="pay-chip" data-paid-chip="full">${L('Full', 'সম্পূর্ণ')}</button>
          <button type="button" class="pay-chip" data-paid-chip="half">${L('Half', 'অর্ধেক')}</button>
        </div>
      </div>
      <div class="field-error sum-field-error" id="paid-error" role="alert"></div>
      <div class="sum-due" id="sum-due">
        <span class="sum-due-label">${icon('clock', 15)} <span>${L('Due', 'বাকি')}</span></span>
        <b data-sum="due">${formatMoney(0)}</b>
      </div>
      <div class="due-warning" id="due-warning" hidden></div>
      <div class="pay-method">
        <div class="pay-method-label">${L('Payment method', 'পেমেন্ট মাধ্যম')}</div>
        <div class="method-pills" id="method-pills" role="group" aria-label="${esc(L('Payment method', 'পেমেন্ট মাধ্যম'))}"></div>
      </div>
      <div class="pay-note">
        <label for="pos-note">${L('Note', 'নোট')} <span class="muted">(${L('optional', 'ঐচ্ছিক')})</span></label>
        <input id="pos-note" class="input input-note" type="text" maxlength="200" autocomplete="off" placeholder="${esc(L("e.g. home delivery, friend's order", 'যেমন: হোম ডেলিভারি, বন্ধুর অর্ডার'))}" />
      </div>
      <div class="pos-validation" id="pos-validation" role="alert" aria-live="assertive"></div>
      <button type="button" class="btn-complete" id="pos-complete" data-complete-sale>
        <span class="btn-complete-icon">${icon('checkCircle', 20)}</span>
        <span class="btn-complete-label">${L('Complete Sale', 'বিক্রয় সম্পন্ন করুন')}</span>
        <span class="btn-complete-total" data-sum="btn-total">${formatMoney(0)}</span>
      </button>
    </div>`;
  }

  function historyHtml() {
    const ranges = [
      { key: 'today', label: L('Today', 'আজ') },
      { key: 'week', label: L('This week', 'এই সপ্তাহ') },
      { key: 'month', label: L('This month', 'এই মাস') },
      { key: 'all', label: L('All', 'সব') },
    ];
    return `
    <div class="hist-panel">
      <div class="card hist-filters">
        <div class="segmented hist-range" role="group" aria-label="${esc(L('Date range', 'তারিখের পরিসর'))}">
          ${ranges.map((r) => `<button type="button" class="seg-btn" data-hist-range="${r.key}" aria-pressed="false">${esc(r.label)}</button>`).join('')}
        </div>
        <div class="hist-filter-right">
          <div class="search-box hist-search">
            ${icon('search', 17)}
            <input id="hist-search" type="text" autocomplete="off" spellcheck="false"
              placeholder="${esc(L('Search invoice or customer…', 'ইনভয়েস বা গ্রাহক খুঁজুন…'))}"
              aria-label="${esc(L('Search sales', 'বিক্রয় খুঁজুন'))}" />
            <button type="button" class="pos-search-clear" data-hist-search-clear aria-label="${esc(L('Clear search', 'সার্চ মুছুন'))}" title="${esc(L('Clear search', 'সার্চ মুছুন'))}">${icon('close', 14)}</button>
          </div>
          <select id="hist-status" class="select hist-status" aria-label="${esc(L('Payment status', 'পেমেন্ট অবস্থা'))}">
            <option value="all">${esc(L('All status', 'সব অবস্থা'))}</option>
            <option value="paid">${esc(L('Paid', 'পরিশোধিত'))}</option>
            <option value="due">${esc(L('Due', 'বাকি'))}</option>
            <option value="void">${esc(L('Void', 'বাতিল'))}</option>
          </select>
        </div>
      </div>
      <div class="hist-kpis" id="hist-kpis"></div>
      <div class="card card-flush hist-table-card">
        <div class="hist-table-head">
          <div>
            <div class="card-title">${L('Invoices', 'ইনভয়েস')}</div>
            <div class="card-sub" id="hist-sub">${L('Every sale recorded on this computer', 'এই কম্পিউটারে সংরক্ষিত সব বিক্রয়')}</div>
          </div>
        </div>
        <div id="hist-body" class="hist-body"></div>
      </div>
    </div>`;
  }

  // ========================================================================
  // Tabs & tiny DOM helpers
  // ========================================================================

  function syncTabs() {
    page.querySelectorAll('[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === state.tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });
    page.querySelectorAll('[data-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.panel !== state.tab);
    });
  }

  function switchTab(tab) {
    const next = tab === 'history' ? 'history' : 'pos';
    const changed = state.tab !== next;
    state.tab = next;
    if (ctx.params) ctx.params.tab = next;
    syncTabs();
    if (next === 'pos') {
      focusPosSearchSoon();
    } else if (changed) {
      loadHistory();
    }
  }

  function focusPosSearch() {
    const inp = page.querySelector('#pos-search');
    if (inp) {
      try { inp.focus({ preventScroll: true }); } catch { inp.focus(); }
    }
  }
  function focusPosSearchSoon() {
    requestAnimationFrame(() => {
      if (state.tab === 'pos') focusPosSearch();
    });
  }

  // ========================================================================
  // POS — product picker
  // ========================================================================

  function populateCategories() {
    const wrap = page.querySelector('#pos-cats');
    if (!wrap) return;
    const counts = new Map();
    for (const p of state.products) {
      const k = p.category_id == null ? '' : String(p.category_id);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const cats = state.categories.filter((c) => (counts.get(String(c.id)) || 0) > 0);
    const allOn = state.posCategory === 'all';
    wrap.innerHTML = [
      `<button type="button" class="chip pos-cat-chip${allOn ? ' active' : ''}" data-cat="all" aria-pressed="${allOn}">${L('All', 'সব')} <span class="chip-count">${formatQty(state.products.length)}</span></button>`,
      ...cats.map((c) => {
        const on = String(state.posCategory) === String(c.id);
        return `<button type="button" class="chip pos-cat-chip${on ? ' active' : ''}" data-cat="${esc(c.id)}" aria-pressed="${on}">${esc(c.name)} <span class="chip-count">${formatQty(counts.get(String(c.id)) || 0)}</span></button>`;
      }),
    ].join('');
  }

  function filteredProducts() {
    const q = state.posSearch.trim().toLowerCase();
    return state.products.filter((p) => {
      if (state.posCategory !== 'all' && String(p.category_id) !== String(state.posCategory)) return false;
      if (!q) return true;
      return [p.name, p.sku, p.category_name].some((v) => v && String(v).toLowerCase().includes(q));
    });
  }

  function renderProductGrid() {
    const wrap = page.querySelector('#pos-products');
    if (!wrap) return;
    if (state.posError && state.products.length === 0) {
      wrap.innerHTML = `<div class="pos-grid-empty">${emptyState({
        icon: 'alert',
        title: L("Couldn't load products", 'পণ্য লোড করা যায়নি'),
        text: state.posError,
        action: `<button type="button" class="btn btn-blue btn-sm" data-retry-pos>${icon('refresh', 15)} ${L('Try again', 'আবার চেষ্টা করুন')}</button>`,
      })}</div>`;
      return;
    }
    if (state.products.length === 0) {
      wrap.innerHTML = `<div class="pos-grid-empty">${emptyState({
        icon: 'box',
        title: L('No products yet', 'এখনও কোনো পণ্য নেই'),
        text: L('Add your products first, then come back here to bill customers.', 'আগে আপনার পণ্য যোগ করুন, তারপর গ্রাহককে বিল করুন।'),
        action: `<button type="button" class="btn btn-blue btn-sm" data-goto="products">${icon('plus', 15)} ${L('Add products', 'পণ্য যোগ করুন')}</button>`,
      })}</div>`;
      return;
    }
    const list = filteredProducts();
    if (list.length === 0) {
      const hasFilter = state.posSearch.trim() !== '' || state.posCategory !== 'all';
      wrap.innerHTML = `<div class="pos-grid-empty">${emptyState({
        icon: 'search',
        title: L('No products match your search', 'আপনার খোঁজার সাথে কোনো পণ্য মেলেনি'),
        text: L('Try a different name, SKU or category.', 'অন্য নাম, এসকেইউ বা ক্যাটাগরি দিয়ে চেষ্টা করুন।'),
        action: hasFilter ? `<button type="button" class="btn btn-soft btn-sm" data-clear-pos-filter>${L('Clear filters', 'ফিল্টার মুছুন')}</button>` : '',
      })}</div>`;
      return;
    }
    wrap.innerHTML = list.map(productCardHtml).join('');
  }

  function productCardHtml(p) {
    const stock = num(p.stock);
    const out = stock <= 0 || p.stock_status === 'out';
    const low = !out && (p.stock_status === 'low' || stock <= num(p.low_stock_level));
    const inCart = state.cart.get(p.id);
    const unit = p.unit || 'pcs';
    const cat = p.category_name || L('Uncategorized', 'অশ্রেণিবদ্ধ');
    const aria = out
      ? L(`${p.name} — out of stock`, `${p.name} — স্টক নেই`)
      : L(
        `Add ${p.name} to cart, ${formatMoney(p.sale_price)} per ${unit}, ${formatQty(stock)} ${unit} in stock`,
        `${p.name} কার্টে যোগ করুন, ${formatMoney(p.sale_price)} প্রতি ${unit}, স্টকে ${formatQty(stock)} ${unit}`
      );
    const stockText = out ? '' : low
      ? L(`Only ${formatQty(stock)} ${unit} left`, `মাত্র ${formatQty(stock)} ${unit} বাকি`)
      : `${formatQty(stock)} ${unit}`;
    return `
      <button type="button" class="product-card${out ? ' is-out' : ''}${low ? ' is-low' : ''}${inCart ? ' in-cart' : ''}" data-product-id="${esc(p.id)}"${out ? ' disabled aria-disabled="true"' : ''} aria-label="${esc(aria)}" title="${esc(p.name)}">
        <span class="pc-top">
          <span class="pc-cat">${esc(cat)}</span>
          <span class="pc-flags">
            ${low ? `<span class="pc-flag pc-flag-low">${icon('alert', 12)} ${L('Low', 'কম')}</span>` : ''}
            ${out ? `<span class="pc-flag pc-flag-out">${L('Out of stock', 'স্টক নেই')}</span>` : ''}
            <span class="pc-incart"${inCart ? '' : ' hidden'}>${inCart ? `× ${formatQty(inCart.quantity)}` : ''}</span>
          </span>
        </span>
        <span class="pc-name">${esc(p.name)}</span>
        <span class="pc-foot">
          <span class="pc-price">${formatMoney(p.sale_price)}<span class="pc-unit">/ ${esc(unit)}</span></span>
          <span class="pc-stock">${stockText}</span>
        </span>
      </button>`;
  }

  function syncProductCards() {
    const wrap = page.querySelector('#pos-products');
    if (!wrap) return;
    wrap.querySelectorAll('.product-card[data-product-id]').forEach((card) => {
      const entry = state.cart.get(Number(card.dataset.productId));
      card.classList.toggle('in-cart', !!entry);
      const chip = card.querySelector('.pc-incart');
      if (chip) {
        chip.hidden = !entry;
        chip.textContent = entry ? `× ${formatQty(entry.quantity)}` : '';
      }
    });
  }

  function handleSearchEnter() {
    const raw = state.posSearch.trim();
    if (!raw) return;
    const input = page.querySelector('#pos-search');
    const q = raw.toLowerCase();
    // 1) exact barcode / SKU match wins
    let match = state.products.find((p) => p.sku && String(p.sku).trim().toLowerCase() === q) || null;
    // 2) otherwise accept a unique match from the current list
    if (!match) {
      const results = filteredProducts();
      if (results.length === 1) {
        match = results[0];
      } else if (results.length === 0) {
        toast(L(`No product found for "${raw}"`, `"${raw}" এর জন্য কোনো পণ্য পাওয়া যায়নি`), 'error');
        if (input) input.select();
        return;
      } else {
        toast(L('Several products match — pick one from the list.', 'একাধিক পণ্য মিলেছে — তালিকা থেকে একটি বেছে নিন।'), 'info');
        return;
      }
    }
    const added = addToCart(match, 1);
    if (added) {
      state.posSearch = '';
      if (input) {
        input.value = '';
        input.focus({ preventScroll: true });
      }
      renderProductGrid();
    } else if (input) {
      input.focus({ preventScroll: true });
      input.select();
    }
  }

  function clearPosSearch() {
    state.posSearch = '';
    const input = page.querySelector('#pos-search');
    if (input) input.value = '';
    renderProductGrid();
    if (input) input.focus({ preventScroll: true });
  }

  function clearPosFilters() {
    state.posSearch = '';
    state.posCategory = 'all';
    const input = page.querySelector('#pos-search');
    if (input) input.value = '';
    populateCategories();
    renderProductGrid();
    if (input) input.focus({ preventScroll: true });
  }

  async function retryPosLoad() {
    const btn = page.querySelector('[data-retry-pos]');
    if (btn) btn.disabled = true;
    const ok = await loadPosData();
    populateCategories();
    renderCustomerSelect();
    renderProductGrid();
    refreshTotals({ keepError: true });
    if (ok) {
      focusPosSearchSoon();
    } else if (state.posError) {
      toast(state.posError, 'error');
    }
  }

  // ========================================================================
  // POS — cart
  // ========================================================================

  function addToCart(product, qty = 1) {
    if (!product) return false;
    const stock = num(product.stock);
    if (stock <= 0) {
      toast(outOfStockMsg(product.name), 'error');
      return false;
    }
    const existing = state.cart.get(product.id);
    const current = existing ? existing.quantity : 0;
    const wanted = round6(current + qty);
    if (wanted > stock + 1e-9) {
      toast(stockLimitMsg(product.name, stock, product.unit || 'pcs'), 'error');
      if (existing) {
        // Keep the line at the maximum available stock.
        existing.quantity = stock;
        updateCartEntryDom(product.id);
        syncProductCards();
        refreshTotals();
      }
      return false;
    }
    if (existing) {
      existing.quantity = wanted;
      existing.stock = stock;
      existing.price = num(product.sale_price);
      existing.name = product.name;
      existing.unit = product.unit || 'pcs';
      existing.missing = false;
      updateCartEntryDom(product.id);
    } else {
      state.cart.set(product.id, {
        id: product.id,
        name: product.name,
        unit: product.unit || 'pcs',
        price: num(product.sale_price),
        stock,
        quantity: wanted,
        missing: false,
      });
      renderCartItems();
    }
    state.formError = '';
    syncProductCards();
    refreshTotals();
    return true;
  }

  function emptyCartHtml() {
    return `
      <div class="cart-empty">
        <div class="cart-empty-art" aria-hidden="true">
          <svg viewBox="0 0 180 120" fill="none" xmlns="http://www.w3.org/2000/svg">
            <ellipse cx="90" cy="104" rx="60" ry="9" fill="#E6F1FF"/>
            <rect x="54" y="12" width="72" height="88" rx="11" fill="#FFFFFF" stroke="#D9E7FA" stroke-width="2"/>
            <rect x="66" y="26" width="30" height="7" rx="3.5" fill="#101114" opacity=".82"/>
            <rect x="66" y="43" width="48" height="5" rx="2.5" fill="#DCE8F8"/>
            <rect x="66" y="54" width="38" height="5" rx="2.5" fill="#DCE8F8"/>
            <rect x="66" y="65" width="26" height="5" rx="2.5" fill="#DCE8F8"/>
            <rect x="66" y="80" width="20" height="6" rx="3" fill="#9CC8FF"/>
            <circle cx="131" cy="87" r="17" fill="#2F8BFF" stroke="#FFFFFF" stroke-width="3"/>
            <path d="M131 79v16M123 87h16" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round"/>
          </svg>
        </div>
        <div class="cart-empty-title">${L('Cart is empty', 'কার্ট খালি')}</div>
        <div class="cart-empty-text">${L('Click a product to add it, or scan a barcode to start billing.', 'পণ্যে ক্লিক করে যোগ করুন, অথবা বারকোড স্ক্যান করে বিল শুরু করুন।')}</div>
      </div>`;
  }

  function cartItemHtml(entry) {
    const line = round2(entry.quantity * entry.price);
    return `
      <div class="cart-item" data-cart-id="${esc(entry.id)}">
        <div class="ci-top">
          <div class="ci-name" title="${esc(entry.name)}">${esc(entry.name)}</div>
          <button type="button" class="ci-remove" data-cart-remove aria-label="${esc(L(`Remove ${entry.name} from cart`, `কার্ট থেকে ${entry.name} সরান`))}" title="${esc(L('Remove', 'সরান'))}">${icon('close', 14)}</button>
        </div>
        <div class="ci-bottom">
          <div class="ci-price">${formatMoney(entry.price)} <span>/ ${esc(entry.unit)}</span></div>
          <div class="ci-qty-group">
            <div class="qty-stepper">
              <button type="button" class="qty-btn" data-cart-step="-1" aria-label="${esc(L(`Decrease quantity of ${entry.name}`, `${entry.name} এর পরিমাণ কমান`))}">${icon('minus', 14)}</button>
              <input class="qty-input" data-cart-qty type="text" inputmode="decimal" autocomplete="off" value="${esc(qtyInputText(entry.quantity))}" aria-label="${esc(L(`Quantity of ${entry.name}`, `${entry.name} এর পরিমাণ`))}" />
              <button type="button" class="qty-btn" data-cart-step="1" aria-label="${esc(L(`Increase quantity of ${entry.name}`, `${entry.name} এর পরিমাণ বাড়ান`))}">${icon('plus', 14)}</button>
            </div>
            <div class="ci-total" data-line-total>${formatMoney(line)}</div>
          </div>
        </div>
      </div>`;
  }

  function renderCartItems() {
    const wrap = page.querySelector('#cart-items');
    if (!wrap) return;
    const entries = [...state.cart.values()];
    wrap.innerHTML = entries.length ? entries.map(cartItemHtml).join('') : emptyCartHtml();
    wrap.scrollTop = 0;
  }

  function updateCartEntryDom(id, opts = {}) {
    const entry = state.cart.get(id);
    const row = page.querySelector(`.cart-item[data-cart-id="${Number(id)}"]`);
    if (!entry || !row) return;
    const input = row.querySelector('.qty-input');
    if (input && !opts.skipInput && (opts.forceInput || document.activeElement !== input)) {
      input.value = qtyInputText(entry.quantity);
    }
    if (input && !opts.keepInvalid) {
      input.classList.remove('is-invalid');
      input.removeAttribute('aria-invalid');
    }
    const totalEl = row.querySelector('[data-line-total]');
    if (totalEl) totalEl.textContent = formatMoney(round2(entry.quantity * entry.price));
  }

  function removeFromCart(id) {
    if (!state.cart.has(id)) return;
    state.cart.delete(id);
    state.formError = '';
    renderCartItems();
    syncProductCards();
    refreshTotals();
  }

  function stepQty(id, dir) {
    const entry = state.cart.get(id);
    if (!entry) return;
    const prod = state.products.find((p) => p.id === id);
    const stock = prod ? num(prod.stock) : 0;
    const unit = entry.unit || 'pcs';
    if (stock <= 0) {
      toast(outOfStockMsg(entry.name), 'error');
      return;
    }
    const step = qtyStepFor(unit);
    if (dir > 0) {
      let next = round6(entry.quantity + step);
      if (next > stock + 1e-9) {
        toast(stockLimitMsg(entry.name, stock, unit), 'error');
        next = stock;
      }
      entry.quantity = next;
      updateCartEntryDom(id);
    } else {
      const next = round6(entry.quantity - step);
      if (next <= 1e-9) {
        removeFromCart(id);
        return;
      }
      entry.quantity = next;
      updateCartEntryDom(id);
    }
    state.formError = '';
    syncProductCards();
    refreshTotals();
  }

  function onQtyInput(el) {
    const row = el.closest('.cart-item');
    if (!row) return;
    const entry = state.cart.get(Number(row.dataset.cartId));
    if (!entry) return;
    const q = parseQty(el.value);
    const prod = state.products.find((p) => p.id === entry.id);
    const stock = prod ? num(prod.stock) : 0;
    if (Number.isNaN(q) || q <= 0) {
      if (el.value.trim() !== '') {
        el.classList.add('is-invalid');
        el.setAttribute('aria-invalid', 'true');
      }
      return;
    }
    if (stock > 0 && q > stock + 1e-9) {
      el.classList.add('is-invalid');
      el.setAttribute('aria-invalid', 'true');
      return;
    }
    entry.quantity = q;
    el.classList.remove('is-invalid');
    el.removeAttribute('aria-invalid');
    state.formError = '';
    updateCartEntryDom(entry.id, { skipInput: true });
    syncProductCards();
    refreshTotals();
  }

  function commitQty(el) {
    const row = el.closest('.cart-item');
    if (!row) return;
    const entry = state.cart.get(Number(row.dataset.cartId));
    if (!entry) return;
    const prod = state.products.find((p) => p.id === entry.id);
    const stock = prod ? num(prod.stock) : 0;
    const unit = entry.unit || 'pcs';
    const q = parseQty(el.value);
    if (Number.isNaN(q) || q <= 0) {
      toast(L('Enter a quantity greater than 0.', '০ এর বেশি পরিমাণ লিখুন।'), 'error');
      el.value = qtyInputText(entry.quantity);
      el.classList.remove('is-invalid');
      el.removeAttribute('aria-invalid');
      return;
    }
    if (stock <= 0) {
      toast(outOfStockMsg(entry.name), 'error');
      el.value = qtyInputText(entry.quantity);
      el.classList.remove('is-invalid');
      el.removeAttribute('aria-invalid');
      return;
    }
    let next = q;
    if (next > stock + 1e-9) {
      toast(stockLimitMsg(entry.name, stock, unit), 'error');
      next = stock;
    }
    entry.quantity = round6(next);
    el.value = qtyInputText(entry.quantity);
    el.classList.remove('is-invalid');
    el.removeAttribute('aria-invalid');
    state.formError = '';
    updateCartEntryDom(entry.id, { skipInput: true });
    syncProductCards();
    refreshTotals();
  }

  async function confirmClearCart() {
    if (state.cart.size === 0) return;
    const ok = await confirmDialog({
      title: L('Clear cart?', 'কার্ট খালি করবেন?'),
      message: L('All items in the current bill will be removed. The selected customer and note will stay.', 'চলতি বিলের সব পণ্য মুছে যাবে। নির্বাচিত গ্রাহক ও নোট থাকবে।'),
      confirmText: L('Clear cart', 'কার্ট খালি করুন'),
      cancelText: L('Keep items', 'পণ্য রেখে দিন'),
      tone: 'warning',
    });
    if (!ok) return;
    state.cart.clear();
    state.formError = '';
    renderCartItems();
    syncProductCards();
    refreshTotals();
  }

  // ========================================================================
  // POS — summary, payment, validation
  // ========================================================================

  function computeBill() {
    const entries = [...state.cart.values()];
    let subtotal = 0;
    for (const e of entries) subtotal += round2(e.quantity * e.price);
    subtotal = round2(subtotal);

    const discParsed = parseAmount(state.discountRaw);
    const discTooBig = !Number.isNaN(discParsed) && discParsed > subtotal + 0.0001;
    const discountInvalid = Number.isNaN(discParsed) || discParsed < 0 || discTooBig;
    const discount = discountInvalid ? 0 : round2(discParsed);
    const total = round2(Math.max(0, subtotal - discount));

    const paidParsed = parseAmount(state.paidRaw);
    const paid = state.paidMode === 'full' ? total : (Number.isNaN(paidParsed) ? 0 : paidParsed);
    const paidInvalid = state.paidMode === 'manual'
      && (Number.isNaN(paidParsed) || paidParsed < 0 || paidParsed > total + 0.0001);
    const paidPositive = Math.max(0, Number.isFinite(paid) ? paid : 0);
    const due = round2(Math.max(0, total - Math.min(paidPositive, total)));
    const effMethod = paidPositive <= 0.0001 && due > 0.005 ? 'Due' : state.paymentMethod;
    return {
      entries, subtotal, discParsed, discount, discountInvalid, discTooBig,
      total, paidParsed, paid, paidInvalid, due, effMethod, count: entries.length,
    };
  }

  function syncMethods(effective) {
    const wrap = page.querySelector('#method-pills');
    if (!wrap) return;
    const dueOnly = effective === 'Due';
    const mode = dueOnly ? 'due' : 'pills';
    if (wrap.dataset.mode !== mode) {
      wrap.dataset.mode = mode;
      if (dueOnly) {
        wrap.innerHTML = `<span class="method-due-pill">${L('Due', 'বাকি')}</span><span class="method-due-text">${L('No payment received — recorded as due', 'কোনো পেমেন্ট হয়নি — বাকি হিসেবে সংরক্ষিত হবে')}</span>`;
      } else {
        wrap.innerHTML = METHOD_KEYS.map((m) => `<button type="button" class="method-pill${m === state.paymentMethod ? ' active' : ''}" data-method="${m}" aria-pressed="${m === state.paymentMethod ? 'true' : 'false'}">${esc(methodLabel(m))}</button>`).join('');
      }
      return;
    }
    if (!dueOnly) {
      wrap.querySelectorAll('[data-method]').forEach((btn) => {
        const on = btn.dataset.method === state.paymentMethod;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
  }

  function renderValidation() {
    const el = page.querySelector('#pos-validation');
    if (!el) return;
    if (state.formError) {
      el.innerHTML = `${icon('alert', 15)} <span>${esc(state.formError)}</span>`;
      el.classList.add('show');
    } else {
      el.innerHTML = '';
      el.classList.remove('show');
    }
  }

  function refreshTotals(opts = {}) {
    const b = computeBill();
    if (!opts.keepError) state.formError = '';

    const subEl = page.querySelector('[data-sum="subtotal"]');
    if (subEl) subEl.textContent = formatMoney(b.subtotal);
    const totEl = page.querySelector('[data-sum="total"]');
    if (totEl) totEl.textContent = formatMoney(b.total);
    const btnTot = page.querySelector('[data-sum="btn-total"]');
    if (btnTot) btnTot.textContent = formatMoney(b.total);
    const dueEl = page.querySelector('[data-sum="due"]');
    if (dueEl) dueEl.textContent = formatMoney(b.due);

    // Live field errors
    let dMsg = '';
    if (Number.isNaN(b.discParsed)) {
      if (String(state.discountRaw).trim() !== '') dMsg = L('Enter a valid amount.', 'সঠিক পরিমাণ লিখুন।');
    } else if (b.discParsed < 0) {
      dMsg = L('Discount cannot be negative.', 'ছাড় ঋণাত্মক হতে পারে না।');
    } else if (b.discTooBig) {
      dMsg = L('Discount cannot be more than the subtotal.', 'ছাড় উপমোটের বেশি হতে পারে না।');
    }
    const discErr = page.querySelector('#discount-error');
    if (discErr) discErr.textContent = dMsg;
    const discInput = page.querySelector('#pos-discount');
    if (discInput) {
      discInput.classList.toggle('is-invalid', !!dMsg);
      discInput.setAttribute('aria-invalid', dMsg ? 'true' : 'false');
    }

    let pMsg = '';
    if (state.paidMode === 'manual') {
      if (Number.isNaN(b.paidParsed)) {
        if (String(state.paidRaw).trim() !== '') pMsg = L('Enter a valid amount.', 'সঠিক পরিমাণ লিখুন।');
      } else if (b.paidParsed < 0) {
        pMsg = L('Paid amount cannot be negative.', 'পরিশোধিত টাকা ঋণাত্মক হতে পারে না।');
      } else if (b.paidParsed > b.total + 0.0001) {
        pMsg = L('Paid amount cannot be more than the total.', 'পরিশোধিত টাকা মোটের বেশি হতে পারে না।');
      }
    }
    const paidErr = page.querySelector('#paid-error');
    if (paidErr) paidErr.textContent = pMsg;
    const paidInput = page.querySelector('#pos-paid');
    if (paidInput) {
      paidInput.classList.toggle('is-invalid', !!pMsg);
      paidInput.setAttribute('aria-invalid', pMsg ? 'true' : 'false');
      if (state.paidMode === 'full' && document.activeElement !== paidInput) {
        const v = fmtMoneyInput(b.total);
        if (paidInput.value !== v) paidInput.value = v;
      }
    }

    // Quick paid chips
    const halfVal = round2(b.total / 2);
    page.querySelectorAll('[data-paid-chip]').forEach((chip) => {
      const kind = chip.dataset.paidChip;
      const active = kind === 'full'
        ? state.paidMode === 'full'
        : state.paidMode === 'manual' && b.total > 0 && !b.paidInvalid && Math.abs(b.paidParsed - halfVal) < 0.005;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    // Due emphasis & hints
    const hasDue = b.due > 0.005;
    const dueBox = page.querySelector('#sum-due');
    if (dueBox) {
      dueBox.classList.toggle('has-due', hasDue);
      dueBox.classList.toggle('no-customer', hasDue && state.customerId == null);
    }
    const dueWarn = page.querySelector('#due-warning');
    if (dueWarn) {
      if (hasDue) {
        const cust = state.customerId != null ? state.customers.find((c) => c.id === state.customerId) : null;
        dueWarn.hidden = false;
        if (!cust) {
          dueWarn.className = 'due-warning is-error';
          dueWarn.innerHTML = `${icon('alert', 14)} <span>${L('Select a customer to keep this due.', 'এই বাকি রাখতে একজন গ্রাহক নির্বাচন করুন।')}</span>`;
        } else {
          dueWarn.className = 'due-warning is-info';
          dueWarn.innerHTML = `${icon('info', 14)} <span>${L(`Will be added to ${cust.name}'s due.`, `${cust.name} এর বাকিতে যোগ হবে।`)}</span>`;
        }
      } else {
        dueWarn.hidden = true;
        dueWarn.innerHTML = '';
      }
    }

    syncMethods(b.effMethod);

    // Cart count & clear button
    const countEl = page.querySelector('#cart-count');
    if (countEl) countEl.textContent = b.count ? itemsLabel(b.count) : '';
    const clearBtn = page.querySelector('#cart-clear-btn');
    if (clearBtn) clearBtn.hidden = b.count === 0;

    // Complete button
    const btn = page.querySelector('#pos-complete');
    if (btn) {
      btn.disabled = state.submitting || b.count === 0;
      btn.classList.toggle('is-loading', state.submitting);
      const labelEl = btn.querySelector('.btn-complete-label');
      if (labelEl) {
        labelEl.textContent = state.submitting
          ? L('Saving sale…', 'বিক্রয় সংরক্ষণ হচ্ছে…')
          : L('Complete Sale', 'বিক্রয় সম্পন্ন করুন');
      }
      const iconEl = btn.querySelector('.btn-complete-icon');
      if (iconEl) iconEl.innerHTML = state.submitting ? '<span class="btn-spinner" aria-hidden="true"></span>' : icon('checkCircle', 20);
    }
    renderValidation();
  }

  // ========================================================================
  // POS — customer & form state
  // ========================================================================

  function renderCustomerSelect() {
    const sel = page.querySelector('#pos-customer');
    if (!sel) return;
    if (state.customerId != null && !state.customers.some((c) => c.id === state.customerId)) state.customerId = null;
    const opts = [`<option value="">${esc(L('Walk-in customer', 'সাধারণ ক্রেতা'))}</option>`];
    for (const c of state.customers) {
      opts.push(`<option value="${esc(c.id)}">${esc(customerOptionLabel(c))}</option>`);
    }
    sel.innerHTML = opts.join('');
    sel.value = state.customerId != null ? String(state.customerId) : '';
    sel.classList.remove('is-invalid');
    renderCustomerHint();
  }

  function renderCustomerHint() {
    const hint = page.querySelector('#pos-customer-hint');
    if (!hint) return;
    const c = state.customerId != null ? state.customers.find((x) => x.id === state.customerId) : null;
    if (!c) {
      hint.className = 'cart-customer-hint';
      hint.innerHTML = `${icon('info', 13)} <span>${L('Walk-in sale — due is not allowed.', 'সাধারণ ক্রেতার বিক্রয়ে বাকি রাখা যায় না।')}</span>`;
      return;
    }
    const due = num(c.due);
    if (due > 0.005) {
      hint.className = 'cart-customer-hint is-warn';
      hint.innerHTML = `${icon('alert', 13)} <span>${L(`Previous due: ${formatMoney(due)}`, `আগের বাকি: ${formatMoney(due)}`)}</span>`;
    } else if (due < -0.005) {
      hint.className = 'cart-customer-hint is-ok';
      hint.innerHTML = `${icon('info', 13)} <span>${L(`Advance balance: ${formatMoney(Math.abs(due))}`, `অগ্রিম ব্যালেন্স: ${formatMoney(Math.abs(due))}`)}</span>`;
    } else {
      hint.className = 'cart-customer-hint is-ok';
      hint.innerHTML = `${icon('checkCircle', 13)} <span>${L('No previous due', 'কোনো আগের বাকি নেই')}</span>`;
    }
  }

  function resetSaleForm() {
    state.cart.clear();
    state.customerId = null;
    state.discountRaw = '';
    state.paidRaw = '';
    state.paidMode = 'full';
    state.paymentMethod = 'Cash';
    state.note = '';
    state.formError = '';
  }

  function syncFormInputs() {
    const d = page.querySelector('#pos-discount');
    if (d) d.value = state.discountRaw;
    const p = page.querySelector('#pos-paid');
    if (p) p.value = state.paidMode === 'full' ? fmtMoneyInput(computeBill().total) : state.paidRaw;
    const n = page.querySelector('#pos-note');
    if (n) n.value = state.note;
    const c = page.querySelector('#pos-customer');
    if (c) c.classList.remove('is-invalid');
  }

  function applyPaidChip(kind) {
    const b = computeBill();
    const paidInput = page.querySelector('#pos-paid');
    if (kind === 'full') {
      state.paidMode = 'full';
      state.paidRaw = fmtMoneyInput(b.total);
      if (paidInput) paidInput.value = state.paidRaw;
    } else {
      state.paidMode = 'manual';
      state.paidRaw = fmtMoneyInput(round2(b.total / 2));
      if (paidInput) paidInput.value = state.paidRaw;
    }
    refreshTotals();
  }

  function validateSale() {
    const b = computeBill();
    const errors = [];
    if (b.entries.length === 0) {
      errors.push({ field: null, message: L('Add at least one product to complete the sale.', 'বিক্রয় সম্পন্ন করতে অন্তত একটি পণ্য যোগ করুন।') });
    }
    for (const e of b.entries) {
      const p = state.products.find((x) => x.id === e.id);
      if (!p) {
        errors.push({ field: 'stock', message: L(`"${e.name}" is no longer available. Remove it from the cart.`, `"${e.name}" আর পাওয়া যাচ্ছে না। কার্ট থেকে সরিয়ে দিন।`) });
        continue;
      }
      const stock = num(p.stock);
      if (stock <= 0) errors.push({ field: 'stock', message: outOfStockMsg(e.name) });
      else if (e.quantity > stock + 1e-9) {
        errors.push({ field: 'stock', message: L(`Only ${formatQty(stock)} ${e.unit || 'pcs'} of "${e.name}" is in stock.`, `"${e.name}" এর স্টকে মাত্র ${formatQty(stock)} ${e.unit || 'pcs'} আছে।`) });
      }
    }
    if (Number.isNaN(b.discParsed)) {
      if (String(state.discountRaw).trim() !== '') errors.push({ field: 'discount', message: L('Enter a valid discount amount.', 'সঠিক ছাড়ের পরিমাণ লিখুন।') });
    } else if (b.discParsed < 0) {
      errors.push({ field: 'discount', message: L('Discount cannot be negative.', 'ছাড় ঋণাত্মক হতে পারে না।') });
    } else if (b.discTooBig) {
      errors.push({ field: 'discount', message: L('Discount cannot be more than the subtotal.', 'ছাড় উপমোটের বেশি হতে পারে না।') });
    }
    if (state.paidMode === 'manual') {
      if (Number.isNaN(b.paidParsed)) {
        if (String(state.paidRaw).trim() !== '') errors.push({ field: 'paid', message: L('Enter a valid paid amount.', 'সঠিক পরিশোধিত পরিমাণ লিখুন।') });
      } else if (b.paidParsed < 0) {
        errors.push({ field: 'paid', message: L('Paid amount cannot be negative.', 'পরিশোধিত টাকা ঋণাত্মক হতে পারে না।') });
      } else if (b.paidParsed > b.total + 0.0001) {
        errors.push({ field: 'paid', message: L('Paid amount cannot be more than the total.', 'পরিশোধিত টাকা মোটের বেশি হতে পারে না।') });
      }
    }
    if (b.due > 0.005 && state.customerId == null) {
      errors.push({ field: 'customer', message: L('Select a customer to keep the due amount.', 'বাকি রাখতে একজন গ্রাহক নির্বাচন করুন।') });
    }
    return { b, errors };
  }

  async function submitSale() {
    if (state.submitting) return;
    const { b, errors } = validateSale();
    if (errors.length) {
      const first = errors[0];
      state.formError = first.message;
      refreshTotals({ keepError: true });
      toast(first.message, 'error');
      if (first.field === 'discount') {
        const el = page.querySelector('#pos-discount');
        if (el) el.focus();
      } else if (first.field === 'paid') {
        const el = page.querySelector('#pos-paid');
        if (el) el.focus();
      } else if (first.field === 'customer') {
        const el = page.querySelector('#pos-customer');
        if (el) { el.classList.add('is-invalid'); el.focus(); }
      }
      return;
    }
    const sel = page.querySelector('#pos-customer');
    if (sel) sel.classList.remove('is-invalid');

    const payload = {
      customer_id: state.customerId != null ? state.customerId : null,
      items: b.entries.map((e) => ({ product_id: e.id, quantity: e.quantity })),
      discount: round2(b.discount),
      paid: round2(b.paid),
      payment_method: b.effMethod,
      note: state.note.trim(),
    };

    state.submitting = true;
    state.formError = '';
    refreshTotals({ keepError: true });

    try {
      const detail = await api('sales.create', payload);
      // Reset immediately so the sale cannot be submitted twice while data refreshes.
      resetSaleForm();
      state.submitting = false;
      renderCustomerSelect();
      renderCartItems();
      syncFormInputs();
      refreshTotals();
      const inv = detail?.sale?.invoice_no;
      toast(
        inv ? L(`Sale ${inv} completed`, `বিক্রয় ${inv} সম্পন্ন হয়েছে`) : L('Sale completed', 'বিক্রয় সম্পন্ন হয়েছে'),
        'success'
      );
      openReceiptModal(detail);
      // Refresh stock & customer dues for the next sale (fire and forget after modal opens).
      const ok = await loadPosData();
      if (ok) {
        populateCategories();
        renderProductGrid();
        renderCustomerSelect();
      } else if (state.posError) {
        toast(state.posError, 'error');
      }
    } catch (err) {
      state.submitting = false;
      const msg = err?.message || L("Couldn't complete the sale.", 'বিক্রয় সম্পন্ন করা যায়নি।');
      state.formError = msg;
      refreshTotals({ keepError: true });
      toast(msg, 'error');
      // If stock changed underneath us, resync so the next attempt sees real stock.
      if (/stock/i.test(msg)) {
        const ok = await loadPosData();
        if (ok) {
          populateCategories();
          renderProductGrid();
          renderCustomerSelect();
          refreshTotals({ keepError: true });
        }
      }
    }
  }

  function openNewCustomerModal() {
    const formId = 'new-customer-form';
    let savedOk = false;
    const modal = openModal({
      title: L('New customer', 'নতুন গ্রাহক'),
      subtitle: L('Save a customer and select them for this sale.', 'গ্রাহক সংরক্ষণ করুন এবং এই বিক্রয়ের জন্য নির্বাচন করুন।'),
      size: 'sm',
      onClose: () => {
        if (savedOk) focusPosSearch();
      },
      body: `
        <form id="${formId}" class="sales-form" novalidate autocomplete="off">
          <div class="field">
            <label class="label" for="nc-name">${L('Name', 'নাম')} <span class="req">*</span></label>
            <input id="nc-name" class="input" type="text" maxlength="80" placeholder="${esc(L('Customer name', 'গ্রাহকের নাম'))}" autocomplete="off" />
          </div>
          <div class="field">
            <label class="label" for="nc-phone">${L('Phone', 'ফোন')}</label>
            <input id="nc-phone" class="input" type="tel" maxlength="24" placeholder="01XXXXXXXXX" autocomplete="off" />
          </div>
          <div class="field">
            <label class="label" for="nc-address">${L('Address', 'ঠিকানা')}</label>
            <input id="nc-address" class="input" type="text" maxlength="160" placeholder="${esc(L('Shop, area, village…', 'দোকান, এলাকা, গ্রাম…'))}" autocomplete="off" />
          </div>
          <div class="form-error" id="nc-error" role="alert" hidden></div>
        </form>`,
      footer: `
        <button type="button" class="btn btn-ghost" data-modal-close>${L('Cancel', 'বাতিল')}</button>
        <button type="submit" form="${formId}" class="btn btn-blue" data-nc-submit>${icon('check', 16)} <span>${L('Save customer', 'গ্রাহক সংরক্ষণ করুন')}</span></button>`,
    });
    const scope = modal && modal.el && modal.el.querySelector ? modal.el : document;
    const form = scope.querySelector(`#${formId}`) || document.getElementById(formId);
    if (!form) return;
    const submitBtn = scope.querySelector('[data-nc-submit]') || document.querySelector('[data-nc-submit]');
    const nameInput = form.querySelector('#nc-name');
    const phoneInput = form.querySelector('#nc-phone');
    const addressInput = form.querySelector('#nc-address');
    const errBox = form.querySelector('#nc-error');
    requestAnimationFrame(() => { if (nameInput) nameInput.focus(); });

    let saving = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (saving) return;
      const name = nameInput.value.trim();
      const phone = phoneInput.value.trim();
      const address = addressInput.value.trim();
      if (!name) {
        errBox.hidden = false;
        errBox.textContent = L('Customer name is required.', 'গ্রাহকের নাম আবশ্যক।');
        nameInput.classList.add('is-invalid');
        nameInput.focus();
        return;
      }
      errBox.hidden = true;
      errBox.textContent = '';
      nameInput.classList.remove('is-invalid');
      saving = true;
      const label = submitBtn ? submitBtn.querySelector('span') : null;
      if (submitBtn) submitBtn.disabled = true;
      if (label) label.textContent = L('Saving…', 'সংরক্ষণ হচ্ছে…');
      try {
        const saved = await api('customers.save', { name, phone, address });
        try {
          const res = await api('customers.list', { filter: 'all' });
          state.customers = Array.isArray(res?.items) ? res.items : state.customers;
        } catch (refreshErr) {
          // fall back to the saved row below
        }
        if (saved && saved.id != null) {
          if (!state.customers.some((c) => c.id === saved.id)) {
            state.customers.push({
              id: saved.id,
              name: saved.name || name,
              phone: saved.phone || phone,
              address: saved.address || address,
              due: num(saved.due),
            });
          }
          state.customerId = saved.id;
        }
        renderCustomerSelect();
        refreshTotals();
        savedOk = true;
        closeModal();
        toast(L('Customer added', 'গ্রাহক যোগ হয়েছে'), 'success');
      } catch (err) {
        saving = false;
        if (submitBtn) submitBtn.disabled = false;
        if (label) label.textContent = L('Save customer', 'গ্রাহক সংরক্ষণ করুন');
        const msg = err?.message || L("Couldn't save the customer.", 'গ্রাহক সংরক্ষণ করা যায়নি।');
        errBox.hidden = false;
        errBox.textContent = msg;
        toast(msg, 'error');
      }
    });
  }

  function goFreshPos() {
    resetSaleForm();
    state.tab = 'pos';
    if (ctx.params) ctx.params.tab = 'pos';
    syncTabs();
    renderCustomerSelect();
    renderCartItems();
    syncFormInputs();
    refreshTotals();
    syncProductCards();
    if (state.posError) {
      loadPosData().then((ok) => {
        if (ok) {
          populateCategories();
          renderProductGrid();
          renderCustomerSelect();
        }
      });
    }
    focusPosSearchSoon();
  }

  // ========================================================================
  // Receipt modal
  // ========================================================================

  function receiptPaperHtml(sale, items, shop) {
    const isVoid = sale.status === 'void';
    const subtotal = num(sale.subtotal);
    const discount = num(sale.discount);
    const total = num(sale.total);
    const paid = num(sale.paid);
    const due = num(sale.due_amount);
    const cust = sale.customer_name || L('Walk-in customer', 'সাধারণ ক্রেতা');
    const shopName = shop.shop_name || L('My Shop', 'আমার দোকান');
    const rows = items.map((it) => `
      <div class="r-item">
        <div class="r-item-main">
          <div class="r-item-name">${esc(it.product_name)}</div>
          <div class="r-item-sub">${formatQty(it.quantity)} ${esc(it.unit || '')} × ${formatMoney(it.unit_price)}</div>
        </div>
        <div class="r-item-amt">${formatMoney(it.subtotal)}</div>
      </div>`).join('');
    return `
      ${isVoid ? `<div class="receipt-void-mark" aria-hidden="true">${L('VOID', 'বাতিল')}</div>` : ''}
      <header class="r-head">
        <div class="r-logo" aria-hidden="true">${icon('shoppingBag', 22)}</div>
        <div class="r-shop">${esc(shopName)}</div>
        ${shop.shop_address ? `<div class="r-shop-meta">${esc(shop.shop_address)}</div>` : ''}
        ${shop.shop_phone ? `<div class="r-shop-meta r-shop-phone">${icon('phone', 12)} <span>${esc(shop.shop_phone)}</span></div>` : ''}
      </header>
      <div class="r-rule dashed"></div>
      <div class="r-meta">
        <div class="r-meta-row"><span>${L('Invoice', 'ইনভয়েস')}</span><b>${esc(sale.invoice_no || '—')}</b></div>
        <div class="r-meta-row"><span>${L('Date', 'তারিখ')}</span><b>${esc(formatDateTime(sale.sold_at) || '—')}</b></div>
        <div class="r-meta-row"><span>${L('Customer', 'গ্রাহক')}</span><b>${esc(cust)}${sale.customer_phone ? ` · ${esc(sale.customer_phone)}` : ''}</b></div>
        ${isVoid ? `<div class="r-meta-row r-meta-void"><span>${L('Status', 'অবস্থা')}</span><b>${L('Voided', 'বাতিল')}${sale.voided_at ? ` · ${esc(formatDateTime(sale.voided_at))}` : ''}</b></div>` : ''}
      </div>
      <div class="r-rule dashed"></div>
      <div class="r-items">
        <div class="r-items-head"><span>${L('Item', 'পণ্য')}</span><span>${L('Amount', 'টাকা')}</span></div>
        ${rows || `<div class="r-item-sub">${L('No items', 'কোনো পণ্য নেই')}</div>`}
      </div>
      <div class="r-rule dashed"></div>
      <div class="r-totals">
        <div class="r-trow"><span>${L('Subtotal', 'উপমোট')}</span><span>${formatMoney(subtotal)}</span></div>
        ${discount > 0.005 ? `<div class="r-trow"><span>${L('Discount', 'ছাড়')}</span><span>− ${formatMoney(discount)}</span></div>` : ''}
        <div class="r-trow r-grand"><span>${L('Total', 'মোট')}</span><span>${formatMoney(total)}</span></div>
        <div class="r-trow"><span>${L('Paid', 'পরিশোধিত')}</span><span>${formatMoney(paid)}</span></div>
        ${due > 0.005 ? `<div class="r-trow r-due"><span>${L('Due', 'বাকি')}</span><span>${formatMoney(due)}</span></div>` : ''}
        <div class="r-trow"><span>${L('Payment', 'পেমেন্ট')}</span><span>${esc(methodLabel(sale.payment_method))}</span></div>
      </div>
      ${sale.note ? `<div class="r-note"><b>${L('Note', 'নোট')}:</b> ${esc(sale.note)}</div>` : ''}
      <div class="r-rule solid"></div>
      <footer class="r-foot">
        <div class="r-thanks-en" lang="en">Thank you for shopping with us!</div>
        <div class="r-thanks-bn" lang="bn">ধন্যবাদ, আবার আসবেন!</div>
        <div class="r-brand" aria-hidden="true"><span></span><small>HISAB</small><span></span></div>
      </footer>`;
  }

  function openReceiptModal(detail) {
    const sale = detail?.sale || {};
    const items = Array.isArray(detail?.items) ? detail.items : [];
    const shop = detail?.shop || {};
    const saleId = sale.id;
    const inv = sale.invoice_no || '';
    const isVoid = sale.status === 'void';

    let freshOnClose = false;
    const modal = openModal({
      title: L('Sale receipt', 'বিক্রয় রিসিট'),
      subtitle: inv || '',
      size: 'lg',
      className: 'receipt-modal',
      body: `<div class="receipt-stage"><div class="receipt-paper${isVoid ? ' is-void' : ''}" id="receipt-paper" role="document" aria-label="${esc(L('Receipt preview', 'রিসিট প্রিভিউ'))}">${receiptPaperHtml(sale, items, shop)}</div></div>`,
      footer: `
        <button type="button" class="btn btn-outline" data-receipt-action="print">${icon('printer', 16)} <span>${L('Print receipt', 'রিসিট প্রিন্ট করুন')}</span></button>
        <button type="button" class="btn btn-outline" data-receipt-action="pdf">${icon('download', 16)} <span>${L('Save PDF', 'পিডিএফ সংরক্ষণ')}</span></button>
        <button type="button" class="btn btn-blue" data-receipt-action="new">${icon('plus', 16)} <span>${L('New Sale', 'নতুন বিক্রয়')}</span></button>`,
      onClose: () => {
        // Runs after ui.js restores focus, so focusing the search box here wins.
        if (freshOnClose) goFreshPos();
        else if (state.tab === 'pos') focusPosSearch();
      },
    });

    const scope = modal && modal.el && modal.el.querySelector ? modal.el : document;
    const btnPrint = scope.querySelector('[data-receipt-action="print"]');
    const btnPdf = scope.querySelector('[data-receipt-action="pdf"]');
    const btnNew = scope.querySelector('[data-receipt-action="new"]');
    let busy = false;

    const setBusy = (kind) => {
      busy = !!kind;
      if (btnPrint) {
        btnPrint.disabled = busy;
        const s = btnPrint.querySelector('span');
        if (s) s.textContent = kind === 'print' ? L('Printing…', 'প্রিন্ট হচ্ছে…') : L('Print receipt', 'রিসিট প্রিন্ট করুন');
      }
      if (btnPdf) {
        btnPdf.disabled = busy;
        const s = btnPdf.querySelector('span');
        if (s) s.textContent = kind === 'pdf' ? L('Saving…', 'সংরক্ষণ হচ্ছে…') : L('Save PDF', 'পিডিএফ সংরক্ষণ');
      }
    };

    if (btnPrint) {
      btnPrint.addEventListener('click', async () => {
        if (busy) return;
        if (saleId == null) {
          toast(L('This receipt cannot be printed.', 'এই রিসিট প্রিন্ট করা যায় না।'), 'error');
          return;
        }
        setBusy('print');
        try {
          const res = await api('sales.printReceipt', { id: saleId });
          if (res && res.canceled) toast(L('Print canceled', 'প্রিন্ট বাতিল হয়েছে'), 'info');
          else if (res && res.printed) toast(L('Receipt sent to printer', 'রিসিট প্রিন্টারে পাঠানো হয়েছে'), 'success');
          else toast(L('The receipt was not printed.', 'রিসিট প্রিন্ট হয়নি।'), 'error');
        } catch (err) {
          toast(err?.message || L("Couldn't print the receipt.", 'রিসিট প্রিন্ট করা যায়নি।'), 'error');
        } finally {
          setBusy(null);
        }
      });
    }

    if (btnPdf) {
      btnPdf.addEventListener('click', async () => {
        if (busy) return;
        if (saleId == null) {
          toast(L('This receipt cannot be saved.', 'এই রিসিট সংরক্ষণ করা যায় না।'), 'error');
          return;
        }
        setBusy('pdf');
        try {
          const res = await api('sales.saveReceiptPdf', { id: saleId });
          if (res && res.canceled) return; // user closed the save dialog — stay quiet
          if (res && res.path) toast(L(`PDF saved to ${res.path}`, `পিডিএফ সংরক্ষিত হয়েছে: ${res.path}`), 'success');
          else toast(L('The PDF was not saved.', 'পিডিএফ সংরক্ষণ হয়নি।'), 'error');
        } catch (err) {
          toast(err?.message || L("Couldn't save the PDF.", 'পিডিএফ সংরক্ষণ করা যায়নি।'), 'error');
        } finally {
          setBusy(null);
        }
      });
    }

    if (btnNew) {
      btnNew.addEventListener('click', () => {
        freshOnClose = true;
        closeModal();
      });
    }

    const paper = scope.querySelector('#receipt-paper');
    if (paper && modal && modal.body) modal.body.scrollTop = 0;
  }

  async function maybeOpenInitial() {
    if (state.openId == null) return;
    const id = state.openId;
    state.openId = null; // open at most once per navigation
    if (state.tab !== 'history') return;
    try {
      const detail = await api('sales.get', { id });
      if (state.tab === 'history') openReceiptModal(detail);
    } catch (err) {
      toast(err?.message || L("Couldn't open the invoice.", 'ইনভয়েস খোলা যায়নি।'), 'error');
    }
  }

  // ========================================================================
  // History
  // ========================================================================

  function syncHistControls() {
    page.querySelectorAll('[data-hist-range]').forEach((btn) => {
      const on = btn.dataset.histRange === state.histRange;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const s = page.querySelector('#hist-search');
    if (s && s.value !== state.histSearch) s.value = state.histSearch;
    const st = page.querySelector('#hist-status');
    if (st) st.value = state.histStatus;
  }

  function renderHistKpis() {
    const wrap = page.querySelector('#hist-kpis');
    if (!wrap) return;
    const totals = state.histData?.totals || { count: 0, total: 0, paid: 0, due: 0, voided: 0 };
    const loading = !!state.histLoading;
    const blank = loading && !state.histData;
    wrap.classList.toggle('is-loading', loading);
    const money = (v) => (blank ? '—' : formatMoney(num(v)));
    const count = (v) => (blank ? '—' : formatQty(num(v)));
    const voided = num(totals.voided);
    const due = num(totals.due);
    wrap.innerHTML = `
      <div class="stat-card hist-kpi">
        <div class="stat-icon hist-kpi-icon is-sky">${icon('wallet', 19)}</div>
        <div class="hist-kpi-body">
          <div class="stat-label">${L('Sales total', 'মোট বিক্রয়')}</div>
          <div class="stat-value">${money(totals.total)}</div>
        </div>
      </div>
      <div class="stat-card hist-kpi">
        <div class="stat-icon hist-kpi-icon is-green">${icon('banknote', 19)}</div>
        <div class="hist-kpi-body">
          <div class="stat-label">${L('Collected', 'আদায়')}</div>
          <div class="stat-value">${money(totals.paid)}</div>
        </div>
      </div>
      <div class="stat-card hist-kpi${due > 0.005 ? ' has-due' : ''}">
        <div class="stat-icon hist-kpi-icon is-amber">${icon('clock', 19)}</div>
        <div class="hist-kpi-body">
          <div class="stat-label">${L('Due', 'বাকি')}</div>
          <div class="stat-value">${money(totals.due)}</div>
        </div>
      </div>
      <div class="stat-card hist-kpi">
        <div class="stat-icon hist-kpi-icon is-dark">${icon('receipt', 19)}</div>
        <div class="hist-kpi-body">
          <div class="stat-label">${L('Invoices', 'ইনভয়েস')}</div>
          <div class="stat-value">${count(totals.count)}</div>
          <div class="hist-kpi-meta">${blank ? '&nbsp;' : (voided > 0 ? L(`${formatQty(voided)} voided`, `${formatQty(voided)}টি বাতিল`) : L('None voided', 'কোনোটি বাতিল হয়নি'))}</div>
        </div>
      </div>`;
  }

  async function loadHistory() {
    if (histTimer) {
      clearTimeout(histTimer);
      histTimer = null;
    }
    const reqId = ++state.histReq;
    state.histLoading = true;
    state.histError = null;
    renderHistKpis();
    renderHistBody();
    try {
      const payload = { range: state.histRange, status: state.histStatus };
      const q = state.histSearch.trim();
      if (q) payload.search = q;
      const res = await api('sales.list', payload);
      if (reqId !== state.histReq) return;
      state.histData = {
        items: Array.isArray(res?.items) ? res.items : [],
        totals: res?.totals || { count: 0, total: 0, paid: 0, due: 0, voided: 0 },
      };
      state.histLoading = false;
      renderHistKpis();
      renderHistBody();
    } catch (err) {
      if (reqId !== state.histReq) return;
      state.histLoading = false;
      state.histError = err?.message || L("Couldn't load sales.", 'বিক্রয় লোড করা যায়নি।');
      renderHistKpis();
      renderHistBody();
      toast(state.histError, 'error');
    }
  }

  function histEmptyActions(buttons) {
    return `<div class="hist-empty-actions">${buttons}</div>`;
  }

  function renderHistEmpty() {
    if (state.histSearch.trim() !== '' || state.histStatus !== 'all') {
      return `<div class="hist-state">${emptyState({
        icon: 'search',
        title: L('No sales match these filters', 'এই ফিল্টারে কোনো বিক্রয় মেলেনি'),
        text: L('Try a different status or search term, or reset the filters.', 'অন্য অবস্থা বা খোঁজার শব্দ চেষ্টা করুন, অথবা ফিল্টার রিসেট করুন।'),
        action: histEmptyActions(`<button type="button" class="btn btn-soft btn-sm" data-hist-clear-filters>${L('Reset filters', 'ফিল্টার রিসেট করুন')}</button>`),
      })}</div>`;
    }
    if (state.histRange !== 'all') {
      return `<div class="hist-state">${emptyState({
        icon: 'receipt',
        title: L('No sales in this period', 'এই সময়ে কোনো বিক্রয় নেই'),
        text: L('Try a wider date range, or start a new sale.', 'বড় তারিখের পরিসর দেখুন, অথবা নতুন বিক্রয় শুরু করুন।'),
        action: histEmptyActions(`<button type="button" class="btn btn-soft btn-sm" data-hist-range-all>${L('View all sales', 'সব বিক্রয় দেখুন')}</button><button type="button" class="btn btn-blue btn-sm" data-hist-new-sale>${icon('plus', 15)} ${L('New Sale', 'নতুন বিক্রয়')}</button>`),
      })}</div>`;
    }
    return `<div class="hist-state">${emptyState({
      icon: 'receipt',
      title: L('No sales yet', 'এখনও কোনো বিক্রয় হয়নি'),
      text: L('Completed sales will appear here with receipts, dues and status.', 'সম্পন্ন বিক্রয় রিসিট, বাকি ও অবস্থাসহ এখানে দেখা যাবে।'),
      action: `<button type="button" class="btn btn-blue" data-hist-new-sale>${icon('plus', 16)} ${L('New Sale', 'নতুন বিক্রয়')}</button>`,
    })}</div>`;
  }

  function histRowHtml(it) {
    const st = saleStatus(it);
    const due = num(it.due_amount);
    const isVoid = st === 'void';
    const cust = it.customer_name || L('Walk-in customer', 'সাধারণ ক্রেতা');
    const inv = it.invoice_no || '';
    return `
      <tr class="sales-row${isVoid ? ' is-void' : ''}" data-sale-id="${esc(it.id)}">
        <td>
          <div class="cell-main sales-inv">${esc(inv || '—')}</div>
          <div class="cell-sub">${esc(itemsLabel(it.items_count))}</div>
        </td>
        <td>
          <div class="cell-main sales-date">${esc(formatDate(it.sold_at) || '—')}</div>
          <div class="cell-sub">${esc(formatTime(it.sold_at) || '')}</div>
        </td>
        <td>
          <div class="cell-main sales-cust">${esc(cust)}</div>
          ${it.customer_phone ? `<div class="cell-sub">${esc(it.customer_phone)}</div>` : ''}
        </td>
        <td class="num sales-money">${formatMoney(it.total)}</td>
        <td class="num sales-money">${isVoid ? '<span class="muted">—</span>' : formatMoney(it.paid)}</td>
        <td class="num sales-money${!isVoid && due > 0.005 ? ' is-due' : ''}">${isVoid ? '<span class="muted">—</span>' : formatMoney(due)}</td>
        <td>${statusBadge(it)}</td>
        <td class="num">
          <div class="row-actions">
            <button type="button" class="icon-btn sales-act" data-hist-view="${esc(it.id)}" title="${esc(L('View receipt', 'রিসিট দেখুন'))}" aria-label="${esc(L('View receipt', 'রিসিট দেখুন'))} — ${esc(inv)}">${icon('eye', 17)}</button>
            ${isVoid ? '' : `<button type="button" class="icon-btn sales-act sales-act-danger" data-hist-void="${esc(it.id)}" title="${esc(L('Void invoice', 'ইনভয়েস বাতিল'))}" aria-label="${esc(L('Void invoice', 'ইনভয়েস বাতিল'))} — ${esc(inv)}">${icon('xCircle', 17)}</button>`}
          </div>
        </td>
      </tr>`;
  }

  function renderHistBody() {
    const wrap = page.querySelector('#hist-body');
    if (!wrap) return;
    const sub = page.querySelector('#hist-sub');
    if (state.histError) {
      if (sub) sub.textContent = L('Invoices', 'ইনভয়েস');
      wrap.innerHTML = `<div class="hist-state">${emptyState({
        icon: 'alert',
        title: L("Couldn't load sales", 'বিক্রয় লোড করা যায়নি'),
        text: state.histError,
        action: `<button type="button" class="btn btn-blue btn-sm" data-hist-retry>${icon('refresh', 15)} ${L('Try again', 'আবার চেষ্টা করুন')}</button>`,
      })}</div>`;
      return;
    }
    if (state.histLoading) {
      wrap.innerHTML = `<div class="hist-state hist-loading">${spinner(L('Loading sales…', 'বিক্রয় লোড হচ্ছে…'))}</div>`;
      return;
    }
    const items = Array.isArray(state.histData?.items) ? state.histData.items : [];
    if (sub) {
      sub.textContent = items.length
        ? L(`${formatQty(items.length)} invoices found`, `${formatQty(items.length)}টি ইনভয়েস পাওয়া গেছে`)
        : L('Every sale recorded on this computer', 'এই কম্পিউটারে সংরক্ষিত সব বিক্রয়');
    }
    if (items.length === 0) {
      wrap.innerHTML = renderHistEmpty();
      return;
    }
    wrap.innerHTML = `
      <div class="table-wrap">
        <table class="table sales-table">
          <thead>
            <tr>
              <th>${L('Invoice', 'ইনভয়েস')}</th>
              <th>${L('Date & time', 'তারিখ ও সময়')}</th>
              <th>${L('Customer', 'গ্রাহক')}</th>
              <th class="num">${L('Total', 'মোট')}</th>
              <th class="num">${L('Paid', 'পরিশোধিত')}</th>
              <th class="num">${L('Due', 'বাকি')}</th>
              <th>${L('Status', 'অবস্থা')}</th>
              <th class="num"><span class="sales-sr">${L('Actions', 'অ্যাকশন')}</span></th>
            </tr>
          </thead>
          <tbody>${items.map(histRowHtml).join('')}</tbody>
        </table>
      </div>`;
  }

  function setHistRange(range) {
    const next = HIST_RANGES.includes(range) ? range : 'all';
    if (state.histRange === next) return;
    state.histRange = next;
    syncHistControls();
    loadHistory();
  }

  function resetHistFilters() {
    state.histRange = 'all';
    state.histStatus = 'all';
    state.histSearch = '';
    syncHistControls();
    loadHistory();
  }

  function clearHistSearch() {
    if (histTimer) {
      clearTimeout(histTimer);
      histTimer = null;
    }
    state.histSearch = '';
    const input = page.querySelector('#hist-search');
    if (input) {
      input.value = '';
      input.focus({ preventScroll: true });
    }
    loadHistory();
  }

  async function viewSale(id) {
    if (state.viewingId != null) return;
    state.viewingId = id;
    const btn = page.querySelector(`[data-hist-view="${Number(id)}"]`);
    if (btn) {
      btn.disabled = true;
      btn.classList.add('is-busy');
    }
    try {
      const detail = await api('sales.get', { id });
      openReceiptModal(detail);
    } catch (err) {
      toast(err?.message || L("Couldn't load the receipt.", 'রিসিট লোড করা যায়নি।'), 'error');
    } finally {
      state.viewingId = null;
      if (btn && btn.isConnected) {
        btn.disabled = false;
        btn.classList.remove('is-busy');
      }
    }
  }

  async function voidSale(id) {
    if (state.voidingId != null) return;
    const item = (state.histData?.items || []).find((x) => x.id === id);
    const invoice = item?.invoice_no || `#${id}`;
    const ok = await confirmDialog({
      title: L('Void this invoice?', 'এই ইনভয়েসটি বাতিল করবেন?'),
      message: L(
        `Invoice <b>${esc(invoice)}</b>${item ? ` for ${formatMoney(item.total)}` : ''} will be marked as void. Its items go back into stock and any due from this sale is removed from the customer's ledger. This cannot be undone.`,
        `ইনভয়েস <b>${esc(invoice)}</b>${item ? ` (${formatMoney(item.total)})` : ''} বাতিল করা হবে। এর পণ্যগুলো আবার স্টকে ফিরে যাবে এবং এই বিক্রয়ের বাকি থাকলে গ্রাহকের খাতা থেকে বাদ যাবে। এটি আর ফিরিয়ে আনা যাবে না।`
      ),
      confirmText: L('Void invoice', 'ইনভয়েস বাতিল করুন'),
      cancelText: L('Keep invoice', 'ইনভয়েস রেখে দিন'),
      tone: 'danger',
    });
    if (!ok) return;
    state.voidingId = id;
    try {
      await api('sales.void', { id });
      toast(L(`Invoice ${invoice} voided`, `ইনভয়েস ${invoice} বাতিল হয়েছে`), 'success');
      const posRefresh = loadPosData().then((success) => {
        if (success) {
          populateCategories();
          renderCustomerSelect();
          renderProductGrid();
          refreshTotals({ keepError: true });
        }
      });
      await Promise.all([loadHistory(), posRefresh]);
    } catch (err) {
      toast(err?.message || L("Couldn't void the invoice.", 'ইনভয়েস বাতিল করা যায়নি।'), 'error');
    } finally {
      state.voidingId = null;
    }
  }

  // ========================================================================
  // Events
  // ========================================================================

  function onClick(e) {
    const raw = e.target;
    const t = raw instanceof Element ? raw : null;
    if (!t || !page.contains(t)) return;

    const tabBtn = t.closest('[data-tab]');
    if (tabBtn) {
      switchTab(tabBtn.dataset.tab);
      return;
    }

    const catBtn = t.closest('[data-cat]');
    if (catBtn) {
      const next = catBtn.dataset.cat || 'all';
      if (state.posCategory !== next) {
        state.posCategory = next;
        populateCategories();
        renderProductGrid();
      }
      return;
    }

    if (t.closest('[data-search-clear]')) {
      clearPosSearch();
      return;
    }
    if (t.closest('[data-clear-pos-filter]')) {
      clearPosFilters();
      return;
    }
    if (t.closest('[data-retry-pos]')) {
      retryPosLoad();
      return;
    }

    const card = t.closest('.product-card[data-product-id]');
    if (card) {
      if (card.disabled) return;
      const p = state.products.find((x) => x.id === Number(card.dataset.productId));
      if (p) addToCart(p, 1);
      return;
    }

    if (t.closest('[data-new-customer]')) {
      openNewCustomerModal();
      return;
    }

    const stepBtn = t.closest('[data-cart-step]');
    if (stepBtn) {
      const row = stepBtn.closest('.cart-item');
      if (row) stepQty(Number(row.dataset.cartId), Number(stepBtn.dataset.cartStep));
      return;
    }

    const removeBtn = t.closest('[data-cart-remove]');
    if (removeBtn) {
      const row = removeBtn.closest('.cart-item');
      if (row) {
        removeFromCart(Number(row.dataset.cartId));
        const search = page.querySelector('#pos-search');
        if (search) search.focus({ preventScroll: true });
      }
      return;
    }

    if (t.closest('[data-cart-clear]')) {
      confirmClearCart();
      return;
    }

    const paidChip = t.closest('[data-paid-chip]');
    if (paidChip) {
      applyPaidChip(paidChip.dataset.paidChip);
      return;
    }

    const methodBtn = t.closest('[data-method]');
    if (methodBtn) {
      state.paymentMethod = methodBtn.dataset.method || 'Cash';
      refreshTotals();
      return;
    }

    if (t.closest('[data-complete-sale]')) {
      submitSale();
      return;
    }

    // ---- History ----
    const rangeBtn = t.closest('[data-hist-range]');
    if (rangeBtn) {
      setHistRange(rangeBtn.dataset.histRange);
      return;
    }
    if (t.closest('[data-hist-range-all]')) {
      setHistRange('all');
      return;
    }
    if (t.closest('[data-hist-search-clear]')) {
      clearHistSearch();
      return;
    }
    if (t.closest('[data-hist-clear-filters]')) {
      resetHistFilters();
      return;
    }
    if (t.closest('[data-hist-new-sale]')) {
      switchTab('pos');
      return;
    }
    const viewBtn = t.closest('[data-hist-view]');
    if (viewBtn) {
      viewSale(Number(viewBtn.dataset.histView));
      return;
    }
    const voidBtn = t.closest('[data-hist-void]');
    if (voidBtn) {
      voidSale(Number(voidBtn.dataset.histVoid));
      return;
    }
    if (t.closest('[data-hist-retry]')) {
      loadHistory();
    }
  }

  function onInput(e) {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.id === 'pos-search') {
      state.posSearch = t.value;
      renderProductGrid();
      return;
    }
    if (t.id === 'hist-search') {
      state.histSearch = t.value;
      if (histTimer) clearTimeout(histTimer);
      histTimer = setTimeout(() => {
        histTimer = null;
        loadHistory();
      }, 240);
      return;
    }
    if (t.id === 'pos-discount') {
      state.discountRaw = t.value;
      state.formError = '';
      refreshTotals();
      return;
    }
    if (t.id === 'pos-paid') {
      if (state.paidMode !== 'manual') state.paidMode = 'manual';
      state.paidRaw = t.value;
      state.formError = '';
      refreshTotals();
      return;
    }
    if (t.id === 'pos-note') {
      state.note = t.value;
      return;
    }
    if (t.classList.contains('qty-input')) {
      onQtyInput(t);
    }
  }

  function onChange(e) {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.id === 'pos-customer') {
      state.customerId = t.value === '' ? null : Number(t.value);
      t.classList.remove('is-invalid');
      state.formError = '';
      renderCustomerHint();
      refreshTotals();
      return;
    }
    if (t.id === 'hist-status') {
      state.histStatus = t.value;
      loadHistory();
      return;
    }
    if (t.id === 'pos-discount') {
      const n = parseAmount(t.value);
      if (t.value.trim() === '') {
        state.discountRaw = '';
        t.value = '';
      } else if (!Number.isNaN(n) && n >= 0) {
        state.discountRaw = fmtMoneyInput(n);
        t.value = state.discountRaw;
      }
      refreshTotals();
      return;
    }
    if (t.id === 'pos-paid') {
      const b = computeBill();
      if (state.paidMode === 'full') {
        t.value = fmtMoneyInput(b.total);
        return;
      }
      const n = parseAmount(t.value);
      if (t.value.trim() === '') {
        state.paidRaw = '';
        t.value = '';
      } else if (!Number.isNaN(n) && n >= 0 && n <= b.total + 0.0001) {
        state.paidRaw = fmtMoneyInput(n);
        t.value = state.paidRaw;
      }
      refreshTotals();
      return;
    }
    if (t.classList.contains('qty-input')) {
      commitQty(t);
    }
  }

  function onKeydown(e) {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.id === 'pos-search') {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSearchEnter();
      } else if (e.key === 'Escape' && t.value) {
        e.preventDefault();
        e.stopPropagation();
        clearPosSearch();
      }
      return;
    }
    if (t.id === 'hist-search') {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (histTimer) {
          clearTimeout(histTimer);
          histTimer = null;
        }
        loadHistory();
      } else if (e.key === 'Escape' && t.value) {
        e.preventDefault();
        e.stopPropagation();
        clearHistSearch();
      }
      return;
    }
    if (t.id === 'pos-discount' || t.id === 'pos-paid') {
      if (e.key === 'Enter') {
        e.preventDefault();
        t.blur();
      }
      return;
    }
    if (t.classList.contains('qty-input')) {
      if (e.key === 'Enter') {
        e.preventDefault();
        t.blur();
      }
      return;
    }
    if (t.matches('[data-tab]') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const next = state.tab === 'pos' ? 'history' : 'pos';
      switchTab(next);
      const btn = page.querySelector(`[data-tab="${next}"]`);
      if (btn) btn.focus();
    }
  }
}
