// HISAB — Expenses page: summary KPIs, filters, records table, add/edit/delete, CSV export.

import { api } from '../api.js';
import { icon } from '../icons.js';
import { L, formatMoney, formatNumber, formatDate, formatDateTime, relativeTime, todayStr, esc, setLang } from '../i18n.js';
import { toast, openModal, closeModal, confirmDialog, alertDialog, pageHeader, emptyState, badge, spinner } from '../ui.js';

const RANGES = [
  { key: 'this_month', en: 'This month', bn: 'এই মাস' },
  { key: 'last_month', en: 'Last month', bn: 'গত মাস' },
  { key: 'this_year', en: 'This year', bn: 'এই বছর' },
  { key: 'all', en: 'All', bn: 'সব' },
];

const BASE_CATEGORIES = ['Rent', 'Utilities', 'Transport', 'Salary', 'Packaging', 'Maintenance', 'Tea & Food', 'Other'];

const CAT_BN = {
  Rent: 'ভাড়া',
  Utilities: 'ইউটিলিটি',
  Transport: 'পরিবহন',
  Salary: 'বেতন',
  Packaging: 'প্যাকেজিং',
  Maintenance: 'রক্ষণাবেক্ষণ',
  'Tea & Food': 'চা ও খাবার',
  Other: 'অন্যান্য',
};

const METHODS = [
  { key: 'Cash', en: 'Cash', bn: 'ক্যাশ', icon: 'banknote' },
  { key: 'bKash', en: 'bKash', bn: 'বিকাশ', icon: 'phone' },
  { key: 'Nagad', en: 'Nagad', bn: 'নগদ', icon: 'phone' },
  { key: 'Bank', en: 'Bank', bn: 'ব্যাংক', icon: 'creditCard' },
];
const METHOD_KEYS = METHODS.map((m) => m.key);

const EN_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const BN_WEEKDAYS = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

/* Module state survives rerenders (e.g. language toggle); a new ctx.params.search starts a fresh search view. */
let state = null;
let cancelPrev = null;

function freshState(range, search) {
  return {
    range: range || 'this_month',
    category: 'all',
    search: search || '',
    data: null,
    emptyKind: null,
    allCount: 0,
    lastParamSearch: search || '',
  };
}

/* ------------------------------------------------------------------ Helpers */

function catLabel(cat) {
  const key = String(cat ?? '');
  return L(key, CAT_BN[key] || key);
}

function methodMeta(key) {
  return METHODS.find((m) => m.key === key) || { key, en: String(key ?? ''), bn: String(key ?? ''), icon: 'banknote' };
}

function toAsciiDigits(value) {
  return String(value ?? '').replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
}

/** Accepts "1,250.50", "১২৫০", "৳ 500" … returns a rounded number or NaN. */
function parseAmount(raw) {
  const normalized = toAsciiDigits(raw).replace(/[,\s৳]/g, '');
  if (!normalized || !/^\d+(\.\d+)?$/.test(normalized)) return NaN;
  const n = Number(normalized);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100) / 100;
}

function isValidDateStr(value) {
  const m = String(value ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2000 || y > 2100) return false;
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
}

