import { api } from '../api.js';
import { icon } from '../icons.js';
import { L, formatMoney, formatQty, formatNumber, formatDate, esc } from '../i18n.js';
import { toast, openModal, closeModal, confirmDialog, alertDialog, pageHeader, emptyState, badge, spinner } from '../ui.js';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

const UNITS = ['pcs', 'kg', 'gm', 'litre', 'ml', 'packet', 'dozen', 'box', 'bottle', 'sachet', 'bundle'];

const UNIT_LABELS = {
  pcs: ['pcs', 'পিস'],
  kg: ['kg', 'কেজি'],
  gm: ['gm', 'গ্রাম'],
  litre: ['litre', 'লিটার'],
  ml: ['ml', 'মিলি'],
  packet: ['packet', 'প্যাকেট'],
  dozen: ['dozen', 'ডজন'],
  box: ['box', 'বক্স'],
  bottle: ['bottle', 'বোতল'],
  sachet: ['sachet', 'স্যাশে'],
  bundle: ['bundle', 'বান্ডেল'],
};

const STOCK_FILTERS = ['all', 'low', 'out', 'archived'];

const CHIP_DEFS = [
  { key: 'all', en: 'All', bn: 'সব' },
  { key: 'low', en: 'Low stock', bn: 'কম স্টক' },
  { key: 'out', en: 'Out of stock', bn: 'স্টক শেষ' },
  { key: 'archived', en: 'Archived', bn: 'আর্কাইভড' },
];

// [payload value, English label, Bangla label]
const STOCK_REASONS = [
  ['Purchase correction', 'Purchase correction', 'ক্রয় সংশোধন'],
  ['Damaged/spoiled', 'Damaged/spoiled', 'নষ্ট বা বাতিল'],
  ['Expired', 'Expired', 'মেয়াদোত্তীর্ণ'],
  ['Theft/loss', 'Theft/loss', 'চুরি বা হারানো'],
  ['Stock count correction', 'Stock count correction', 'স্টক গণনা সংশোধন'],
  ['Return', 'Return', 'ফেরত'],
  ['Other', 'Other', 'অন্যান্য'],
];

/* ------------------------------------------------------------------ */
/* Module-level lifecycle handles                                      */
/* ------------------------------------------------------------------ */

let pageAbort = null;
let searchTimer = null;
let renderToken = 0;

/* ------------------------------------------------------------------ */
/* Small pure helpers                                                  */
/* ------------------------------------------------------------------ */