function weekdayLabel(dateStr) {
  const m = String(dateStr ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return '';
  const idx = d.getDay();
  return L(EN_WEEKDAYS[idx], BN_WEEKDAYS[idx]);
}

function errMessage(err, fallback) {
  const msg = err && err.message ? String(err.message).trim() : '';
  return msg || fallback;
}

function plainMessage(text) {
  return String(text ?? '').replace(/[<>]/g, '').trim();
}

function setBtnBusy(btn, busy, busyLabel) {
  if (!btn) return;
  btn.disabled = Boolean(busy);
  btn.classList.toggle('is-busy', Boolean(busy));
  if (busy) btn.setAttribute('aria-busy', 'true');
  else btn.removeAttribute('aria-busy');
  const label = btn.querySelector('[data-btn-label]');
  if (!label) return;
  if (busy) {
    if (!label.dataset.idleLabel) label.dataset.idleLabel = label.textContent;
    if (busyLabel) label.textContent = busyLabel;
  } else if (label.dataset.idleLabel) {
    label.textContent = label.dataset.idleLabel;
    delete label.dataset.idleLabel;
  }
}

/* ------------------------------------------------------------------- Render */

export async function render(root, ctx) {
  if (cancelPrev) {
    try { cancelPrev(); } catch { /* ignore */ }
    cancelPrev = null;
  }

  const params = ctx && ctx.params && typeof ctx.params === 'object' ? ctx.params : {};
  const paramSearch = params.search !== undefined && params.search !== null ? String(params.search).trim() : '';
  if (!state) {
    // A seeded search (e.g. from the global search palette) looks across all periods so the hit is visible.
    state = freshState(paramSearch ? 'all' : 'this_month', paramSearch);
  } else if (paramSearch && paramSearch !== state.lastParamSearch) {
    state.range = 'all';
    state.category = 'all';
    state.search = paramSearch;
    state.emptyKind = null;
    state.lastParamSearch = paramSearch;
  } else if (!paramSearch && state.lastParamSearch) {
    state = freshState('this_month', '');
  }

  let searchTimer = null;
  let loadSeq = 0;
  let loadData = state.data || null;
  let exporting = false;
  let modalSubmitting = false;
  const deleting = new Set();

  cancelPrev = () => {
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
  };

  const headerHtml = pageHeader({
    title: L('Expenses', 'খরচ'),
    subtitle: L('Track every taka that leaves your shop', 'দোকান থেকে বের হওয়া প্রতিটি টাকার হিসাব রাখুন'),
    actions: `
      <button type="button" class="btn btn-outline exp-export-btn" data-exp-export>
        ${icon('download', 17)}<span data-btn-label>${esc(L('Export CSV', 'CSV এক্সপোর্ট'))}</span>
      </button>
      <button type="button" class="btn btn-primary" data-exp-add>
        ${icon('plus', 17)}<span>${esc(L('Add Expense', 'খরচ যোগ করুন'))}</span>
      </button>
    `,
  });

  const rangeButtons = RANGES.map((r) => {
    const active = state.range === r.key;
    return `<button type="button" class="seg-btn${active ? ' active' : ''}" data-range="${r.key}" aria-pressed="${active ? 'true' : 'false'}">${esc(L(r.en, r.bn))}</button>`;
  }).join('');

  root.innerHTML = `
    <div class="page exp-page">
      ${headerHtml}
      <section class="kpi-grid exp-kpis" id="exp-kpis" aria-label="${esc(L('Expense summary', 'খরচের সারসংক্ষেপ'))}"></section>
      <section class="card card-flush exp-card" id="exp-card" aria-label="${esc(L('Expense records', 'খরচের তালিকা'))}">
        <div class="exp-head">
          <div class="exp-head-text">
            <h2 class="card-title">${esc(L('Expense records', 'খরচের তালিকা'))}</h2>
            <p class="card-sub" id="exp-sub">${esc(L('Loading…', 'লোড হচ্ছে…'))}</p>
          </div>
          <div class="segmented exp-range" id="exp-range" role="group" aria-label="${esc(L('Date range', 'সময়সীমা'))}">
            ${rangeButtons}
          </div>
        </div>
        <div class="exp-toolbar">
          <div class="search-box exp-search">
            <span class="exp-search-icon" aria-hidden="true">${icon('search', 18)}</span>
            <input type="text" id="exp-search" class="exp-search-input" value="${esc(state.search)}"
              placeholder="${esc(L('Search expense descriptions…', 'খরচের বিবরণ খুঁজুন…'))}"
              aria-label="${esc(L('Search expenses by description', 'বিবরণ দিয়ে খরচ খুঁজুন'))}"
              autocomplete="off" spellcheck="false" enterkeyhint="search">
            <button type="button" class="exp-search-clear${state.search ? '' : ' hidden'}" id="exp-search-clear"
              aria-label="${esc(L('Clear search', 'খোঁজা মুছুন'))}" title="${esc(L('Clear search', 'খোঁজা মুছুন'))}">${icon('close', 14)}</button>
          </div>
          <div class="exp-filter">
            <span class="exp-filter-icon" aria-hidden="true">${icon('filter', 16)}</span>
            <select id="exp-cat" class="select exp-cat-select" aria-label="${esc(L('Filter by category', 'ক্যাটাগরি অনুযায়ী ফিল্টার'))}">
              ${categoryOptionsHtml(state.category, true, null)}
            </select>
          </div>
          <button type="button" class="btn btn-ghost btn-sm exp-reset" id="exp-reset">
            ${icon('refresh', 16)}<span>${esc(L('Reset', 'রিসেট'))}</span>
          </button>
        </div>
        <div class="exp-table-area" id="exp-table-area"></div>
      </section>
    </div>
  `;

  const page = root.querySelector('.exp-page');
  const kpisEl = root.querySelector('#exp-kpis');
  const subEl = root.querySelector('#exp-sub');
  const cardEl = root.querySelector('#exp-card');
  const rangeEl = root.querySelector('#exp-range');
  const searchInput = root.querySelector('#exp-search');
  const searchClearBtn = root.querySelector('#exp-search-clear');
  const catSelect = root.querySelector('#exp-cat');
  const resetBtn = root.querySelector('#exp-reset');
  const tableArea = root.querySelector('#exp-table-area');
  const exportBtn = page.querySelector('[data-exp-export]');

  /* -------------------------------------------------------- Data & options */

  function buildFilters() {
    const filters = { range: state.range };
    if (state.category !== 'all') filters.category = state.category;
    const q = state.search.trim();
    if (q) filters.search = q;
    return filters;
  }

  function allCategories(extra) {
    const set = new Set(BASE_CATEGORIES);
    const byCat = loadData && loadData.summary && Array.isArray(loadData.summary.by_category) ? loadData.summary.by_category : [];
    for (const row of byCat) {
      if (row && row.category) set.add(String(row.category));
    }
    const items = loadData && Array.isArray(loadData.items) ? loadData.items : [];
    for (const it of items) {
      if (it && it.category) set.add(String(it.category));
    }
    if (state.category !== 'all') set.add(String(state.category));
    if (extra) set.add(String(extra));
    const extras = [...set].filter((c) => !BASE_CATEGORIES.includes(c)).sort((a, b) => a.localeCompare(b));
    return [...BASE_CATEGORIES, ...extras];
  }

  function categoryOptionsHtml(selected, includeAll, extra) {
    const opts = [];
    if (includeAll) {
      opts.push(`<option value="all"${selected === 'all' ? ' selected' : ''}>${esc(L('All categories', 'সব ক্যাটাগরি'))}</option>`);
    }
    for (const c of allCategories(extra)) {
      opts.push(`<option value="${esc(c)}"${c === selected ? ' selected' : ''}>${esc(catLabel(c))}</option>`);
    }
    return opts.join('');
  }

  let catSig = '';
  function syncCategoryOptions() {
    const html = categoryOptionsHtml(state.category, true, null);
    if (html !== catSig) {
      catSig = html;
      catSelect.innerHTML = html;
    }
    if (catSelect.value !== state.category) catSelect.value = state.category;
  }

  function syncRangeButtons() {
    rangeEl.querySelectorAll('.seg-btn').forEach((btn) => {
      const active = btn.getAttribute('data-range') === state.range;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncReset() {
    const active = state.range !== 'this_month' || state.category !== 'all' || state.search.trim() !== '';
    if (resetBtn) resetBtn.disabled = !active;
    if (searchClearBtn) searchClearBtn.classList.toggle('hidden', state.search === '');
    if (catSelect.value !== state.category) catSelect.value = state.category;
  }

  function topCategoryInfo() {
    const summary = loadData && loadData.summary ? loadData.summary : null;
    if (!summary) return null;
    const rows = Array.isArray(summary.by_category) ? summary.by_category : [];
    let best = null;
    for (const row of rows) {
      const total = Number(row && row.total) || 0;
      if (!row || !row.category || total <= 0) continue;
      if (!best || total > best.total) best = { category: String(row.category), total };
    }
    if (!best) return null;
    const filtered = Number(summary.total_filtered) || 0;
    const pct = filtered > 0 ? Math.max(0, Math.min(100, Math.round((best.total / filtered) * 100))) : 0;
    return { ...best, pct };
  }

  /* ---------------------------------------------------------------- KPIs */

  function paintKpis() {
    const summary = loadData && loadData.summary ? loadData.summary : null;
    const dash = '—';
    const todayNum = summary ? Number(summary.today) || 0 : 0;
    const monthNum = summary ? Number(summary.this_month) || 0 : 0;
    const filteredNum = summary ? Number(summary.total_filtered) || 0 : 0;
    const countNum = summary ? Number(summary.count_filtered) || 0 : 0;
    const top = topCategoryInfo();
    const countText = formatNumber(countNum, 0);
    const filteredMeta = summary
      ? esc(L(
        `${countText} ${countNum === 1 ? 'entry' : 'entries'} in this view`,
        `এই তালিকায় ${countText}টি এন্ট্রি`,
      ))
      : esc(L('Matching your filters', 'ফিল্টার অনুযায়ী'));
    const topMeta = top
      ? `${esc(formatMoney(top.total))} · ${esc(L(
        `${formatNumber(top.pct, 0)}% of filtered total`,
        `ফিল্টার করা মোটের ${formatNumber(top.pct, 0)}%`,
      ))}`
      : esc(L('No expenses in this view', 'এই তালিকায় কোনো খরচ নেই'));

    kpisEl.innerHTML = `
      <article class="stat-card exp-kpi exp-kpi-today">
        <div class="exp-kpi-head">
          <span class="stat-label">${esc(L('Today', 'আজ'))}</span>
          <span class="stat-icon exp-kpi-icon exp-kpi-icon-warm" aria-hidden="true">${icon('receipt', 19)}</span>
        </div>
        <div class="stat-value exp-kpi-value">${summary ? formatMoney(todayNum) : dash}</div>
        <div class="stat-meta exp-kpi-meta">${esc(formatDate(todayStr(), false))} · ${esc(L('spent today', 'আজকের খরচ'))}</div>
      </article>
      <article class="stat-card exp-kpi exp-kpi-feature">
        <span class="exp-kpi-orb" aria-hidden="true"></span>
        <div class="exp-kpi-head">
          <span class="stat-label exp-kpi-label-light">${esc(L('This month', 'এই মাস'))}</span>
          <span class="stat-icon exp-kpi-icon exp-kpi-icon-glass" aria-hidden="true">${icon('calendar', 19)}</span>
        </div>
        <div class="stat-value exp-kpi-value exp-kpi-value-light">${summary ? formatMoney(monthNum) : dash}</div>
        <div class="stat-meta exp-kpi-meta exp-kpi-meta-light">${esc(L('Everything spent so far this month', 'এ মাসে এখন পর্যন্ত সব খরচ'))}</div>
      </article>
      <article class="stat-card exp-kpi">
        <div class="exp-kpi-head">
          <span class="stat-label">${esc(L('Filtered total', 'ফিল্টার করা মোট'))}</span>
          <span class="stat-icon exp-kpi-icon" aria-hidden="true">${icon('filter', 19)}</span>
        </div>
        <div class="stat-value exp-kpi-value">${summary ? formatMoney(filteredNum) : dash}</div>
        <div class="stat-meta exp-kpi-meta">${filteredMeta}</div>
      </article>
      <article class="stat-card exp-kpi exp-kpi-largest">
        <div class="exp-kpi-head">
          <span class="stat-label">${esc(L('Largest category', 'সবচেয়ে বেশি খরচ'))}</span>
          <span class="stat-icon exp-kpi-icon exp-kpi-icon-amber" aria-hidden="true">${icon('trendUp', 19)}</span>
        </div>
        <div class="stat-value exp-kpi-value exp-kpi-cat"${top ? ` title="${esc(catLabel(top.category))}"` : ''}>${top ? esc(catLabel(top.category)) : dash}</div>
        <div class="stat-meta exp-kpi-meta">${topMeta}</div>
        ${top ? `<div class="exp-share" aria-hidden="true"><span style="width:${top.pct}%"></span></div>` : ''}
      </article>
    `;
  }

  /* --------------------------------------------------------------- Table */

  function emptyMarkup() {
    if (state.emptyKind === 'none') {
      return emptyState({
        icon: 'wallet',
        title: L('No expenses yet', 'এখনও কোনো খরচ নেই'),
        text: L(
          'Record rent, bills, transport, salaries and more to see exactly where your money goes.',
          'ভাড়া, বিল, পরিবহন, বেতনসহ সব খরচ লিখে রাখুন — টাকা কোথায় যাচ্ছে স্পষ্ট দেখতে পাবেন।',
        ),
        action: `<button type="button" class="btn btn-primary" data-exp-add>${icon('plus', 17)}<span>${esc(L('Add Expense', 'খরচ যোগ করুন'))}</span></button>`,
      });
    }
    if (state.emptyKind === 'other-period') {
      const n = formatNumber(state.allCount, 0);
      return emptyState({
        icon: 'calendar',
        title: L('No expenses this month', 'এই মাসে কোনো খরচ নেই'),
        text: L(
          `You have ${n} ${state.allCount === 1 ? 'expense' : 'expenses'} in other periods.`,
          `অন্য সময়ে আপনার ${n}টি খরচ আছে।`,
        ),
        action: `<div class="exp-empty-actions">
          <button type="button" class="btn btn-primary" data-exp-view-all>${icon('wallet', 17)}<span>${esc(L('View all expenses', 'সব খরচ দেখুন'))}</span></button>
          <button type="button" class="btn btn-outline" data-exp-add>${icon('plus', 17)}<span>${esc(L('Add Expense', 'খরচ যোগ করুন'))}</span></button>
        </div>`,
      });
    }
    return emptyState({
      icon: 'search',
      title: L('No expenses match your filters', 'ফিল্টারে কোনো খরচ মেলেনি'),
      text: L('Try a different date range, category or search term.', 'অন্য সময়সীমা, ক্যাটাগরি বা শব্দ দিয়ে খুঁজে দেখুন।'),
      action: `<button type="button" class="btn btn-outline" data-exp-reset>${icon('refresh', 17)}<span>${esc(L('Reset filters', 'ফিল্টার রিসেট'))}</span></button>`,
    });
  }

  function rowHtml(item, topCategoryName) {
    const id = Number(item.id);
    const amount = Number(item.amount) || 0;
    const cat = String(item.category ?? '');
    const isTop = Boolean(topCategoryName) && cat === topCategoryName;
    const method = methodMeta(String(item.method ?? ''));
    const dateStr = String(item.expense_date ?? '');
    const wd = weekdayLabel(dateStr);
    const added = item.created_at ? relativeTime(item.created_at) : '';
    const desc = String(item.description ?? '');
    return `
      <tr data-row-id="${esc(id)}">
        <td class="exp-col-date">
          <div class="exp-date-main">${esc(formatDate(dateStr))}</div>
          ${wd ? `<div class="cell-sub exp-date-sub">${esc(wd)}</div>` : ''}
        </td>
        <td class="exp-col-cat">${badge(catLabel(cat), isTop ? 'blue' : 'muted')}</td>
        <td class="exp-col-desc">
          <div class="cell-main exp-desc">${esc(desc)}</div>
          ${added ? `<div class="cell-sub exp-desc-sub">${icon('clock', 12)}<span>${esc(L('Added', 'যোগ হয়েছে'))} · ${esc(added)}</span></div>` : ''}
        </td>
        <td class="exp-col-method">
          <span class="exp-method">${icon(method.icon, 15)}<span>${esc(L(method.en, method.bn))}</span></span>
        </td>
        <td class="num exp-col-amount"><span class="exp-amount">${esc(formatMoney(amount))}</span></td>
        <td class="num exp-col-actions">
          <div class="row-actions exp-row-actions">
            <button type="button" class="icon-btn exp-row-btn" data-exp-edit="${esc(id)}"
              aria-label="${esc(L('Edit expense', 'খরচ সম্পাদনা'))}: ${esc(desc)}" title="${esc(L('Edit', 'সম্পাদনা'))}">${icon('edit', 17)}</button>
            <button type="button" class="icon-btn exp-row-btn exp-row-btn-del" data-exp-del="${esc(id)}"
              aria-label="${esc(L('Delete expense', 'খরচ মুছুন'))}: ${esc(desc)}" title="${esc(L('Delete', 'মুছুন'))}">${icon('trash', 17)}</button>
          </div>
        </td>
      </tr>
    `;
  }

  function paintTable() {
    const items = loadData && Array.isArray(loadData.items) ? loadData.items : [];
    const summary = loadData && loadData.summary ? loadData.summary : null;
    const count = items.length;
    const filtered = summary ? Number(summary.total_filtered) || 0 : 0;
    const top = topCategoryInfo();
    const topName = top ? top.category : '';

    if (!loadData) {
      subEl.textContent = L('Loading…', 'লোড হচ্ছে…');
      tableArea.innerHTML = `<div class="exp-loading">${spinner(L('Loading expenses…', 'খরচ লোড হচ্ছে…'))}</div>`;
      return;
    }

    if (count === 0) {
      subEl.textContent = L('No expenses to show', 'দেখানোর মতো কোনো খরচ নেই');
      tableArea.innerHTML = `<div class="exp-empty">${emptyMarkup()}</div>`;
      return;
    }

    subEl.textContent = L(
      `Showing ${formatNumber(count, 0)} ${count === 1 ? 'entry' : 'entries'} · ${formatMoney(filtered)}`,
      `মোট ${formatNumber(count, 0)}টি এন্ট্রি দেখানো হচ্ছে · ${formatMoney(filtered)}`,
    );

    tableArea.innerHTML = `
      <div class="table-wrap exp-table-wrap">
        <table class="table exp-table">
          <thead>
            <tr>
              <th class="exp-col-date">${esc(L('Date', 'তারিখ'))}</th>
              <th class="exp-col-cat">${esc(L('Category', 'ক্যাটাগরি'))}</th>
              <th class="exp-col-desc">${esc(L('Description', 'বিবরণ'))}</th>
              <th class="exp-col-method">${esc(L('Method', 'মাধ্যম'))}</th>
              <th class="num exp-col-amount">${esc(L('Amount', 'পরিমাণ'))}</th>
              <th class="num exp-col-actions">${esc(L('Actions', 'কাজ'))}</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((item) => rowHtml(item, topName)).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function paintLoadError(message) {
    subEl.textContent = L('Could not load expenses', 'খরচ লোড করা যায়নি');
    tableArea.innerHTML = `<div class="exp-empty">${emptyState({
      icon: 'alert',
      title: L('Could not load expenses', 'খরচ লোড করা যায়নি'),
      text: plainMessage(message) || L('Something went wrong. Please try again.', 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।'),
      action: `<button type="button" class="btn btn-outline" data-exp-retry>${icon('refresh', 17)}<span>${esc(L('Try again', 'আবার চেষ্টা করুন'))}</span></button>`,
    })}</div>`;
  }

  /* ------------------------------------------------------------ Load data */

  async function load() {
    const seq = ++loadSeq;
    const hadData = Boolean(loadData);
    cardEl.classList.add('is-refreshing');
    cardEl.setAttribute('aria-busy', 'true');
    if (!hadData) paintTable();
    try {
      const data = await api('expenses.list', buildFilters());
      if (seq !== loadSeq || !page.isConnected) return;
      loadData = data && typeof data === 'object' ? data : { items: [], summary: {} };
      if (!Array.isArray(loadData.items)) loadData.items = [];
      if (!loadData.summary) loadData.summary = {};
      state.data = loadData;

      const items = loadData.items;
      let emptyKind = null;
      let allCount = 0;
      if (items.length === 0) {
        const narrowed = state.range !== 'this_month' || state.category !== 'all' || state.search.trim() !== '';
        if (narrowed) {
          emptyKind = 'no-match';
        } else {
          try {
            const all = await api('expenses.list', { range: 'all' });
            if (seq !== loadSeq || !page.isConnected) return;
            allCount = Number(all && all.summary ? all.summary.count_filtered : 0)
              || (Array.isArray(all && all.items) ? all.items.length : 0);
            emptyKind = allCount > 0 ? 'other-period' : 'none';
          } catch {
            if (seq !== loadSeq || !page.isConnected) return;
            emptyKind = 'none';
          }
        }
      }
      state.emptyKind = emptyKind;
      state.allCount = allCount;

      syncCategoryOptions();
      paintKpis();
      paintTable();
      syncReset();
    } catch (err) {
      if (seq !== loadSeq || !page.isConnected) return;
      const msg = errMessage(err, L('Could not load expenses', 'খরচ লোড করা যায়নি'));
      if (!hadData) paintLoadError(msg);
      toast(msg, 'error');
    } finally {
      if (seq === loadSeq && page.isConnected) {
        cardEl.classList.remove('is-refreshing');
        cardEl.removeAttribute('aria-busy');
      }
    }
  }

  /* -------------------------------------------------------- Filter actions */

  function resetFilters() {
    state.range = 'this_month';
    state.category = 'all';
    state.search = '';
    searchInput.value = '';
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
    syncRangeButtons();
    syncReset();
    load();
  }

  /* ------------------------------------------------------- Export as CSV */

  async function exportCsv() {
    if (exporting) return;
    exporting = true;
    setBtnBusy(exportBtn, true, L('Exporting…', 'এক্সপোর্ট হচ্ছে…'));
    try {
      const res = await api('exports.csv', { type: 'expenses', filters: buildFilters() });
      if (!res || res.canceled) return;
      if (res.path) {
        toast(L(`CSV saved to ${res.path}`, `CSV সংরক্ষণ হয়েছে: ${res.path}`));
      } else {
        toast(L('CSV exported', 'CSV এক্সপোর্ট হয়েছে'));
      }
    } catch (err) {
      toast(errMessage(err, L('Could not export CSV', 'CSV এক্সপোর্ট করা যায়নি')), 'error');
    } finally {
      exporting = false;
      if (exportBtn && exportBtn.isConnected) setBtnBusy(exportBtn, false);
    }
  }

  /* ---------------------------------------------------- Add / edit modal */

  function openExpenseModal(item) {
    const editing = Boolean(item);
    const savedCat = item && item.category ? String(item.category) : '';
    const selectedCat = savedCat || BASE_CATEGORIES[0];
    const selectedMethod = item && item.method && METHOD_KEYS.includes(String(item.method)) ? String(item.method) : 'Cash';
    const dateVal = item && item.expense_date ? String(item.expense_date) : todayStr();
    const descVal = item && item.description ? String(item.description) : '';
    const amountVal = item && item.amount !== undefined && item.amount !== null ? String(Number(item.amount)) : '';
    const currentCats = allCategories(savedCat || null);

    const catsHtml = currentCats.map((c) => (
      `<option value="${esc(c)}"${c === selectedCat ? ' selected' : ''}>${esc(catLabel(c))}</option>`
    )).join('');
    const methodsHtml = METHODS.map((m) => (
      `<option value="${esc(m.key)}"${m.key === selectedMethod ? ' selected' : ''}>${esc(L(m.en, m.bn))}</option>`
    )).join('');

    const bodyHtml = `
      <form id="exp-form" class="exp-form" novalidate autocomplete="off">
        <div class="form-grid exp-form-grid">
          <div class="field">
            <label class="label" for="exp-f-category">${esc(L('Category', 'ক্যাটাগরি'))} <span class="exp-req" aria-hidden="true">*</span></label>
            <select id="exp-f-category" name="category" class="select">${catsHtml}</select>
            <div class="exp-field-err" data-err-for="category" aria-live="polite"></div>
          </div>
          <div class="field">
            <label class="label" for="exp-f-date">${esc(L('Date', 'তারিখ'))} <span class="exp-req" aria-hidden="true">*</span></label>
            <input id="exp-f-date" name="expense_date" class="input" type="date" value="${esc(dateVal)}" min="2000-01-01" max="2100-12-31" required>
            <div class="exp-field-err" data-err-for="expense_date" aria-live="polite"></div>
          </div>
          <div class="field span-2">
            <label class="label" for="exp-f-desc">${esc(L('Description', 'বিবরণ'))} <span class="exp-req" aria-hidden="true">*</span></label>
            <input id="exp-f-desc" name="description" class="input" type="text" maxlength="200" value="${esc(descVal)}" autofocus
              placeholder="${esc(L('e.g. Shop rent for December', 'যেমন: ডিসেম্বরের দোকান ভাড়া'))}" required>
            <div class="exp-field-err" data-err-for="description" aria-live="polite"></div>
          </div>
          <div class="field">
            <label class="label" for="exp-f-amount">${esc(L('Amount', 'পরিমাণ'))} <span class="exp-req" aria-hidden="true">*</span></label>
            <div class="exp-amount-wrap">
              <span class="exp-amount-prefix" aria-hidden="true">৳</span>
              <input id="exp-f-amount" name="amount" class="input exp-amount-input" type="text" inputmode="decimal"
                value="${esc(amountVal)}" placeholder="0.00" autocomplete="off" required>
            </div>
            <div class="exp-field-err" data-err-for="amount" aria-live="polite"></div>
          </div>
          <div class="field">
            <label class="label" for="exp-f-method">${esc(L('Method', 'পরিশোধের মাধ্যম'))} <span class="exp-req" aria-hidden="true">*</span></label>
            <select id="exp-f-method" name="method" class="select">${methodsHtml}</select>
            <div class="exp-field-err" data-err-for="method" aria-live="polite"></div>
          </div>
        </div>
        <div class="exp-form-error hidden" id="exp-form-error" role="alert"></div>
      </form>
    `;

    const footerHtml = `
      <button type="button" class="btn btn-ghost" data-exp-cancel>${esc(L('Cancel', 'বাতিল'))}</button>
      <button type="submit" form="exp-form" class="btn btn-primary" id="exp-save">
        ${icon('save', 17)}<span data-btn-label>${esc(editing ? L('Save changes', 'পরিবর্তন সংরক্ষণ') : L('Add expense', 'খরচ যোগ করুন'))}</span>
      </button>
    `;

    const modal = openModal({
      title: editing ? L('Edit expense', 'খরচ সম্পাদনা') : L('Add expense', 'খরচ যোগ করুন'),
      subtitle: editing
        ? L('Update the details of this expense.', 'এই খরচের তথ্য হালনাগাদ করুন।')
        : L('Record money spent on your shop.', 'দোকানের একটি খরচ লিখে রাখুন।'),
      body: bodyHtml,
      footer: footerHtml,
      size: 'md',
      className: 'exp-modal',
    });

    const modalEl = modal && modal.el ? modal.el : null;
    if (!modalEl) return;
    const form = modalEl.querySelector('#exp-form');
    if (!form) return;
    const saveBtn = modalEl.querySelector('#exp-save');
    const formErrorEl = modalEl.querySelector('#exp-form-error');
    let submitting = false;

    const close = () => {
      if (modal && typeof modal.close === 'function') {
        if (!modal.el || modal.el.isConnected) modal.close();
      } else {
        closeModal();
      }
    };

    function setFieldError(name, message) {
      const slot = form.querySelector(`[data-err-for="${name}"]`);
      const control = form.querySelector(`[name="${name}"]`);
      if (slot) {
        slot.textContent = message || '';
        slot.classList.toggle('show', Boolean(message));
      }
      if (control) {
        control.classList.toggle('is-invalid', Boolean(message));
        if (message) control.setAttribute('aria-invalid', 'true');
        else control.removeAttribute('aria-invalid');
      }
    }

    function clearErrors() {
      form.querySelectorAll('[data-err-for]').forEach((slot) => {
        slot.textContent = '';
        slot.classList.remove('show');
      });
      form.querySelectorAll('.is-invalid').forEach((el) => {
        el.classList.remove('is-invalid');
        el.removeAttribute('aria-invalid');
      });
      if (formErrorEl) {
        formErrorEl.textContent = '';
        formErrorEl.classList.add('hidden');
      }
    }

    function showFormError(message) {
      if (!formErrorEl) return;
      formErrorEl.innerHTML = `${icon('alert', 16)}<span>${esc(message)}</span>`;
      formErrorEl.classList.remove('hidden');
    }

    form.addEventListener('input', (e) => {
      const name = e.target && e.target.name;
      if (name) setFieldError(name, '');
      if (formErrorEl && !formErrorEl.classList.contains('hidden')) {
        formErrorEl.textContent = '';
        formErrorEl.classList.add('hidden');
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitting || modalSubmitting) return;
      clearErrors();

      const fd = new FormData(form);
      const category = String(fd.get('category') || '').trim();
      const description = String(fd.get('description') || '').replace(/\s+/g, ' ').trim();
      const amount = parseAmount(fd.get('amount'));
      const method = String(fd.get('method') || '');
      const expenseDate = String(fd.get('expense_date') || '').trim();

      const errors = {};
      if (!category || !currentCats.includes(category)) {
        errors.category = L('Choose a category.', 'একটি ক্যাটাগরি বাছুন।');
      }
      if (!description) {
        errors.description = L('Description is required.', 'বিবরণ লেখা আবশ্যক।');
      } else if (description.length > 200) {
        errors.description = L('Description must be 200 characters or fewer.', 'বিবরণ ২০০ অক্ষরের বেশি হতে পারবে না।');
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        errors.amount = L('Enter an amount greater than 0.', '০-এর বেশি একটি পরিমাণ লিখুন।');
      } else if (amount > 999999999.99) {
        errors.amount = L('Amount is too large.', 'পরিমাণটি অতিরিক্ত বড়।');
      }
      if (!METHOD_KEYS.includes(method)) {
        errors.method = L('Choose how it was paid.', 'পরিশোধের মাধ্যম বাছুন।');
      }
      if (!expenseDate) {
        errors.expense_date = L('Date is required.', 'তারিখ আবশ্যক।');
      } else if (!isValidDateStr(expenseDate)) {
        errors.expense_date = L('Enter a valid date.', 'সঠিক তারিখ লিখুন।');
      }

      const order = ['category', 'expense_date', 'description', 'amount', 'method'];
      let firstInvalid = null;
      for (const key of order) {
        if (errors[key]) {
          setFieldError(key, errors[key]);
          if (!firstInvalid) firstInvalid = key;
        }
      }
      if (firstInvalid) {
        const control = form.querySelector(`[name="${firstInvalid}"]`);
        if (control && typeof control.focus === 'function') control.focus();
        return;
      }

      const payload = { category, description, amount, method, expense_date: expenseDate };
      if (editing) payload.id = item.id;

      submitting = true;
      modalSubmitting = true;
      setBtnBusy(saveBtn, true, L('Saving…', 'সংরক্ষণ হচ্ছে…'));
      try {
        await api('expenses.save', payload);
        close();
        toast(editing ? L('Expense updated', 'খরচ হালনাগাদ হয়েছে') : L('Expense added', 'খরচ যোগ হয়েছে'));
        await load();
      } catch (err) {
        const msg = errMessage(err, L('Could not save the expense.', 'খরচ সংরক্ষণ করা যায়নি।'));
        showFormError(msg);
        toast(msg, 'error');
      } finally {
        submitting = false;
        modalSubmitting = false;
        if (saveBtn && saveBtn.isConnected) setBtnBusy(saveBtn, false);
      }
    });

    const cancelBtn = modalEl.querySelector('[data-exp-cancel]');
    if (cancelBtn) cancelBtn.addEventListener('click', close);
  }

  /* -------------------------------------------------------------- Delete */

  async function deleteExpense(id) {
    if (!Number.isFinite(id) || deleting.has(id)) return;
    const items = loadData && Array.isArray(loadData.items) ? loadData.items : [];
    const item = items.find((x) => Number(x.id) === id);
    if (!item) return;

    const desc = String(item.description ?? '');
    const amountText = formatMoney(Number(item.amount) || 0);
    const catText = catLabel(item.category);
    const message = L(
      `<p><strong>${esc(desc)}</strong> (${esc(catText)}, ${esc(amountText)}) will be permanently deleted.</p>`
        + `<p class="exp-confirm-note">Your expense totals and reports will update right away. This cannot be undone.</p>`,
      `<p><strong>${esc(desc)}</strong> (${esc(catText)}, ${esc(amountText)}) স্থায়ীভাবে মুছে যাবে।</p>`
        + `<p class="exp-confirm-note">খরচের মোট হিসাব ও রিপোর্ট সাথে সাথে হালনাগাদ হবে। এটি ফিরিয়ে আনা যাবে না।</p>`,
    );

    const ok = await confirmDialog({
      title: L('Delete expense?', 'খরচ মুছে ফেলবেন?'),
      message,
      confirmText: L('Delete expense', 'খরচ মুছুন'),
      cancelText: L('Cancel', 'বাতিল'),
      tone: 'danger',
    });
    if (!ok) return;

    deleting.add(id);
    try {
      await api('expenses.delete', { id: item.id });
      toast(L('Expense deleted', 'খরচ মুছে ফেলা হয়েছে'));
      await load();
    } catch (err) {
      toast(errMessage(err, L('Could not delete the expense.', 'খরচ মোছা যায়নি।')), 'error');
    } finally {
      deleting.delete(id);
    }
  }

  /* ------------------------------------------------------------- Events */

  page.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    if (target.closest('[data-exp-export]')) { exportCsv(); return; }
    if (target.closest('[data-exp-add]')) { openExpenseModal(null); return; }

    const editBtn = target.closest('[data-exp-edit]');
    if (editBtn) {
      const id = Number(editBtn.getAttribute('data-exp-edit'));
      const items = loadData && Array.isArray(loadData.items) ? loadData.items : [];
      const item = items.find((x) => Number(x.id) === id);
      if (item) openExpenseModal(item);
      return;
    }

    const delBtn = target.closest('[data-exp-del]');
    if (delBtn) {
      deleteExpense(Number(delBtn.getAttribute('data-exp-del')));
      return;
    }

    const resetHit = target.closest('[data-exp-reset]');
    if (resetHit) {
      if (!resetHit.disabled) resetFilters();
      return;
    }

    if (target.closest('[data-exp-retry]')) { load(); return; }

    if (target.closest('[data-exp-view-all]')) {
      state.range = 'all';
      syncRangeButtons();
      syncReset();
      load();
      return;
    }

    const seg = target.closest('.exp-range .seg-btn');
    if (seg) {
      const r = seg.getAttribute('data-range');
      if (r && r !== state.range && RANGES.some((x) => x.key === r)) {
        state.range = r;
        syncRangeButtons();
        syncReset();
        load();
      }
    }
  });

  searchInput.addEventListener('input', () => {
    state.search = searchInput.value;
    syncReset();
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      load();
    }, 200);
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
      state.search = searchInput.value;
      load();
    } else if (e.key === 'Escape' && searchInput.value) {
      e.preventDefault();
      e.stopPropagation();
      searchInput.value = '';
      state.search = '';
      syncReset();
      if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
      load();
    }
  });

  searchClearBtn.addEventListener('click', () => {
    searchInput.value = '';
    state.search = '';
    syncReset();
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
    searchInput.focus();
    load();
  });

  catSelect.addEventListener('change', () => {
    state.category = catSelect.value || 'all';
    syncReset();
    load();
  });

  /* ---------------------------------------------------------- Initial paint */

  syncCategoryOptions();
  syncReset();
  paintKpis();
  paintTable();
  await load();
}