function unitLabel(unit) {
  const key = String(unit || 'pcs');
  const pair = UNIT_LABELS[key];
  return pair ? L(pair[0], pair[1]) : key;
}

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function parseNum(value) {
  const s = String(value ?? '').trim();
  if (s === '') return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function hasTooManyDecimals(n) {
  return Math.abs(n * 1000 - Math.round(n * 1000)) > 1e-7;
}

function errMessage(err, fallback) {
  return err && err.message ? err.message : fallback;
}

function productInitial(name) {
  const chars = Array.from(String(name ?? '').trim());
  return chars.length ? chars[0].toUpperCase() : '?';
}

function defaultThreshold(ctx) {
  const raw = ctx && ctx.state && ctx.state.settings ? ctx.state.settings.low_stock_threshold : null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 5;
}

function normalizeList(data) {
  const items = Array.isArray(data && data.items) ? data.items : [];
  const s = (data && data.summary) || {};
  return {
    items,
    summary: {
      total_active: toNumber(s.total_active),
      total_archived: toNumber(s.total_archived),
      low_stock: toNumber(s.low_stock),
      out_of_stock: toNumber(s.out_of_stock),
      stock_cost_value: toNumber(s.stock_cost_value),
      stock_retail_value: toNumber(s.stock_retail_value),
    },
  };
}

function stockStatusOf(p) {
  if (!p || p.is_active === 0 || p.is_active === false || p.stock_status === 'archived') return 'archived';
  if (STOCK_FILTERS.includes(p.stock_status) && p.stock_status !== 'all') return p.stock_status;
  const stock = toNumber(p.stock);
  if (stock <= 0) return 'out';
  if (stock <= toNumber(p.low_stock_level)) return 'low';
  return 'ok';
}

/** Gross margin % on sale price (same definition as backend dashboard margin_pct). */
function marginOf(p) {
  const cost = toNumber(p && p.purchase_price);
  const sale = toNumber(p && p.sale_price);
  if (sale <= 0) return null;
  return ((sale - cost) / sale) * 100;
}

function setBtnBusy(btn, busy, busyLabel) {
  if (!btn) return;
  if (busy) {
    if (!btn.dataset.idleHtml) btn.dataset.idleHtml = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('is-busy');
    btn.setAttribute('aria-busy', 'true');
    if (busyLabel) btn.innerHTML = `<span class="prod-btn-spin" aria-hidden="true"></span><span>${esc(busyLabel)}</span>`;
  } else {
    btn.disabled = false;
    btn.classList.remove('is-busy');
    btn.removeAttribute('aria-busy');
    if (btn.dataset.idleHtml) {
      btn.innerHTML = btn.dataset.idleHtml;
      delete btn.dataset.idleHtml;
    }
  }
}

function fieldError(form, name, message) {
  const input = form.querySelector(`[data-field="${name}"]`);
  const field = input ? input.closest('.field') : form.querySelector(`.field[data-field-wrap="${name}"]`);
  const errEl = form.querySelector(`[data-err="${name}"]`);
  if (field) field.classList.toggle('has-error', Boolean(message));
  if (errEl) {
    errEl.textContent = message || '';
    errEl.classList.toggle('hidden', !message);
  }
}

function clearFieldError(form, name) {
  fieldError(form, name, '');
}

function focusField(form, name) {
  const input = form.querySelector(`[data-field="${name}"]`);
  if (input && typeof input.focus === 'function') input.focus();
}

/* ------------------------------------------------------------------ */
/* Page render                                                         */
/* ------------------------------------------------------------------ */

export async function render(root, ctx = {}) {
  if (pageAbort) {
    try { pageAbort.abort(); } catch (_) { /* ignore */ }
  }
  pageAbort = new AbortController();
  const signal = pageAbort.signal;
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  const token = ++renderToken;

  const params = ctx.params || {};
  const state = {
    search: typeof params.search === 'string' ? params.search : '',
    category_id: params.category_id !== undefined && params.category_id !== null && params.category_id !== ''
      ? String(params.category_id)
      : '',
    stock_filter: STOCK_FILTERS.includes(params.stock_filter) ? params.stock_filter : 'all',
    categories: Array.isArray(ctx.state && ctx.state.categories)
      ? ctx.state.categories.map((c) => ({ id: c.id, name: c.name }))
      : [],
    data: null,
    error: null,
  };

  let fetchSeq = 0;
  let searchTimerLocal = null;

  const current = () => token === renderToken;
  const mounted = () => token === renderToken && Boolean(root.querySelector('.prod-page'));

  function listPayload() {
    const payload = { stock_filter: state.stock_filter };
    const q = state.search.trim();
    if (q) payload.search = q;
    if (state.category_id !== '') {
      const cid = Number(state.category_id);
      if (Number.isFinite(cid)) payload.category_id = cid;
    }
    return payload;
  }

  function hasActiveFilters() {
    return state.search.trim() !== '' || state.category_id !== '' || state.stock_filter !== 'all';
  }

  /* ---------------- Initial load ---------------- */

  root.innerHTML = spinner(L('Loading products…', 'পণ্য লোড হচ্ছে…'));

  const catsPromise = api('categories.list')
    .then((list) => {
      if (!current() || !Array.isArray(list)) return;
      state.categories = list.map((c) => ({ id: c.id, name: c.name }));
      if (ctx.state) ctx.state.categories = state.categories;
    })
    .catch(() => { /* keep bootstrap categories */ });

  const listPromise = api('products.list', listPayload())
    .then((data) => {
      state.data = normalizeList(data);
      state.error = null;
    })
    .catch((err) => {
      state.error = err;
    });

  await Promise.all([catsPromise, listPromise]);
  if (!current()) return;

  /* ---------------- Shell ---------------- */

  const categoryOptionsHtml = (selectedId) => {
    const out = [`<option value="">${esc(L('All categories', 'সব ক্যাটাগরি'))}</option>`];
    for (const c of state.categories) {
      const id = String(c.id);
      out.push(`<option value="${esc(id)}"${id === String(selectedId) ? ' selected' : ''}>${esc(c.name)}</option>`);
    }
    return out.join('');
  };

  const chipCount = (key) => {
    const s = state.data ? state.data.summary : null;
    if (!s) return '—';
    if (key === 'all') return formatNumber(s.total_active, 0);
    if (key === 'low') return formatNumber(s.low_stock, 0);
    if (key === 'out') return formatNumber(s.out_of_stock, 0);
    return formatNumber(s.total_archived, 0);
  };

  const chipsHtml = () => CHIP_DEFS.map((c) => {
    const active = state.stock_filter === c.key;
    const dot = c.key === 'all' ? '' : `<span class="prod-chip-dot prod-chip-dot--${c.key}" aria-hidden="true"></span>`;
    return `<button type="button" class="chip prod-chip${active ? ' active' : ''}" data-filter="${c.key}" aria-pressed="${active ? 'true' : 'false'}">
      ${dot}<span class="prod-chip-label">${esc(L(c.en, c.bn))}</span><span class="prod-chip-count">${esc(chipCount(c.key))}</span>
    </button>`;
  }).join('');

  const headerHtml = pageHeader({
    title: L('Products', 'পণ্যস্তর'),
    subtitle: L('Manage stock, prices and categories for your shop', 'দোকানের স্টক, দাম ও ক্যাটাগরি এক জায়গায় পরিচালনা করুন'),
    actions: `
      <button type="button" class="btn btn-outline prod-export-btn" data-action="export-csv">
        ${icon('download', 17)}<span>${esc(L('Export CSV', 'CSV এক্সপোর্ট'))}</span>
      </button>
      <button type="button" class="btn btn-primary" data-action="add-product">
        ${icon('plus', 17)}<span>${esc(L('Add Product', 'পণ্য যোগ করুন'))}</span>
      </button>
    `,
  });

  root.innerHTML = `
    <div class="page prod-page">
      ${headerHtml}
      <section class="prod-kpis" id="prod-kpis" aria-label="${esc(L('Inventory summary', 'ইনভেন্টরি সারসংক্ষেপ'))}"></section>
      <section class="card card-flush prod-card" aria-label="${esc(L('Product list', 'পণ্যের তালিকা'))}">
        <div class="prod-toolbar">
          <div class="prod-search">
            <span class="prod-search-icon" aria-hidden="true">${icon('search', 18)}</span>
            <input type="text" class="input prod-search-input" id="prod-search" value="${esc(state.search)}"
              placeholder="${esc(L('Search name, SKU or category', 'নাম, SKU বা ক্যাটাগরি খুঁজুন'))}"
              aria-label="${esc(L('Search products', 'নাম, SKU বা ক্যাটাগরি দিয়ে খুঁজুন'))}"
              autocomplete="off" spellcheck="false" enterkeyhint="search">
            <button type="button" class="prod-search-clear${state.search ? '' : ' hidden'}" data-action="clear-search"
              aria-label="${esc(L('Clear search', 'খোঁজা মুছুন'))}" data-tip="${esc(L('Clear search', 'খোঁজা মুছুন'))}">${icon('close', 14)}</button>
          </div>
          <select class="select prod-cat-select" id="prod-category" aria-label="${esc(L('Filter by category', 'ক্যাটাগরি অনুযায়ী ফিল্টার'))}">
            ${categoryOptionsHtml(state.category_id)}
          </select>
          <div class="prod-chips" id="prod-chips" role="group" aria-label="${esc(L('Filter by stock status', 'স্টক অবস্থা অনুযায়ী ফিল্টার'))}">
            ${chipsHtml()}
          </div>
        </div>
        <div class="prod-table-area" id="prod-table-area">
          <div class="table-wrap prod-table-wrap" id="prod-table-wrap">
            <table class="table prod-table" aria-label="${esc(L('Products', 'পণ্যস্তর'))}">
              <thead>
                <tr>
                  <th class="prod-col-product">${esc(L('Product', 'পণ্য'))}</th>
                  <th class="prod-col-cat">${esc(L('Category', 'ক্যাটাগরি'))}</th>
                  <th class="prod-col-stock">${esc(L('Stock', 'স্টক'))}</th>
                  <th class="num prod-col-price">${esc(L('Purchase price', 'ক্রয়মূল্য'))}</th>
                  <th class="num prod-col-price">${esc(L('Sale price', 'বিক্রয়মূল্য'))}</th>
                  <th class="num prod-col-margin">${esc(L('Margin', 'মার্জিন'))}</th>
                  <th class="num prod-col-actions">${esc(L('Actions', 'কাজ'))}</th>
                </tr>
              </thead>
              <tbody id="prod-tbody"></tbody>
            </table>
          </div>
          <div class="prod-empty hidden" id="prod-empty"></div>
        </div>
        <div class="prod-foot">
          <div class="prod-foot-count" id="prod-foot-count" aria-live="polite"></div>
          <div class="prod-foot-right" id="prod-foot-right"></div>
        </div>
      </section>
    </div>
  `;

  const kpisEl = root.querySelector('#prod-kpis');
  const searchInput = root.querySelector('#prod-search');
  const searchClearBtn = root.querySelector('.prod-search-clear');
  const categorySelect = root.querySelector('#prod-category');
  const chipsEl = root.querySelector('#prod-chips');
  const tableArea = root.querySelector('#prod-table-area');
  const tableWrap = root.querySelector('#prod-table-wrap');
  const tbody = root.querySelector('#prod-tbody');
  const emptyEl = root.querySelector('#prod-empty');
  const footCountEl = root.querySelector('#prod-foot-count');
  const footRightEl = root.querySelector('#prod-foot-right');

  /* ---------------- Summary KPIs ---------------- */

  function renderKpis() {
    const s = state.data ? state.data.summary : null;
    const dash = '—';
    const archived = s ? s.total_archived : 0;
    const cost = s ? s.stock_cost_value : 0;
    const retail = s ? s.stock_retail_value : 0;
    const low = s ? s.low_stock : 0;
    const out = s ? s.out_of_stock : 0;
    const issues = s ? low + out : null;
    const potential = retail - cost;

    let lowTone = 'amber';
    let lowIcon = 'alert';
    if (s) {
      if (issues === 0) { lowTone = 'green'; lowIcon = 'checkCircle'; }
      else if (low === 0 && out > 0) { lowTone = 'red'; lowIcon = 'alert'; }
    }

    let lowMeta;
    if (!s) {
      lowMeta = `<span class="prod-kpi-meta-muted">${esc(L('Stock alerts', 'স্টক সতর্কতা'))}</span>`;
    } else if (issues === 0) {
      lowMeta = `<span class="prod-kpi-ok">${icon('check', 13)}<span>${esc(L('All items are in stock', 'সব পণ্য স্টকে আছে'))}</span></span>`;
    } else {
      lowMeta = `<span class="prod-meta-item"><i class="prod-dot prod-dot--amber" aria-hidden="true"></i>${esc(L(`${formatNumber(low, 0)} low`, `${formatNumber(low, 0)} টি কম`))}</span>`
        + `<span class="prod-meta-sep">·</span>`
        + `<span class="prod-meta-item"><i class="prod-dot prod-dot--red" aria-hidden="true"></i>${esc(L(`${formatNumber(out, 0)} out of stock`, `${formatNumber(out, 0)} টি স্টক শেষ`))}</span>`;
    }

    const retailMeta = !s
      ? `<span class="prod-kpi-meta-muted">${esc(L('At sale price', 'বিক্রয়মূল্য অনুযায়ী'))}</span>`
      : `<span class="${potential > 0 ? 'prod-kpi-pos' : potential < 0 ? 'prod-kpi-neg' : 'prod-kpi-meta-muted'}">${esc(L(`Potential margin ${formatMoney(potential)}`, `সম্ভাব্য মুনাফা ${formatMoney(potential)}`))}</span>`;

    const cards = [
      {
        tone: 'sky', iconName: 'box', label: L('Active products', 'সক্রিয় পণ্য'),
        value: s ? formatNumber(s.total_active, 0) : dash,
        meta: s
          ? `<span class="prod-kpi-meta-muted">${esc(L(`${formatNumber(archived, 0)} archived`, `${formatNumber(archived, 0)} টি আর্কাইভড`))}</span>`
          : `<span class="prod-kpi-meta-muted">${esc(L('In your catalog', 'আপনার তালিকায়'))}</span>`,
      },
      {
        tone: 'ink', iconName: 'banknote', label: L('Stock cost value', 'স্টকের ক্রয়মূল্য'),
        value: s ? formatMoney(cost) : dash,
        meta: `<span class="prod-kpi-meta-muted">${esc(L('At purchase price', 'ক্রয়মূল্য অনুযায়ী'))}</span>`,
      },
      {
        tone: 'green', iconName: 'tag', label: L('Retail value', 'খুচরা বিক্রয়মূল্য'),
        value: s ? formatMoney(retail) : dash, meta: retailMeta,
      },
      {
        tone: lowTone, iconName: lowIcon, label: L('Low stock', 'কম স্টক'),
        value: s ? formatNumber(issues, 0) : dash, meta: lowMeta,
      },
    ];

    kpisEl.innerHTML = cards.map((c) => `
      <article class="prod-kpi prod-kpi--${c.tone}">
        <div class="prod-kpi-top">
          <span class="prod-kpi-icon" aria-hidden="true">${icon(c.iconName, 20)}</span>
          <span class="prod-kpi-label">${esc(c.label)}</span>
        </div>
        <div class="prod-kpi-value">${esc(c.value)}</div>
        <div class="prod-kpi-meta">${c.meta}</div>
      </article>`).join('');
  }

  /* ---------------- Table rows ---------------- */

  function marginHtml(p) {
    const m = marginOf(p);
    if (m === null || !Number.isFinite(m)) return '<span class="prod-margin is-zero">—</span>';
    const dec = Math.abs(m - Math.round(m)) < 0.05 ? 0 : 1;
    const cls = m > 0 ? 'is-pos' : m < 0 ? 'is-neg' : 'is-zero';
    const ic = m > 0 ? icon('trendUp', 13) : '';
    return `<span class="prod-margin ${cls}">${ic}<span>${esc(formatNumber(m, dec))}%</span></span>`;
  }

  function productRowHtml(p) {
    const status = stockStatusOf(p);
    const archived = status === 'archived';
    const unit = unitLabel(p.unit);
    const name = String(p.name ?? '');
    const sku = p.sku ? String(p.sku) : '';
    const stock = toNumber(p.stock);
    const cat = p.category_name ? String(p.category_name) : '';
    const uncategorized = L('Uncategorized', 'ক্যাটাগরি নেই');
    const id = esc(String(p.id));

    let stockBadge = '';
    if (status === 'low') {
      const tip = L(`Low stock: at or below ${formatQty(toNumber(p.low_stock_level))} ${unit}`, `কম স্টক: ${formatQty(toNumber(p.low_stock_level))} ${unit} বা তার নিচে`);
      stockBadge = `<span class="prod-badge-tip" data-tip="${esc(tip)}">${badge(L('Low stock', 'কম স্টক'), 'warning')}</span>`;
    } else if (status === 'out') {
      stockBadge = badge(L('Out of stock', 'স্টক শেষ'), 'danger');
    } else if (archived) {
      stockBadge = badge(L('Archived', 'আর্কাইভড'), 'muted');
    }

    const act = (action, ic, label, extra = '') =>
      `<button type="button" class="prod-act${extra}" data-row-action="${action}" data-id="${id}" aria-label="${esc(label)}" data-tip="${esc(label)}">${icon(ic, 17)}</button>`;

    const actions = archived
      ? act('restore', 'restore', L('Restore product', 'পণ্য ফিরিয়ে আনুন'), ' prod-act--restore')
        + act('edit', 'edit', L('Edit product', 'পণ্য সম্পাদনা করুন'))
      : act('adjust', 'sliders', L('Adjust stock', 'স্টক সমন্বয়'))
        + act('edit', 'edit', L('Edit product', 'পণ্য সম্পাদনা করুন'))
        + act('archive', 'archive', L('Archive product', 'পণ্য আর্কাইভ করুন'), ' prod-act--danger');

    const dot = status === 'low' || status === 'out'
      ? `<span class="prod-thumb-dot prod-thumb-dot--${status}"></span>`
      : '';

    return `<tr class="prod-row${archived ? ' prod-row--archived' : ''}" data-id="${id}">
      <td class="prod-col-product">
        <div class="prod-prod">
          <span class="prod-thumb" aria-hidden="true">${esc(productInitial(name))}${dot}</span>
          <div class="prod-prod-text">
            <div class="prod-name" title="${esc(name)}">${esc(name)}</div>
            ${sku ? `<div class="prod-sku prod-mono" title="${esc(sku)}">${esc(sku)}</div>` : ''}
          </div>
        </div>
      </td>
      <td class="prod-col-cat">
        <span class="prod-cat-pill${cat ? '' : ' is-empty'}" title="${esc(cat || uncategorized)}">${esc(cat || uncategorized)}</span>
      </td>
      <td class="prod-col-stock">
        <div class="stock-cell stock-cell--${status}">
          <div class="stock-line"><span class="stock-num">${esc(formatQty(stock))}</span><span class="stock-unit">${esc(unit)}</span></div>
          ${stockBadge ? `<div class="prod-stock-badges">${stockBadge}</div>` : ''}
        </div>
      </td>
      <td class="num prod-col-price"><span class="prod-price">${esc(formatMoney(toNumber(p.purchase_price)))}</span></td>
      <td class="num prod-col-price"><span class="prod-price prod-price--sale">${esc(formatMoney(toNumber(p.sale_price)))}</span></td>
      <td class="num prod-col-margin">${marginHtml(p)}</td>
      <td class="num prod-col-actions"><div class="row-actions prod-row-actions">${actions}</div></td>
    </tr>`;
  }

  /* ---------------- Empty / footer ---------------- */

  function emptyActionBtn(label, action, cls, ic) {
    return `<button type="button" class="${cls}" data-action="${action}">${ic ? icon(ic, 17) : ''}<span>${esc(label)}</span></button>`;
  }

  function emptyHtml() {
    if (state.error && !state.data) {
      return emptyState({
        icon: 'alert',
        title: L('Could not load products', 'পণ্য লোড করা যায়নি'),
        text: errMessage(state.error, L('Something went wrong. Please try again.', 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।')),
        action: emptyActionBtn(L('Try again', 'আবার চেষ্টা করুন'), 'retry', 'btn btn-outline', 'refresh'),
      });
    }

    const s = state.data ? state.data.summary : { total_active: 0, total_archived: 0 };
    const q = state.search.trim();
    const showAllBtn = () => emptyActionBtn(L('Show all products', 'সব পণ্য দেখুন'), 'clear-filters', 'btn btn-outline');

    if (s.total_active === 0 && s.total_archived === 0 && !q && state.category_id === '' && state.stock_filter === 'all') {
      return emptyState({
        icon: 'box',
        title: L('No products yet', 'এখনো কোনো পণ্য নেই'),
        text: L('Add your first product to start tracking stock, prices and sales.', 'স্টক, দাম ও বিক্রয়ের হিসাব শুরু করতে প্রথম পণ্যটি যোগ করুন।'),
        action: emptyActionBtn(L('Add Product', 'পণ্য যোগ করুন'), 'add-product', 'btn btn-primary', 'plus'),
      });
    }

    if (state.stock_filter === 'archived') {
      return emptyState({
        icon: 'archive',
        title: L('No archived products', 'কোনো আর্কাইভড পণ্য নেই'),
        text: (q || state.category_id !== '')
          ? L('Nothing matches your search in archived products.', 'আর্কাইভড পণ্যে আপনার খোঁজার সাথে কিছু মেলেনি।')
          : L('Products you archive will appear here. You can restore them anytime.', 'আর্কাইভ করা পণ্য এখানে দেখা যাবে। যেকোনো সময় ফিরিয়ে আনতে পারবেন।'),
        action: showAllBtn(),
      });
    }

    if (state.stock_filter === 'low') {
      return emptyState({
        icon: 'checkCircle',
        title: L('No low stock products', 'কম স্টকের পণ্য নেই'),
        text: L('No matching products are at or below their low-stock level right now.', 'বর্তমান ফিল্টারে কোনো পণ্যের স্টক কম সীমার নিচে নেই।'),
        action: showAllBtn(),
      });
    }

    if (state.stock_filter === 'out') {
      return emptyState({
        icon: 'checkCircle',
        title: L('Nothing is out of stock', 'কোনো পণ্যের স্টক শেষ হয়নি'),
        text: L('Every matching product has stock available.', 'মিলে যাওয়া সব পণ্যই স্টকে আছে।'),
        action: showAllBtn(),
      });
    }

    if (!q && state.category_id === '' && state.stock_filter === 'all') {
      return emptyState({
        icon: 'archive',
        title: L('No active products', 'কোনো সক্রিয় পণ্য নেই'),
        text: L('All of your products are archived. Restore one, or view your archived products.', 'আপনার সব পণ্য আর্কাইভ করা আছে। একটি ফিরিয়ে আনুন অথবা আর্কাইভড পণ্য দেখুন।'),
        action: emptyActionBtn(L('View archived', 'আর্কাইভড দেখুন'), 'view-archived', 'btn btn-outline', 'archive'),
      });
    }

    return emptyState({
      icon: 'search',
      title: L('No matching products', 'মেলে এমন পণ্য পাওয়া যায়নি'),
      text: L('Try a different search term or clear the filters to see all products.', 'অন্য কিছু দিয়ে খুঁজুন বা ফিল্টার মুছে সব পণ্য দেখুন।'),
      action: emptyActionBtn(L('Clear filters', 'ফিল্টার মুছুন'), 'clear-filters', 'btn btn-outline', 'close'),
    });
  }

  function renderFooter(count) {
    const n = toNumber(count, 0);
    footCountEl.innerHTML = `<span class="prod-foot-dot" aria-hidden="true"></span><span>${esc(L(
      `Showing ${formatNumber(n, 0)} ${n === 1 ? 'product' : 'products'}`,
      `মোট ${formatNumber(n, 0)} টি পণ্য দেখানো হচ্ছে`,
    ))}</span>`;
    footRightEl.innerHTML = hasActiveFilters()
      ? `<button type="button" class="prod-link-btn" data-action="clear-filters">${icon('close', 13)}<span>${esc(L('Clear filters', 'ফিল্টার মুছুন'))}</span></button>`
      : '';
  }

  /* ---------------- Data rendering / loading ---------------- */

  function renderTable() {
    const items = state.data ? state.data.items : [];
    if (!items.length) {
      tbody.innerHTML = '';
      tableWrap.classList.add('hidden');
      emptyEl.classList.remove('hidden');
      emptyEl.innerHTML = emptyHtml();
    } else {
      emptyEl.classList.add('hidden');
      emptyEl.innerHTML = '';
      tableWrap.classList.remove('hidden');
      tbody.innerHTML = items.map(productRowHtml).join('');
    }
    renderFooter(items.length);
  }

  function syncChips() {
    if (!chipsEl) return;
    chipsEl.querySelectorAll('[data-filter]').forEach((chip) => {
      const key = chip.getAttribute('data-filter');
      const active = key === state.stock_filter;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
      const countEl = chip.querySelector('.prod-chip-count');
      if (countEl) countEl.textContent = chipCount(key);
    });
  }

  function renderData() {
    renderKpis();
    syncChips();
    renderTable();
  }

  function setLoading(on) {
    if (!tableArea) return;
    tableArea.classList.toggle('is-loading', Boolean(on));
    tableArea.setAttribute('aria-busy', on ? 'true' : 'false');
  }

  async function loadList() {
    if (!mounted()) return;
    const seq = ++fetchSeq;
    setLoading(true);
    try {
      const data = await api('products.list', listPayload());
      if (seq !== fetchSeq || !mounted()) return;
      state.data = normalizeList(data);
      state.error = null;
      renderData();
    } catch (err) {
      if (seq !== fetchSeq || !mounted()) return;
      state.error = err;
      toast(errMessage(err, L('Could not load products.', 'পণ্য লোড করা যায়নি।')), 'error');
      if (!state.data) renderTable();
    } finally {
      if (seq === fetchSeq && mounted()) setLoading(false);
    }
  }

  async function refreshCategories() {
    try {
      const list = await api('categories.list');
      if (!current() || !Array.isArray(list)) return;
      state.categories = list.map((c) => ({ id: c.id, name: c.name }));
      if (ctx.state) ctx.state.categories = state.categories;
      if (state.category_id !== '' && !state.categories.some((c) => String(c.id) === state.category_id)) {
        state.category_id = '';
      }
      if (categorySelect && mounted()) categorySelect.innerHTML = categoryOptionsHtml(state.category_id);
    } catch (_) { /* non-fatal: keep current categories */ }
  }

  async function refreshAfterMutation({ withCategories = false } = {}) {
    if (withCategories) await refreshCategories();
    await loadList();
  }

  /* ---------------- Filter state helpers ---------------- */

  function syncSearchUi() {
    if (searchClearBtn) searchClearBtn.classList.toggle('hidden', state.search === '');
  }

  function clearSearchTimer() {
    if (searchTimerLocal) {
      clearTimeout(searchTimerLocal);
      if (searchTimer === searchTimerLocal) searchTimer = null;
      searchTimerLocal = null;
    }
  }

  function applyStockFilter(filter) {
    if (!STOCK_FILTERS.includes(filter) || state.stock_filter === filter) return;
    clearSearchTimer();
    state.stock_filter = filter;
    syncChips();
    loadList();
  }

  function clearAllFilters() {
    clearSearchTimer();
    state.search = '';
    state.category_id = '';
    state.stock_filter = 'all';
    if (searchInput) searchInput.value = '';
    if (categorySelect) categorySelect.value = '';
    syncSearchUi();
    syncChips();
    loadList();
  }

  /* ---------------- Product add / edit modal ---------------- */

  function unitOptionsHtml(selected) {
    const sel = String(selected || 'pcs');
    return UNITS.map((u) => `<option value="${esc(u)}"${u === sel ? ' selected' : ''}>${esc(unitLabel(u))}</option>`).join('');
  }

  function marginPreviewHtml(purchaseRaw, saleRaw) {
    const neutral = (text) => `<span class="prod-mp-dot" aria-hidden="true"></span><span>${esc(text)}</span>`;
    const purchase = parseNum(purchaseRaw);
    const sale = parseNum(saleRaw);
    if (Number.isNaN(purchase) || Number.isNaN(sale) || purchase < 0 || sale < 0) {
      return neutral(L('Enter purchase and sale price to see profit and margin.', 'মুনাফা ও মার্জিন দেখতে ক্রয় ও বিক্রয়মূল্য লিখুন।'));
    }
    const profit = sale - purchase;
    if (profit === 0) return neutral(L('No profit or loss at these prices.', 'এই দামে কোনো লাভ বা ক্ষতি নেই।'));
    const pct = sale > 0 ? (profit / sale) * 100 : NaN;
    const pctText = Number.isFinite(pct)
      ? `${formatNumber(pct, Math.abs(pct - Math.round(pct)) < 0.05 ? 0 : 1)}%`
      : '';
    const pctSuffix = pctText ? ` (${pctText})` : '';
    const marginText = pctText ? ` · ${L('Margin', 'মার্জিন')} ${pctText}` : '';
    if (profit > 0) {
      return `<span class="prod-mp-dot is-pos" aria-hidden="true"></span><span class="is-pos">${esc(L(`Profit per unit ${formatMoney(profit)}${marginText}`, `প্রতি এককে মুনাফা ${formatMoney(profit)}${marginText}`))}</span>`;
    }
    return `<span class="prod-mp-dot is-neg" aria-hidden="true"></span><span class="is-neg">${esc(L(`Selling below cost: loss of ${formatMoney(Math.abs(profit))} per unit${pctSuffix}`, `ক্রয়মূল্যের নিচে বিক্রি: প্রতি এককে ${formatMoney(Math.abs(profit))} ক্ষতি${pctSuffix}`))}</span>`;
  }

  function openProductModal(product = null) {
    const editing = Boolean(product);
    const threshold = editing ? toNumber(product.low_stock_level, 5) : defaultThreshold(ctx);
    const initialCategory = editing && product.category_id !== null && product.category_id !== undefined ? String(product.category_id) : '';
    const catOptions = [`<option value="">${esc(L('Uncategorized', 'ক্যাটাগরি নেই'))}</option>`]
      .concat(state.categories.map((c) => {
        const id = String(c.id);
        return `<option value="${esc(id)}"${id === initialCategory ? ' selected' : ''}>${esc(c.name)}</option>`;
      })).join('');

    const stockBlock = editing
      ? `<div class="prod-stock-info span-2">
          <span class="prod-stock-info-icon" aria-hidden="true">${icon('info', 17)}</span>
          <div>
            <div class="prod-stock-info-main">${esc(L('Current stock', 'বর্তমান স্টক'))}: <strong>${esc(formatQty(toNumber(product.stock)))} ${esc(unitLabel(product.unit))}</strong></div>
            <div class="prod-stock-info-sub">${esc(L('Use Adjust stock to change stock.', 'স্টক পরিবর্তন করতে “স্টক সমন্বয়” ব্যবহার করুন।'))}</div>
          </div>
        </div>`
      : `<div class="field span-2">
          <div class="prod-label-row">
            <label class="label" for="pf-stock">${esc(L('Opening stock', 'প্রারম্ভিক স্টক'))} <span class="prod-opt">${esc(L('(optional)', '(ঐচ্ছিক)'))}</span></label>
          </div>
          <input class="input prod-num-input" id="pf-stock" data-field="stock" type="number" inputmode="decimal" step="0.001" min="0" placeholder="0" autocomplete="off">
          <div class="hint">${esc(L('Opening stock is recorded as a stock movement.', 'প্রারম্ভিক স্টক একটি স্টক মুভমেন্ট হিসেবে সংরক্ষিত হবে।'))}</div>
          <div class="form-error hidden" data-err="stock" role="alert"></div>
        </div>`;

    const body = `
      <form id="product-form" class="prod-form" novalidate autocomplete="off">
        <div class="form-grid prod-form-grid">
          <div class="field span-2">
            <div class="prod-label-row">
              <label class="label" for="pf-name">${esc(L('Product name', 'পণ্যের নাম'))} <span class="prod-req" aria-hidden="true">*</span></label>
            </div>
            <input class="input" id="pf-name" data-field="name" type="text" maxlength="120" placeholder="${esc(L('e.g. Sugar 1 kg', 'যেমন: চিনি ১ কেজি'))}" value="${esc(editing ? product.name : '')}">
            <div class="form-error hidden" data-err="name" role="alert"></div>
          </div>

          <div class="field">
            <div class="prod-label-row">
              <label class="label" for="pf-sku">${esc(L('SKU / barcode', 'SKU / বারকোড'))} <span class="prod-opt">${esc(L('(optional)', '(ঐচ্ছিক)'))}</span></label>
            </div>
            <input class="input prod-mono" id="pf-sku" data-field="sku" type="text" maxlength="60" placeholder="${esc(L('e.g. SGR-01', 'যেমন: SGR-01'))}" value="${esc(editing && product.sku ? product.sku : '')}">
            <div class="form-error hidden" data-err="sku" role="alert"></div>
          </div>

          <div class="field">
            <div class="prod-label-row">
              <label class="label" for="pf-category">${esc(L('Category', 'ক্যাটাগরি'))}</label>
              <button type="button" class="prod-link-btn" data-action="toggle-newcat" aria-expanded="false">
                ${icon('plus', 13)}<span>${esc(L('New category', 'নতুন ক্যাটাগরি'))}</span>
              </button>
            </div>
            <select class="select" id="pf-category" data-field="category_id">${catOptions}</select>
            <div class="prod-newcat hidden" id="pf-newcat">
              <input class="input" id="pf-newcat-name" type="text" maxlength="60" placeholder="${esc(L('New category name', 'নতুন ক্যাটাগরির নাম'))}" aria-label="${esc(L('New category name', 'নতুন ক্যাটাগরির নাম'))}">
              <button type="button" class="btn btn-sm btn-blue prod-newcat-add" data-action="add-category">${esc(L('Add', 'যোগ করুন'))}</button>
              <button type="button" class="prod-act" data-action="cancel-newcat" aria-label="${esc(L('Cancel new category', 'নতুন ক্যাটাগরি বাতিল'))}">${icon('close', 15)}</button>
            </div>
            <div class="form-error hidden" data-err="category_id" role="alert"></div>
          </div>

          <div class="field">
            <div class="prod-label-row">
              <label class="label" for="pf-unit">${esc(L('Unit', 'একক'))}</label>
            </div>
            <select class="select" id="pf-unit" data-field="unit">${unitOptionsHtml(editing ? product.unit : 'pcs')}</select>
          </div>

          <div class="field">
            <div class="prod-label-row">
              <label class="label" for="pf-low">${esc(L('Low stock alert level', 'কম স্টকের সতর্কতা মাত্রা'))}</label>
            </div>
            <input class="input prod-num-input" id="pf-low" data-field="low_stock_level" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(String(threshold))}" autocomplete="off">
            <div class="hint">${esc(L('Alert when stock falls to this level.', 'স্টক এই মাত্রায় নামলে সতর্ক করা হবে।'))}</div>
            <div class="form-error hidden" data-err="low_stock_level" role="alert"></div>
          </div>

          <div class="field">
            <div class="prod-label-row">
              <label class="label" for="pf-purchase">${esc(L('Purchase price', 'ক্রয়মূল্য'))} <span class="prod-req" aria-hidden="true">*</span></label>
            </div>
            <div class="prod-money">
              <span class="prod-money-cur" aria-hidden="true">৳</span>
              <input class="input prod-num-input" id="pf-purchase" data-field="purchase_price" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" value="${esc(editing ? String(toNumber(product.purchase_price)) : '')}" autocomplete="off">
            </div>
            <div class="form-error hidden" data-err="purchase_price" role="alert"></div>
          </div>

          <div class="field">
            <div class="prod-label-row">
              <label class="label" for="pf-sale">${esc(L('Sale price', 'বিক্রয়মূল্য'))} <span class="prod-req" aria-hidden="true">*</span></label>
            </div>
            <div class="prod-money">
              <span class="prod-money-cur" aria-hidden="true">৳</span>
              <input class="input prod-num-input" id="pf-sale" data-field="sale_price" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" value="${esc(editing ? String(toNumber(product.sale_price)) : '')}" autocomplete="off">
            </div>
            <div class="form-error hidden" data-err="sale_price" role="alert"></div>
          </div>

          <div class="span-2 prod-margin-preview" id="pf-margin-preview" aria-live="polite"></div>

          ${stockBlock}
        </div>
      </form>`;

    const footer = `
      <button type="button" class="btn btn-outline" data-modal-close>${esc(L('Cancel', 'বাতিল'))}</button>
      <button type="submit" form="product-form" class="btn btn-primary" id="pf-save">
        ${icon('check', 17)}<span>${esc(editing ? L('Save changes', 'পরিবর্তন সংরক্ষণ') : L('Save product', 'পণ্য সংরক্ষণ'))}</span>
      </button>`;

    const modal = openModal({
      title: editing ? L('Edit product', 'পণ্য সম্পাদনা করুন') : L('Add product', 'নতুন পণ্য যোগ করুন'),
      subtitle: editing
        ? L('Update product details, prices and stock alert level.', 'পণ্যের তথ্য, দাম ও স্টক সতর্কতার মাত্রা হালনাগাদ করুন।')
        : L('Add a new item to your shop inventory.', 'দোকানের স্টকে নতুন পণ্য যোগ করুন।'),
      size: 'lg',
      className: 'prod-modal',
      body,
      footer,
    });

    const scope = modal.el.querySelector('.modal') || modal.el;
    const form = scope.querySelector('#product-form');
    const saveBtn = scope.querySelector('#pf-save');
    const nameInput = form.querySelector('#pf-name');
    const skuInput = form.querySelector('#pf-sku');
    const categorySel = form.querySelector('#pf-category');
    const unitSel = form.querySelector('#pf-unit');
    const lowInput = form.querySelector('#pf-low');
    const purchaseInput = form.querySelector('#pf-purchase');
    const saleInput = form.querySelector('#pf-sale');
    const stockInput = form.querySelector('#pf-stock');
    const marginPreview = form.querySelector('#pf-margin-preview');
    const newCatRow = form.querySelector('#pf-newcat');
    const newCatInput = form.querySelector('#pf-newcat-name');
    const newCatAddBtn = form.querySelector('[data-action="add-category"]');
    const newCatToggle = form.querySelector('[data-action="toggle-newcat"]');
    let saving = false;

    const updateMargin = () => {
      marginPreview.innerHTML = marginPreviewHtml(purchaseInput.value, saleInput.value);
    };
    updateMargin();
    purchaseInput.addEventListener('input', () => { clearFieldError(form, 'purchase_price'); updateMargin(); });
    saleInput.addEventListener('input', () => { clearFieldError(form, 'sale_price'); updateMargin(); });
    nameInput.addEventListener('input', () => clearFieldError(form, 'name'));
    lowInput.addEventListener('input', () => clearFieldError(form, 'low_stock_level'));
    if (stockInput) stockInput.addEventListener('input', () => clearFieldError(form, 'stock'));

    const setNewCatOpen = (open) => {
      newCatRow.classList.toggle('hidden', !open);
      newCatToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        newCatInput.value = '';
        clearFieldError(form, 'category_id');
        setTimeout(() => { if (newCatInput.isConnected) newCatInput.focus(); }, 30);
      }
    };
    newCatToggle.addEventListener('click', () => setNewCatOpen(newCatRow.classList.contains('hidden')));
    form.querySelector('[data-action="cancel-newcat"]').addEventListener('click', () => setNewCatOpen(false));

    async function addCategory() {
      const name = newCatInput.value.trim();
      if (!name) {
        fieldError(form, 'category_id', L('Enter a category name.', 'ক্যাটাগরির নাম লিখুন।'));
        newCatInput.focus();
        return;
      }
      if (newCatAddBtn.disabled) return;
      setBtnBusy(newCatAddBtn, true, L('Adding…', 'যোগ হচ্ছে…'));
      try {
        const created = await api('categories.create', { name });
        if (!created || created.id === undefined) throw new Error(L('Could not add category.', 'ক্যাটাগরি যোগ করা যায়নি।'));
        if (!state.categories.some((c) => String(c.id) === String(created.id))) {
          state.categories.push({ id: created.id, name: created.name || name });
        }
        if (ctx.state) ctx.state.categories = state.categories;
        const opt = document.createElement('option');
        opt.value = String(created.id);
        opt.textContent = created.name || name;
        categorySel.appendChild(opt);
        categorySel.value = String(created.id);
        clearFieldError(form, 'category_id');
        setNewCatOpen(false);
        toast(L(`Category “${created.name || name}” added`, `“${created.name || name}” ক্যাটাগরি যোগ হয়েছে`), 'success');
      } catch (err) {
        const msg = errMessage(err, L('Could not add category.', 'ক্যাটাগরি যোগ করা যায়নি।'));
        fieldError(form, 'category_id', msg);
        toast(msg, 'error');
      } finally {
        setBtnBusy(newCatAddBtn, false);
      }
    }

    newCatAddBtn.addEventListener('click', addCategory);
    newCatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCategory();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setNewCatOpen(false);
        newCatToggle.focus();
      }
    });
    newCatInput.addEventListener('input', () => clearFieldError(form, 'category_id'));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (saving) return;

      ['name', 'purchase_price', 'sale_price', 'low_stock_level', 'stock', 'category_id', 'sku'].forEach((n) => clearFieldError(form, n));

      const name = nameInput.value.trim();
      const purchase = parseNum(purchaseInput.value);
      const sale = parseNum(saleInput.value);
      const low = parseNum(lowInput.value);
      const openingStock = editing ? toNumber(product.stock) : parseNum(stockInput.value === '' ? '0' : stockInput.value);

      let firstBad = null;
      const fail = (field, message) => {
        fieldError(form, field, message);
        if (!firstBad) firstBad = field;
      };

      if (!name) fail('name', L('Product name is required.', 'পণ্যের নাম আবশ্যক।'));
      if (Number.isNaN(purchase) || purchase < 0) fail('purchase_price', L('Enter a valid purchase price (0 or more).', 'সঠিক ক্রয়মূল্য লিখুন (০ বা তার বেশি)।'));
      if (Number.isNaN(sale) || sale < 0) fail('sale_price', L('Enter a valid sale price (0 or more).', 'সঠিক বিক্রয়মূল্য লিখুন (০ বা তার বেশি)।'));
      if (Number.isNaN(low) || low < 0) fail('low_stock_level', L('Low stock level must be 0 or more.', 'কম স্টকের মাত্রা ০ বা তার বেশি হতে হবে।'));
      if (Number.isNaN(openingStock) || openingStock < 0) fail('stock', L('Opening stock must be 0 or more.', 'প্রারম্ভিক স্টক ০ বা তার বেশি হতে হবে।'));

      if (firstBad) {
        focusField(form, firstBad);
        return;
      }

      const payload = {
        name,
        sku: skuInput.value.trim() || null,
        category_id: categorySel.value === '' ? null : Number(categorySel.value),
        purchase_price: round2(purchase),
        sale_price: round2(sale),
        stock: editing ? toNumber(product.stock) : round3(openingStock),
        low_stock_level: round3(low),
        unit: unitSel.value || 'pcs',
      };
      if (editing) payload.id = product.id;

      saving = true;
      setBtnBusy(saveBtn, true, L('Saving…', 'সংরক্ষণ হচ্ছে…'));
      try {
        await api('products.save', payload);
        closeModal();
        toast(
          editing ? L('Product updated successfully', 'পণ্য সফলভাবে হালনাগাদ হয়েছে') : L('Product added successfully', 'পণ্য সফলভাবে যোগ হয়েছে'),
          'success',
        );
        await refreshAfterMutation({ withCategories: true });
      } catch (err) {
        toast(errMessage(err, L('Could not save product.', 'পণ্য সংরক্ষণ করা যায়নি।')), 'error');
        saving = false;
        setBtnBusy(saveBtn, false);
      }
    });

    setTimeout(() => { if (nameInput.isConnected) nameInput.focus(); }, 40);
  }

  /* ---------------- Adjust stock modal ---------------- */

  function openAdjustModal(product) {
    const unit = unitLabel(product.unit);
    const current = toNumber(product.stock);
    const productName = String(product.name ?? '');
    const reasons = STOCK_REASONS
      .map(([value, en, bn]) => `<option value="${esc(value)}">${esc(L(en, bn))}</option>`)
      .join('');

    const body = `
      <form id="adjust-form" class="prod-form prod-adjust-form" novalidate autocomplete="off">
        <div class="prod-adjust-prod">
          <span class="prod-thumb" aria-hidden="true">${esc(productInitial(productName))}</span>
          <div class="prod-adjust-prod-text">
            <div class="prod-adjust-name" title="${esc(productName)}">${esc(productName)}</div>
            <div class="prod-adjust-cur">${esc(L('Current stock', 'বর্তমান স্টক'))}: <strong>${esc(formatQty(current))} ${esc(unit)}</strong></div>
          </div>
        </div>

        <div class="field">
          <div class="prod-label-row"><span class="label">${esc(L('Adjustment type', 'সমন্বয়ের ধরন'))}</span></div>
          <div class="segmented prod-adjust-seg" role="group" aria-label="${esc(L('Adjustment type', 'সমন্বয়ের ধরন'))}">
            <button type="button" class="seg-btn active" data-adjust-type="add" aria-pressed="true">${icon('plus', 15)}<span>${esc(L('Add stock', 'স্টক যোগ'))}</span></button>
            <button type="button" class="seg-btn" data-adjust-type="remove" aria-pressed="false">${icon('minus', 15)}<span>${esc(L('Remove stock', 'স্টক কমানো'))}</span></button>
          </div>
        </div>

        <div class="field">
          <div class="prod-label-row">
            <label class="label" for="af-qty">${esc(L('Quantity', 'পরিমাণ'))} <span class="prod-opt">(${esc(unit)})</span></label>
          </div>
          <input class="input prod-num-input" id="af-qty" data-field="qty" type="number" inputmode="decimal" step="0.001" min="0" placeholder="0" autocomplete="off">
          <div class="hint">${esc(L('Use up to 3 decimal places (e.g. 1.5 kg).', 'সর্বোচ্চ ৩ দশমিক স্থান ব্যবহার করুন (যেমন ১.৫ কেজি)।'))}</div>
          <div class="form-error hidden" data-err="qty" role="alert"></div>
        </div>

        <div class="form-grid prod-adjust-grid">
          <div class="field">
            <div class="prod-label-row"><label class="label" for="af-reason">${esc(L('Reason', 'কারণ'))}</label></div>
            <select class="select" id="af-reason" data-field="reason">${reasons}</select>
          </div>
          <div class="field">
            <div class="prod-label-row">
              <label class="label" for="af-note">${esc(L('Note', 'নোট'))} <span class="prod-opt">${esc(L('(optional)', '(ঐচ্ছিক)'))}</span></label>
            </div>
            <input class="input" id="af-note" data-field="note" type="text" maxlength="140" placeholder="${esc(L('Add details', 'বিস্তারিত লিখুন'))}">
          </div>
        </div>

        <div class="prod-stock-preview" id="af-preview" aria-live="polite"></div>
      </form>`;

    const footer = `
      <button type="button" class="btn btn-outline" data-modal-close>${esc(L('Cancel', 'বাতিল'))}</button>
      <button type="submit" form="adjust-form" class="btn btn-primary" id="af-save">
        ${icon('check', 17)}<span>${esc(L('Update stock', 'স্টক হালনাগাদ করুন'))}</span>
      </button>`;

    const modal = openModal({
      title: L('Adjust stock', 'স্টক সমন্বয়'),
      subtitle: L('Add or remove stock and record why it changed.', 'স্টক যোগ বা কমানো এবং তার কারণ লিখে রাখুন।'),
      size: 'md',
      className: 'prod-modal',
      body,
      footer,
    });

    const scope = modal.el.querySelector('.modal') || modal.el;
    const form = scope.querySelector('#adjust-form');
    const saveBtn = scope.querySelector('#af-save');
    const qtyInput = form.querySelector('#af-qty');
    const reasonSel = form.querySelector('#af-reason');
    const noteInput = form.querySelector('#af-note');
    const previewEl = form.querySelector('#af-preview');
    const typeBtns = Array.from(scope.querySelectorAll('[data-adjust-type]'));
    let mode = 'add';
    let saving = false;

    function computePreview() {
      const raw = qtyInput.value;
      const qty = parseNum(raw);
      const valid = !Number.isNaN(qty) && qty > 0;
      let newStock = current;
      let negative = false;
      let tooMany = false;
      if (valid) {
        tooMany = hasTooManyDecimals(qty);
        const delta = round3(qty);
        newStock = round3(mode === 'add' ? current + delta : current - delta);
        negative = newStock < -1e-9;
      }
      return { qty, valid, newStock, negative, tooMany };
    }

    function renderPreview() {
      const p = computePreview();
      const u = esc(unit);
      const label = esc(L('New stock', 'নতুন স্টক'));
      if (!p.valid) {
        previewEl.classList.remove('is-negative');
        previewEl.innerHTML = `<div class="prod-preview-main"><span class="prod-preview-label">${label}</span><span class="prod-preview-val">${esc(formatQty(current))} <small>${u}</small></span></div>
          <div class="prod-preview-sub">${esc(L('Enter a quantity to preview the new stock.', 'নতুন স্টক দেখতে পরিমাণ লিখুন।'))}</div>`;
        return;
      }
      if (p.negative) {
        previewEl.classList.add('is-negative');
        previewEl.innerHTML = `<div class="prod-preview-main"><span class="prod-preview-label">${label}</span><span class="prod-preview-val">−${esc(formatQty(Math.abs(p.newStock)))} <small>${u}</small></span></div>
          <div class="prod-preview-sub">${esc(L(`Cannot remove more than the current stock (${formatQty(current)} ${unit}).`, `বর্তমান স্টকের (${formatQty(current)} ${unit}) বেশি কমানো যাবে না।`))}</div>`;
        return;
      }
      const diff = round3(p.newStock - current);
      const deltaHtml = diff === 0
        ? ''
        : `<span class="prod-preview-delta ${diff > 0 ? 'is-plus' : 'is-minus'}">${esc((diff > 0 ? '+' : '−') + formatQty(Math.abs(diff)) + ' ' + unit)}</span>`;
      previewEl.classList.remove('is-negative');
      previewEl.innerHTML = `<div class="prod-preview-main"><span class="prod-preview-label">${label}</span><span class="prod-preview-val">${esc(formatQty(p.newStock))} <small>${u}</small></span></div>
        <div class="prod-preview-sub"><span>${esc(L('Current', 'বর্তমান'))}: ${esc(formatQty(current))} ${u}</span>${deltaHtml}</div>`;
    }

    function setMode(next) {
      mode = next === 'remove' ? 'remove' : 'add';
      typeBtns.forEach((b) => {
        const on = b.getAttribute('data-adjust-type') === mode;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      clearFieldError(form, 'qty');
      renderPreview();
    }

    typeBtns.forEach((b) => b.addEventListener('click', () => setMode(b.getAttribute('data-adjust-type'))));
    qtyInput.addEventListener('input', () => { clearFieldError(form, 'qty'); renderPreview(); });
    renderPreview();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (saving) return;
      clearFieldError(form, 'qty');
      const p = computePreview();
      let msg = '';
      if (!p.valid) msg = L('Enter a quantity greater than 0.', '০ এর বেশি পরিমাণ লিখুন।');
      else if (p.tooMany) msg = L('Use at most 3 decimal places.', 'সর্বোচ্চ ৩ দশমিক স্থান ব্যবহার করুন।');
      else if (p.negative) {
        msg = L(`Only ${formatQty(current)} ${unit} in stock. You cannot remove that much.`, `স্টকে মাত্র ${formatQty(current)} ${unit} আছে। এর বেশি কমানো যাবে না।`);
      }
      if (msg) {
        fieldError(form, 'qty', msg);
        renderPreview();
        qtyInput.focus();
        return;
      }

      const qty = round3(p.qty);
      const reason = reasonSel.value || 'Other';
      const extra = noteInput.value.trim();
      const note = reason + (extra ? ` — ${extra}` : '');
      const change = mode === 'add' ? qty : -qty;

      saving = true;
      setBtnBusy(saveBtn, true, L('Updating…', 'হালনাগাদ হচ্ছে…'));
      try {
        const updated = await api('products.adjustStock', { id: product.id, change, note });
        const newStock = updated && Number.isFinite(Number(updated.stock)) ? Number(updated.stock) : p.newStock;
        closeModal();
        toast(L(`Stock updated — new stock: ${formatQty(newStock)} ${unit}`, `স্টক হালনাগাদ হয়েছে — নতুন স্টক: ${formatQty(newStock)} ${unit}`), 'success');
        await refreshAfterMutation();
      } catch (err) {
        toast(errMessage(err, L('Could not adjust stock.', 'স্টক সমন্বয় করা যায়নি।')), 'error');
        saving = false;
        setBtnBusy(saveBtn, false);
      }
    });

    setTimeout(() => { if (qtyInput.isConnected) qtyInput.focus(); }, 40);
  }

  /* ---------------- Archive / restore ---------------- */

  async function archiveProduct(product) {
    const name = String(product.name ?? '');
    const ok = await confirmDialog({
      title: L('Archive product?', 'পণ্য আর্কাইভ করবেন?'),
      message: L(
        `Archive <strong>${esc(name)}</strong>? It will be hidden from billing and the product list. Past sales and purchases are kept unchanged.`,
        `<strong>${esc(name)}</strong> আর্কাইভ করবেন? এটি বিক্রয় ও পণ্যের তালিকা থেকে লুকিয়ে যাবে। আগের বিক্রয় ও ক্রয়ের হিসাব অপরিবর্তিত থাকবে।`,
      ),
      confirmText: L('Archive product', 'পণ্য আর্কাইভ করুন'),
      cancelText: L('Cancel', 'বাতিল'),
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api('products.archive', { id: product.id });
      toast(L(`“${name}” archived`, `“${name}” আর্কাইভ করা হয়েছে`), 'success');
      await refreshAfterMutation();
    } catch (err) {
      toast(errMessage(err, L('Could not archive product.', 'পণ্য আর্কাইভ করা যায়নি।')), 'error');
    }
  }

  async function restoreProduct(product) {
    const name = String(product.name ?? '');
    const ok = await confirmDialog({
      title: L('Restore product?', 'পণ্য ফিরিয়ে আনবেন?'),
      message: L(
        `Restore <strong>${esc(name)}</strong>? It will be available again in billing and the product list.`,
        `<strong>${esc(name)}</strong> ফিরিয়ে আনবেন? এটি আবার বিক্রয় ও পণ্যের তালিকায় দেখা যাবে।`,
      ),
      confirmText: L('Restore product', 'পণ্য ফিরিয়ে আনুন'),
      cancelText: L('Cancel', 'বাতিল'),
      tone: 'primary',
    });
    if (!ok) return;
    try {
      await api('products.restore', { id: product.id });
      toast(L(`“${name}” restored`, `“${name}” ফিরিয়ে আনা হয়েছে`), 'success');
      await refreshAfterMutation();
    } catch (err) {
      toast(errMessage(err, L('Could not restore product.', 'পণ্য ফিরিয়ে আনা যায়নি।')), 'error');
    }
  }

  /* ---------------- Export CSV ---------------- */

  async function handleExport() {
    const btn = root.querySelector('[data-action="export-csv"]');
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    btn.classList.add('is-busy');
    try {
      const filters = { stock_filter: state.stock_filter };
      const q = state.search.trim();
      if (q) filters.search = q;
      if (state.category_id !== '') {
        const cid = Number(state.category_id);
        if (Number.isFinite(cid)) filters.category_id = cid;
      }
      const res = await api('exports.csv', { type: 'products', filters });
      if (!res || res.canceled) return;
      if (res.path) {
        toast(L(`CSV saved to ${res.path}`, `CSV সংরক্ষিত হয়েছে: ${res.path}`), 'success');
      }
    } catch (err) {
      toast(errMessage(err, L('Could not export CSV.', 'CSV এক্সপোর্ট করা যায়নি।')), 'error');
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.classList.remove('is-busy');
      }
    }
  }

  /* ---------------- Event handlers ---------------- */

  function findProduct(id) {
    const items = state.data ? state.data.items : [];
    return items.find((p) => String(p.id) === String(id)) || null;
  }

  function onClick(e) {
    if (!mounted()) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    const actionEl = target.closest('[data-action]');
    if (actionEl && root.contains(actionEl)) {
      const action = actionEl.getAttribute('data-action');
      if (action === 'export-csv') { e.preventDefault(); handleExport(); return; }
      if (action === 'add-product') { e.preventDefault(); openProductModal(null); return; }
      if (action === 'clear-search') {
        e.preventDefault();
        clearSearchTimer();
        state.search = '';
        searchInput.value = '';
        syncSearchUi();
        loadList();
        searchInput.focus();
        return;
      }
      if (action === 'clear-filters') { e.preventDefault(); clearAllFilters(); return; }
      if (action === 'view-archived') { e.preventDefault(); applyStockFilter('archived'); return; }
      if (action === 'retry') { e.preventDefault(); loadList(); return; }
    }

    const chip = target.closest('[data-filter]');
    if (chip && chipsEl.contains(chip)) {
      applyStockFilter(chip.getAttribute('data-filter'));
      return;
    }

    const rowBtn = target.closest('[data-row-action]');
    if (rowBtn && tbody.contains(rowBtn)) {
      const product = findProduct(rowBtn.getAttribute('data-id'));
      if (!product) return;
      const rowAction = rowBtn.getAttribute('data-row-action');
      if (rowAction === 'adjust') openAdjustModal(product);
      else if (rowAction === 'edit') openProductModal(product);
      else if (rowAction === 'archive') archiveProduct(product);
      else if (rowAction === 'restore') restoreProduct(product);
    }
  }

  function onInput(e) {
    if (!mounted() || e.target !== searchInput) return;
    state.search = searchInput.value;
    syncSearchUi();
    clearSearchTimer();
    searchTimerLocal = setTimeout(() => {
      searchTimerLocal = null;
      if (searchTimer === searchTimerLocal) searchTimer = null;
      if (mounted()) loadList();
    }, 200);
    searchTimer = searchTimerLocal;
  }

  function onChange(e) {
    if (!mounted() || e.target !== categorySelect) return;
    clearSearchTimer();
    state.category_id = categorySelect.value;
    loadList();
  }

  function onKeydown(e) {
    if (!mounted() || e.target !== searchInput) return;
    if (e.key === 'Escape' && searchInput.value !== '') {
      e.preventDefault();
      clearSearchTimer();
      state.search = '';
      searchInput.value = '';
      syncSearchUi();
      loadList();
    }
  }

  root.addEventListener('click', onClick, { signal });
  root.addEventListener('input', onInput, { signal });
  root.addEventListener('change', onChange, { signal });
  root.addEventListener('keydown', onKeydown, { signal });

  /* ---------------- First paint ---------------- */

  renderData();
  if (state.error) {
    toast(errMessage(state.error, L('Could not load products.', 'পণ্য লোড করা যায়নি।')), 'error');
  }
}
