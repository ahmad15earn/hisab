// HISAB — renderer shell: bootstrap, sidebar, routing, search palette, notifications, popovers, shortcuts.

import { api } from './api.js';
import { icon, logoMark } from './icons.js';
import {
  L, setLang, getLang, esc, initials, formatMoney, formatNumber, formatDate, formatQty
} from './i18n.js';
import {
  pageHeader, openModal, closeModal, hasOpenModal, toast, spinner, setUiContext, emptyState
} from './ui.js';

const ROUTES = [
  { id: 'dashboard', icon: 'overview', en: 'Overview', bn: 'ওভারভিউ' },
  { id: 'sales', icon: 'cart', en: 'Sales', bn: 'বিক্রয়' },
  { id: 'products', icon: 'box', en: 'Products', bn: 'পণ্য' },
  { id: 'purchases', icon: 'truck', en: 'Purchases', bn: 'ক্রয়' },
  { id: 'customers', icon: 'users', en: 'Customers', bn: 'গ্রাহক' },
  { id: 'suppliers', icon: 'supplier', en: 'Suppliers', bn: 'সরবরাহকারী' },
  { id: 'expenses', icon: 'wallet', en: 'Expenses', bn: 'খরচ' },
  { id: 'reports', icon: 'chart', en: 'Reports', bn: 'রিপোর্ট' },
  { id: 'settings', icon: 'settings', en: 'Settings', bn: 'সেটিংস' }
];
const ROUTE_MAP = Object.fromEntries(ROUTES.map((r) => [r.id, r]));

const PAGE_MODULES = {
  dashboard: () => import('./pages/dashboard.js'),
  sales: () => import('./pages/sales.js'),
  products: () => import('./pages/products.js'),
  purchases: () => import('./pages/purchases.js'),
  customers: () => import('./pages/customers.js'),
  suppliers: () => import('./pages/suppliers.js'),
  expenses: () => import('./pages/expenses.js'),
  reports: () => import('./pages/reports.js'),
  settings: () => import('./pages/settings.js')
};

const state = {
  route: 'dashboard',
  params: {},
  settings: {},
  categories: [],
  meta: {}
};

const pageCache = new Map();
let renderSeq = 0;
let booted = false;
let activePopover = null; // { kind, el, anchor }
let paletteState = null;
let notifSeq = 0;
let langBusy = false;
let handlersBound = false;

const $id = (id) => document.getElementById(id);
const isReducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ------------------------------------------------------------ Sidebar/chrome */

function renderSidebar() {
  const el = $id('sidebar');
  if (!el) return;
  el.innerHTML =
    `<button type="button" class="side-brand" data-goto="dashboard" aria-label="${esc(L('HISAB — go to overview', 'HISAB — ওভারভিউতে যান'))}">${logoMark(22)}</button>` +
    `<nav class="side-nav" aria-label="${esc(L('Main navigation', 'প্রধান মেনু'))}">` +
    ROUTES.map(
      (r) =>
        `<button type="button" class="nav-btn${state.route === r.id ? ' active' : ''}" data-goto="${r.id}" data-route="${r.id}"${state.route === r.id ? ' aria-current="page"' : ''}>` +
        `<span class="nav-ico">${icon(r.icon, 21)}</span>` +
        `<span class="nav-label">${esc(L(r.en, r.bn))}</span>` +
        `</button>`
    ).join('') +
    `</nav>` +
    `<div class="side-foot">` +
    `<button type="button" class="side-help" data-global-action="help" aria-label="${esc(L('Keyboard shortcuts and help', 'কীবোর্ড শর্টকাট ও সহায়তা'))}" data-tip="${esc(L('Shortcuts & help', 'শর্টকাট ও সহায়তা'))}">${icon('help', 18)}</button>` +
    `</div>`;
}

function updateSidebarActive() {
  const nav = $id('sidebar');
  if (!nav) return;
  nav.querySelectorAll('.nav-btn').forEach((btn) => {
    const active = btn.dataset.route === state.route;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
}

function updateTitle() {
  const meta = ROUTE_MAP[state.route] || ROUTE_MAP.dashboard;
  document.title = `${L(meta.en, meta.bn)} · HISAB`;
}

function applyLanguageChrome() {
  const lang = getLang();
  document.documentElement.lang = lang;
  document.documentElement.dataset.lang = lang;
  setUiContext({ settings: state.settings, meta: state.meta });
}

/* ------------------------------------------------------------------ Boot */

function showBootLoading() {
  const root = $id('page-root');
  if (!root) return;
  root.innerHTML =
    `<div class="boot-screen">` +
    `<div class="boot-tile">${logoMark(30)}</div>` +
    `<div class="boot-name">HISAB</div>` +
    `<div class="boot-loading">${spinner(L('Opening your shop…', 'দোকান খোলা হচ্ছে…'))}</div>` +
    `</div>`;
}

function showBootError(err) {
  const root = $id('page-root');
  if (!root) return;
  const msg = err && err.message ? String(err.message) : L('Something went wrong.', 'কিছু একটা ভুল হয়েছে।');
  root.innerHTML =
    `<div class="boot-screen">` +
    `<div class="boot-error card">` +
    `<div class="boot-tile">${logoMark(28)}</div>` +
    `<h1 class="boot-error-title">${esc(L("HISAB couldn't open your shop data", 'HISAB আপনার দোকানের তথ্য খুলতে পারেনি'))}</h1>` +
    `<p class="boot-error-text">${esc(msg)}</p>` +
    `<p class="boot-error-hint">${esc(L('Your data stays on this computer. Nothing was changed.', 'আপনার তথ্য এই কম্পিউটারেই আছে। কোনো কিছু পরিবর্তন হয়নি।'))}</p>` +
    `<button type="button" class="btn btn-primary btn-lg" data-boot-retry>${icon('refresh', 18)} ${esc(L('Try again', 'আবার চেষ্টা করুন'))}</button>` +
    `</div>` +
    `</div>`;
  const btn = root.querySelector('[data-boot-retry]');
  if (btn) btn.addEventListener('click', () => boot());
}

async function reloadBootstrap() {
  const data = await api('app.bootstrap');
  state.settings = (data && data.settings) || {};
  state.categories = (data && data.categories) || [];
  state.meta = (data && data.meta) || {};
  setLang(state.settings.language === 'bn' ? 'bn' : 'en');
  applyLanguageChrome();
  renderSidebar();
  updateTitle();
}

async function boot() {
  showBootLoading();
  try {
    await reloadBootstrap();
    updateSidebarActive();
    booted = true;
    await navigate('dashboard', {}, { keepScroll: true });
  } catch (err) {
    booted = false;
    showBootError(err);
  }
}

/* -------------------------------------------------------------- Routing */

function getPage(id) {
  if (!pageCache.has(id)) {
    const p = PAGE_MODULES[id]().catch((err) => {
      pageCache.delete(id);
      throw err;
    });
    pageCache.set(id, p);
  }
  return pageCache.get(id);
}

function makeCtx() {
  return {
    state,
    params: state.params,
    navigate: (route, params = {}) => navigate(route, params),
    rerender: () => navigate(state.route, state.params),
    reload: async () => {
      try {
        await reloadBootstrap();
      } catch (err) {
        toast(err && err.message ? err.message : L('Could not refresh shop details.', 'দোকানের তথ্য রিফ্রেশ করা যায়নি।'), 'error');
      }
      return navigate(state.route, state.params);
    }
  };
}

function showPageError(route, err) {
  const root = $id('page-root');
  if (!root) return;
  const meta = ROUTE_MAP[route] || ROUTE_MAP.dashboard;
  const msg = err && err.message ? String(err.message) : '';
  const isImport = /dynamically imported|Importing a module script failed|Failed to fetch/i.test(msg);
  const friendly = isImport
    ? L('This page is not ready in this build.', 'এই সংস্করণে পাতাটি এখনো প্রস্তুত নয়।')
    : msg || L('Something went wrong.', 'কিছু একটা ভুল হয়েছে।');
  root.innerHTML =
    `<div class="page">` +
    pageHeader({ title: L(meta.en, meta.bn), subtitle: '' }) +
    `<div class="card state-card">` +
    emptyState({
      icon: 'alert',
      title: L(`Couldn't open ${meta.en}`, `${meta.bn} খোলা যায়নি`),
      text: friendly,
      action: `<button type="button" class="btn btn-primary" data-retry-page>${icon('refresh', 17)} ${L('Try again', 'আবার চেষ্টা করুন')}</button>`
    }) +
    `</div>` +
    `</div>`;
  const btn = root.querySelector('[data-retry-page]');
  if (btn) btn.addEventListener('click', () => navigate(route, state.params));
}

async function navigate(route, params = {}, opts = {}) {
  const id = ROUTE_MAP[route] ? route : 'dashboard';
  const token = ++renderSeq;
  closePopover(false);
  if (hasOpenModal()) closeModal();

  state.route = id;
  state.params = params && typeof params === 'object' ? { ...params } : {};
  updateSidebarActive();
  updateTitle();

  const root = $id('page-root');
  const main = $id('main');
  if (!root) return;
  if (main && !opts.keepScroll) main.scrollTop = 0;
  root.innerHTML = spinner(L('Loading…', 'লোড হচ্ছে…'));
  root.setAttribute('aria-busy', 'true');

  try {
    const mod = await getPage(id);
    if (token !== renderSeq) return;
    if (!mod || typeof mod.render !== 'function') {
      throw new Error(L('This page is not available.', 'এই পাতা এখন পাওয়া যাচ্ছে না।'));
    }
    await mod.render(root, makeCtx());
  } catch (err) {
    if (token !== renderSeq) return;
    showPageError(id, err);
  } finally {
    if (token === renderSeq) {
      root.removeAttribute('aria-busy');
      refreshNotifications();
    }
  }
}

/* -------------------------------------------------------- Notifications */

async function refreshNotifications() {
  const seq = ++notifSeq;
  try {
    const data = await api('notifications.get');
    if (seq !== notifSeq) return;
    const d = data || {};
    const count =
      (Number(d.lowStockCount) || 0) + (Number(d.customersWithDue) || 0) + (Number(d.suppliersWithDue) || 0);
    updateNotifBadge(count);
  } catch {
    /* Badge is non-critical; leave hidden. */
  }
}

function updateNotifBadge(count) {
  const badge = $id('notif-badge');
  if (!badge) return;
  if (count > 0) {
    badge.textContent = count > 99 ? '99+' : formatNumber(count, 0);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

/* -------------------------------------------------------------- Popovers */

function positionPopover(el, anchor) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const r = anchor && typeof anchor.getBoundingClientRect === 'function'
    ? anchor.getBoundingClientRect()
    : { left: vw - 330, right: vw - 20, top: 38, bottom: 80, width: 42, height: 42 };
  const pw = el.offsetWidth || 300;
  const ph = el.offsetHeight || 200;
  let left = r.right - pw;
  left = Math.max(12, Math.min(left, vw - pw - 12));
  let top = r.bottom + 10;
  if (top + ph > vh - 12) top = Math.max(46, r.top - ph - 10);
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
  const originX = Math.max(8, Math.min(pw - 8, r.left + (r.width || 0) / 2 - left));
  el.style.transformOrigin = `${Math.round(originX)}px 0px`;
}

function closePopover(restoreFocus = false) {
  if (!activePopover) return;
  const { el, anchor } = activePopover;
  activePopover = null;
  el.classList.remove('show');
  const remove = () => el.remove();
  if (isReducedMotion()) remove();
  else setTimeout(remove, 150);
  if (restoreFocus && anchor && document.contains(anchor)) {
    try {
      anchor.focus({ preventScroll: true });
    } catch {
      /* ignore */
    }
  }
}

function openPopover(kind, anchor, html) {
  const root = $id('popover-root');
  if (!root) return null;
  closePopover(false);
  const el = document.createElement('div');
  el.className = `popover popover-${kind}`;
  el.setAttribute('role', kind === 'profile' ? 'menu' : 'dialog');
  el.setAttribute('aria-label', kind === 'profile' ? L('Shop menu', 'দোকানের মেনু') : L('Notifications', 'নোটিফিকেশন'));
  el.innerHTML = html;
  root.appendChild(el);
  positionPopover(el, anchor);
  activePopover = { kind, el, anchor };
  requestAnimationFrame(() => {
    if (activePopover && activePopover.el === el) {
      positionPopover(el, anchor);
      el.classList.add('show');
    }
  });
  return el;
}

function buildNotificationsHtml(data) {
  const d = data || {};
  const low = Array.isArray(d.lowStock) ? d.lowStock : [];
  const lowCount = Number(d.lowStockCount) || low.length;
  const outCount = Number(d.outOfStockCount) || 0;
  const custDue = Number(d.customersWithDue) || 0;
  const supDue = Number(d.suppliersWithDue) || 0;
  const total = lowCount + outCount + custDue + supDue;

  const rows = [];

  if (outCount > 0) {
    rows.push(
      `<button type="button" class="popover-item notif-row" data-goto="products" data-params='{"stock_filter":"out"}'>` +
        `<span class="notif-ico tone-red">${icon('alert', 17)}</span>` +
        `<span class="notif-main"><span class="notif-title">${esc(L(`${formatNumber(outCount, 0)} out of stock`, `${formatNumber(outCount, 0)}টি পণ্য শেষ`))}</span>` +
        `<span class="notif-sub">${esc(L('Restock these items soon', 'দ্রুত স্টক করুন'))}</span></span>` +
        `<span class="notif-arrow">${icon('chevronRight', 16)}</span>` +
        `</button>`
    );
  }

  low.slice(0, 5).forEach((p) => {
    rows.push(
      `<button type="button" class="popover-item notif-row" data-goto="products" data-params='{"stock_filter":"low"}'>` +
        `<span class="notif-ico tone-amber">${icon('box', 17)}</span>` +
        `<span class="notif-main"><span class="notif-title">${esc(p.name)}</span>` +
        `<span class="notif-sub">${esc(L('Only', 'মাত্র'))} ${esc(formatQty(p.stock))} ${esc(p.unit || '')} ${esc(L('left', 'বাকি'))}</span></span>` +
        `<span class="notif-arrow">${icon('chevronRight', 16)}</span>` +
        `</button>`
    );
  });
  if (lowCount > 5) {
    rows.push(
      `<button type="button" class="popover-item notif-row" data-goto="products" data-params='{"stock_filter":"low"}'>` +
        `<span class="notif-ico tone-amber">${icon('box', 17)}</span>` +
        `<span class="notif-main"><span class="notif-title">${esc(L(`${formatNumber(lowCount - 5, 0)} more low stock items`, `আরও ${formatNumber(lowCount - 5, 0)}টি পণ্যের স্টক কম`))}</span>` +
        `<span class="notif-sub">${esc(L('View all low stock', 'সব কম স্টক দেখুন'))}</span></span>` +
        `<span class="notif-arrow">${icon('chevronRight', 16)}</span>` +
        `</button>`
    );
  }

  if (custDue > 0) {
    rows.push(
      `<button type="button" class="popover-item notif-row" data-goto="customers" data-params='{"filter":"due"}'>` +
        `<span class="notif-ico tone-blue">${icon('users', 17)}</span>` +
        `<span class="notif-main"><span class="notif-title">${esc(L(`${formatNumber(custDue, 0)} customers have due`, `${formatNumber(custDue, 0)} জন গ্রাহকের বাকি আছে`))}</span>` +
        `<span class="notif-sub">${esc(L('Total due', 'মোট বাকি'))} ${esc(formatMoney(d.customerDue))}</span></span>` +
        `<span class="notif-arrow">${icon('chevronRight', 16)}</span>` +
        `</button>`
    );
  }

  if (supDue > 0) {
    rows.push(
      `<button type="button" class="popover-item notif-row" data-goto="suppliers" data-params='{"filter":"due"}'>` +
        `<span class="notif-ico tone-dark">${icon('supplier', 17)}</span>` +
        `<span class="notif-main"><span class="notif-title">${esc(L(`${formatNumber(supDue, 0)} suppliers to pay`, `${formatNumber(supDue, 0)} জন সরবরাহকারীকে দিতে হবে`))}</span>` +
        `<span class="notif-sub">${esc(L('Total payable', 'মোট দেনা'))} ${esc(formatMoney(d.supplierDue))}</span></span>` +
        `<span class="notif-arrow">${icon('chevronRight', 16)}</span>` +
        `</button>`
    );
  }

  const head =
    `<div class="popover-head">` +
    `<div class="popover-title">${esc(L('Notifications', 'নোটিফিকেশন'))}</div>` +
    (total > 0 ? `<span class="popover-count">${esc(formatNumber(total, 0))}</span>` : '') +
    `</div>`;

  if (!rows.length) {
    return (
      head +
      `<div class="popover-empty">` +
      `<span class="popover-empty-ico">${icon('checkCircle', 26)}</span>` +
      `<div class="popover-empty-title">${esc(L('All caught up', 'সব ঠিক আছে'))}</div>` +
      `<div class="popover-empty-text">${esc(L('No low stock, dues or payables right now.', 'এখন কোনো কম স্টক, বাকি বা দেনা নেই।'))}</div>` +
      `</div>`
    );
  }
  return head + `<div class="notif-list">${rows.join('')}</div>`;
}

async function onNotificationsClick(anchor) {
  if (activePopover && activePopover.kind === 'notifications') {
    closePopover(false);
    return;
  }
  const el = openPopover(
    'notifications',
    anchor,
    `<div class="popover-loading">${spinner(L('Loading…', 'লোড হচ্ছে…'))}</div>`
  );
  if (!el) return;
  try {
    const data = await api('notifications.get');
    if (!activePopover || activePopover.el !== el) return;
    el.innerHTML = buildNotificationsHtml(data);
    positionPopover(el, anchor);
  } catch (err) {
    if (!activePopover || activePopover.el !== el) return;
    el.innerHTML =
      `<div class="popover-head"><div class="popover-title">${esc(L('Notifications', 'নোটিফিকেশন'))}</div></div>` +
      `<div class="popover-empty">` +
      `<span class="popover-empty-ico is-error">${icon('alert', 24)}</span>` +
      `<div class="popover-empty-title">${esc(L('Could not load notifications', 'নোটিফিকেশন লোড হয়নি'))}</div>` +
      `<div class="popover-empty-text">${esc((err && err.message) || L('Please try again.', 'আবার চেষ্টা করুন।'))}</div>` +
      `</div>`;
    positionPopover(el, anchor);
  }
}

function onProfileClick(anchor) {
  if (activePopover && activePopover.kind === 'profile') {
    closePopover(false);
    return;
  }
  const s = state.settings || {};
  const shop = s.shop_name || L('My shop', 'আমার দোকান');
  const owner = s.owner_name || L('Shop owner', 'দোকান মালিক');
  const avatar = initials(s.owner_name) || initials(s.shop_name) || 'H';
  const langTarget = getLang() === 'en' ? 'Switch to বাংলা' : 'Switch to English';
  const html =
    `<div class="profile-card">` +
    `<div class="profile-avatar">${esc(avatar)}</div>` +
    `<div class="profile-meta">` +
    `<div class="profile-shop">${esc(shop)}</div>` +
    `<div class="profile-owner">${esc(owner)}</div>` +
    `</div>` +
    `</div>` +
    `<div class="popover-sep"></div>` +
    `<button type="button" class="popover-item" role="menuitem" data-profile-action="settings">${icon('settings', 18)}<span>${esc(L('Settings & Backup', 'সেটিংস ও ব্যাকআপ'))}</span></button>` +
    `<button type="button" class="popover-item" role="menuitem" data-profile-action="shortcuts">${icon('help', 18)}<span>${esc(L('Keyboard shortcuts', 'কীবোর্ড শর্টকাট'))}</span></button>` +
    `<button type="button" class="popover-item" role="menuitem" data-profile-action="language">${icon('sun', 18)}<span>${esc(langTarget)}</span></button>` +
    `<div class="popover-sep"></div>` +
    `<div class="popover-foot">${logoMark(14)}<span>HISAB${state.meta.version ? ` v${esc(state.meta.version)}` : ''} · ${esc(L('Offline & private', 'অফলাইন ও নিরাপদ'))}</span></div>`;

  const el = openPopover('profile', anchor, html);
  if (!el) return;
  el.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('[data-profile-action]') : null;
    if (!btn) return;
    const act = btn.dataset.profileAction;
    closePopover(false);
    if (act === 'settings') navigate('settings');
    else if (act === 'shortcuts') openShortcutsModal();
    else if (act === 'language') toggleLanguage();
  });
}

/* ------------------------------------------------------- Language toggle */

async function toggleLanguage() {
  if (langBusy) return;
  langBusy = true;
  const prev = getLang();
  const next = prev === 'en' ? 'bn' : 'en';
  setLang(next);
  state.settings = { ...state.settings, language: next };
  applyLanguageChrome();
  renderSidebar();
  updateSidebarActive();
  updateTitle();
  closePopover(false);
  const nav = navigate(state.route, state.params);
  try {
    const saved = await api('settings.update', { language: next });
    if (saved && typeof saved === 'object') {
      state.settings = { ...state.settings, ...saved };
      applyLanguageChrome();
    }
  } catch (err) {
    setLang(prev);
    state.settings = { ...state.settings, language: prev };
    applyLanguageChrome();
    renderSidebar();
    updateSidebarActive();
    updateTitle();
    toast(
      (err && err.message) || L('Could not save the language. Please try again.', 'ভাষা সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।'),
      'error'
    );
    await navigate(state.route, state.params);
  } finally {
    await nav.catch(() => {});
    langBusy = false;
  }
}

/* ---------------------------------------------------------- Shortcuts modal */

function openShortcutsModal() {
  const rows = [
    { keys: ['Ctrl', 'K'], alt: 'F3', label: L('Search everything', 'সবকিছু খুঁজুন') },
    { keys: ['F2'], label: L('New sale', 'নতুন বিক্রয়') },
    { keys: ['F4'], label: L('New purchase', 'নতুন ক্রয়') },
    { keys: ['Ctrl', '1–9'], label: L('Jump to a page', 'যেকোনো পাতায় যান') },
    { keys: ['↑', '↓'], label: L('Move through search results', 'খোঁজার ফলাফলে ওপরে-নিচে যান') },
    { keys: ['Enter'], label: L('Open the highlighted result', 'নির্বাচিত ফলাফল খুলুন') },
    { keys: ['Esc'], label: L('Close a dialog, menu or search', 'ডায়ালগ, মেনু বা খোঁজা বন্ধ করুন') }
  ];
  const kbd = (k) => `<kbd>${esc(k)}</kbd>`;
  const body =
    `<div class="shortcut-list">` +
    rows
      .map(
        (r) =>
          `<div class="shortcut-row">` +
          `<span class="shortcut-label">${esc(r.label)}</span>` +
          `<span class="shortcut-keys">${r.keys.map(kbd).join('<span class="shortcut-plus">+</span>')}` +
          (r.alt ? `<span class="shortcut-or">${esc(L('or', 'বা'))}</span>${kbd(r.alt)}` : '') +
          `</span>` +
          `</div>`
      )
      .join('') +
    `</div>` +
    `<div class="shortcut-pages">` +
    ROUTES.map(
      (r, i) =>
        `<span class="shortcut-page">${kbd('Ctrl')}${kbd(String(i + 1))}<span>${esc(L(r.en, r.bn))}</span></span>`
    ).join('') +
    `</div>` +
    `<p class="shortcut-note">${icon('info', 15)}<span>${esc(L('Shortcuts pause while a dialog is open — press Esc to close it.', 'ডায়ালগ খোলা থাকলে অন্য শর্টকাট বন্ধ থাকে — বন্ধ করতে Esc চাপুন।'))}</span></p>`;

  openModal({
    title: L('Keyboard shortcuts', 'কীবোর্ড শর্টকাট'),
    subtitle: L('Work faster without reaching for the mouse', 'মাউস ছাড়াই দ্রুত কাজ করুন'),
    body,
    size: 'md',
    className: 'shortcuts-modal'
  });
}

/* --------------------------------------------------------------- Palette */

function paletteRow(item, index) {
  return (
    `<button type="button" class="palette-item" role="option" id="palette-opt-${index}" data-index="${index}" aria-selected="false">` +
    `<span class="palette-ico">${icon(item.icon || 'search', 18)}</span>` +
    `<span class="palette-main">` +
    `<span class="palette-title">${item.title}</span>` +
    (item.sub ? `<span class="palette-sub">${item.sub}</span>` : '') +
    `</span>` +
    (item.meta ? `<span class="palette-meta${item.metaClass ? ' ' + item.metaClass : ''}">${item.meta}</span>` : '') +
    (item.hint ? `<span class="palette-hint">${item.hint}</span>` : '') +
    (item.badge ? `<span class="palette-badge">${item.badge}</span>` : '') +
    `</button>`
  );
}

function setPaletteItems(html, items) {
  if (!paletteState) return;
  paletteState.items = items;
  paletteState.activeIndex = -1;
  paletteState.listEl.innerHTML = html;
  paletteState.input.removeAttribute('aria-activedescendant');
  if (items.length) setPaletteActive(0, false);
}

function setPaletteActive(index, scroll = true) {
  if (!paletteState) return;
  const items = paletteState.items;
  if (!items.length) return;
  const i = ((index % items.length) + items.length) % items.length;
  paletteState.activeIndex = i;
  const rows = paletteState.listEl.querySelectorAll('.palette-item');
  rows.forEach((row, idx) => {
    const on = idx === i;
    row.classList.toggle('active', on);
    row.setAttribute('aria-selected', on ? 'true' : 'false');
    if (on && scroll) row.scrollIntoView({ block: 'nearest' });
  });
  paletteState.input.setAttribute('aria-activedescendant', `palette-opt-${i}`);
}

function movePalette(delta) {
  if (!paletteState || !paletteState.items.length) return;
  setPaletteActive((paletteState.activeIndex < 0 ? 0 : paletteState.activeIndex + delta), true);
}

function activatePaletteItem(item) {
  if (!item) return;
  closeModal();
  navigate(item.route, item.params || {});
}

function renderPaletteQuick() {
  const items = ROUTES.map((r, i) => ({
    route: r.id,
    params: {},
    icon: r.icon,
    title: esc(L(r.en, r.bn)),
    hint: `<kbd>Ctrl</kbd><kbd>${i + 1}</kbd>`
  }));
  const html =
    `<div class="palette-group-label" role="presentation">${esc(L('Go to page', 'পাতায় যান'))}</div>` +
    items.map((it, i) => paletteRow(it, i)).join('');
  setPaletteItems(html, items);
}

function paletteEmptyHtml(iconName, title, text) {
  return (
    `<div class="palette-empty">` +
    emptyState({ icon: iconName, title, text }) +
    `</div>`
  );
}

async function runPaletteSearch(query, seq, tokenState) {
  if (!paletteState || paletteState.seq !== seq || tokenState !== paletteState) return;
  const listEl = paletteState.listEl;
  if (!listEl.querySelector('.palette-item')) {
    listEl.innerHTML = `<div class="palette-loading">${spinner(L('Searching…', 'খোঁজা হচ্ছে…'))}</div>`;
  }
  try {
    const res = (await api('search.global', { query })) || {};
    if (!paletteState || paletteState.seq !== seq || tokenState !== paletteState) return;
    const items = [];
    const parts = [];
    const addGroup = (label, iconName, rows) => {
      if (!rows || !rows.length) return;
      parts.push(`<div class="palette-group-label" role="presentation">${esc(label)}</div>`);
      rows.forEach((row) => {
        const idx = items.length;
        items.push(row);
        parts.push(paletteRow(row, idx));
      });
    };

    addGroup(
      L('Products', 'পণ্য'),
      'box',
      (res.products || []).map((p) => ({
        route: 'products',
        params: { search: p.name, openId: p.id },
        icon: 'box',
        title: esc(p.name),
        sub: `${esc(p.category_name || L('Uncategorized', 'অবিভাগ'))} · ${esc(L('Stock', 'স্টক'))} ${esc(formatQty(p.stock))} ${esc(p.unit || '')}`,
        meta: esc(formatMoney(p.sale_price))
      }))
    );

    addGroup(
      L('Customers', 'গ্রাহক'),
      'users',
      (res.customers || []).map((c) => {
        const due = Number(c.due) || 0;
        const meta = due > 0.005
          ? `${esc(L('Due', 'বাকি'))} ${esc(formatMoney(due))}`
          : due < -0.005
            ? `${esc(L('Advance', 'অগ্রিম'))} ${esc(formatMoney(Math.abs(due)))}`
            : esc(L('Clear', 'পরিষ্কার'));
        return {
          route: 'customers',
          params: { openLedger: c.id },
          icon: 'users',
          title: esc(c.name),
          sub: esc(c.phone || L('Customer', 'গ্রাহক')),
          meta,
          metaClass: due > 0.005 ? 'is-danger' : ''
        };
      })
    );

    addGroup(
      L('Suppliers', 'সরবরাহকারী'),
      'supplier',
      (res.suppliers || []).map((s) => {
        const payable = Number(s.dueOrPayable) || 0;
        return {
          route: 'suppliers',
          params: { openLedger: s.id },
          icon: 'supplier',
          title: esc(s.name),
          sub: esc(s.phone || L('Supplier', 'সরবরাহকারী')),
          meta: payable > 0.005
            ? `${esc(L('Payable', 'দেনা'))} ${esc(formatMoney(payable))}`
            : esc(L('Clear', 'পরিষ্কার')),
          metaClass: payable > 0.005 ? 'is-danger' : ''
        };
      })
    );

    addGroup(
      L('Sales', 'বিক্রয়'),
      'cart',
      (res.sales || []).map((s) => ({
        route: 'sales',
        params: { tab: 'history', search: s.invoice_no, openId: s.id },
        icon: 'cart',
        title: esc(s.invoice_no),
        sub: `${esc(s.customer_name || L('Walk-in customer', 'নগদ ক্রেতা'))} · ${esc(formatDate(s.sold_at, false))}`,
        meta: esc(formatMoney(s.total)),
        badge: s.status === 'void' ? `<span class="badge badge-danger">${esc(L('Void', 'বাতিল'))}</span>` : ''
      }))
    );

    addGroup(
      L('Purchases', 'ক্রয়'),
      'truck',
      (res.purchases || []).map((p) => ({
        route: 'purchases',
        params: { tab: 'history', search: p.invoice_no, openId: p.id },
        icon: 'truck',
        title: esc(p.invoice_no),
        sub: `${esc(p.supplier_name || L('Supplier', 'সরবরাহকারী'))} · ${esc(formatDate(p.purchased_at, false))}`,
        meta: esc(formatMoney(p.total)),
        badge: p.status === 'void' ? `<span class="badge badge-danger">${esc(L('Void', 'বাতিল'))}</span>` : ''
      }))
    );

    addGroup(
      L('Expenses', 'খরচ'),
      'receipt',
      (res.expenses || []).map((x) => ({
        route: 'expenses',
        params: { search: x.description },
        icon: 'receipt',
        title: esc(x.description),
        sub: `${esc(x.category || '')} · ${esc(formatDate(x.expense_date, false))}`,
        meta: esc(formatMoney(x.amount))
      }))
    );

    if (!items.length) {
      setPaletteItems(
        paletteEmptyHtml(
          'search',
          L(`No matches for “${query}”`, `“${query}” এর কোনো ফলাফল নেই`),
          L('Try a product name, customer, phone number or invoice number.', 'পণ্যের নাম, গ্রাহক, ফোন নম্বর বা ইনভয়েস নম্বর দিয়ে খুঁজুন।')
        ),
        []
      );
      return;
    }
    setPaletteItems(parts.join(''), items);
  } catch (err) {
    if (!paletteState || paletteState.seq !== seq || tokenState !== paletteState) return;
    setPaletteItems(
      paletteEmptyHtml(
        'alert',
        L('Search is unavailable right now', 'এখন খোঁজা যাচ্ছে না'),
        (err && err.message) || L('Please try again.', 'আবার চেষ্টা করুন।')
      ),
      []
    );
  }
}

function openSearchPalette() {
  const body =
    `<div class="palette">` +
    `<div class="palette-search">` +
    `${icon('search', 20)}` +
    `<input id="palette-input" class="palette-input" type="text" autocomplete="off" spellcheck="false" ` +
    `placeholder="${esc(L('Search products, customers, invoices…', 'পণ্য, গ্রাহক, ইনভয়েস খুঁজুন…'))}" ` +
    `aria-label="${esc(L('Search', 'খুঁজুন'))}" role="combobox" aria-expanded="true" aria-haspopup="listbox" aria-controls="palette-list" aria-autocomplete="list" autofocus>` +
    `<kbd class="palette-esc">Esc</kbd>` +
    `</div>` +
    `<div id="palette-list" class="palette-list" role="listbox" aria-label="${esc(L('Search results', 'খোঁজার ফলাফল'))}"></div>` +
    `<div class="palette-foot">` +
    `<span><kbd>↑</kbd><kbd>↓</kbd> ${esc(L('Navigate', 'চলুন'))}</span>` +
    `<span><kbd>Enter</kbd> ${esc(L('Open', 'খুলুন'))}</span>` +
    `<span><kbd>Esc</kbd> ${esc(L('Close', 'বন্ধ'))}</span>` +
    `</div>` +
    `</div>`;

  const modal = openModal({
    title: '',
    body,
    size: 'lg',
    className: 'palette-modal',
    onClose: () => {
      if (paletteState) {
        if (paletteState.timer) clearTimeout(paletteState.timer);
        paletteState.seq += 1;
      }
      paletteState = null;
    }
  });
  if (!modal.el) return;

  const input = modal.el.querySelector('#palette-input');
  const listEl = modal.el.querySelector('#palette-list');
  if (!input || !listEl) return;

  paletteState = { input, listEl, modal, items: [], activeIndex: -1, timer: null, seq: 0, token: {} };
  renderPaletteQuick();
  input.focus();

  input.addEventListener('input', () => {
    if (!paletteState) return;
    const q = input.value.trim();
    if (paletteState.timer) clearTimeout(paletteState.timer);
    paletteState.seq += 1;
    const seq = paletteState.seq;
    const tokenState = paletteState;
    if (!q) {
      renderPaletteQuick();
      return;
    }
    paletteState.timer = setTimeout(() => runPaletteSearch(q, seq, tokenState), 180);
  });

  input.addEventListener('keydown', (e) => {
    if (!paletteState) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      movePalette(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      movePalette(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = paletteState.items[paletteState.activeIndex];
      if (item) activatePaletteItem(item);
    } else if (e.key === 'Tab') {
      e.preventDefault();
    }
  });

  listEl.addEventListener('mousemove', (e) => {
    if (!paletteState) return;
    const row = e.target instanceof Element ? e.target.closest('.palette-item') : null;
    if (!row) return;
    const idx = Number(row.dataset.index);
    if (Number.isInteger(idx) && idx !== paletteState.activeIndex) setPaletteActive(idx, false);
  });

  listEl.addEventListener('click', (e) => {
    if (!paletteState) return;
    const row = e.target instanceof Element ? e.target.closest('.palette-item') : null;
    if (!row) return;
    const idx = Number(row.dataset.index);
    if (Number.isInteger(idx) && paletteState.items[idx]) activatePaletteItem(paletteState.items[idx]);
  });
}

/* ------------------------------------------------------ Global listeners */

function handleGlobalClick(e) {
  if (!booted) return;
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return;

  if (activePopover) {
    const insidePopover = target.closest('.popover');
    const isTrigger = target.closest('[data-global-action="notifications"], [data-global-action="profile"]');
    if (!insidePopover && !isTrigger) closePopover(false);
  }

  const globalBtn = target.closest('[data-global-action]');
  if (globalBtn) {
    if (e.button !== 0) return;
    const action = globalBtn.dataset.globalAction;
    if (action === 'search') {
      e.preventDefault();
      closePopover(false);
      openSearchPalette();
    } else if (action === 'notifications') {
      e.preventDefault();
      onNotificationsClick(globalBtn);
    } else if (action === 'profile') {
      e.preventDefault();
      onProfileClick(globalBtn);
    } else if (action === 'language') {
      e.preventDefault();
      toggleLanguage();
    } else if (action === 'help' || action === 'shortcuts') {
      e.preventDefault();
      closePopover(false);
      openShortcutsModal();
    }
    return;
  }

  const goto = target.closest('[data-goto]');
  if (goto) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (goto.hasAttribute('disabled') || goto.getAttribute('aria-disabled') === 'true') return;
    let params = {};
    const raw = goto.dataset.params;
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') params = parsed;
      } catch {
        params = {};
      }
    }
    navigate(goto.dataset.goto, params);
  }
}

function handleGlobalKeydown(e) {
  if (!booted) return;
  // Modal-open keys (Esc, Tab trap, palette typing) are owned by ui.js / palette.
  if (hasOpenModal()) return;

  const key = e.key;
  const lower = typeof key === 'string' ? key.toLowerCase() : '';
  const mod = e.ctrlKey || e.metaKey;

  if ((mod && lower === 'k') || key === 'F3') {
    e.preventDefault();
    if (!e.repeat) {
      closePopover(false);
      openSearchPalette();
    }
    return;
  }
  if (key === 'F2') {
    e.preventDefault();
    if (!e.repeat) navigate('sales', { tab: 'pos', fresh: Date.now() });
    return;
  }
  if (key === 'F4') {
    e.preventDefault();
    if (!e.repeat) navigate('purchases', { tab: 'new', fresh: Date.now() });
    return;
  }
  if (mod && !e.altKey && !e.shiftKey && /^[1-9]$/.test(key)) {
    const route = ROUTES[Number(key) - 1];
    if (route) {
      e.preventDefault();
      if (!e.repeat) navigate(route.id);
    }
    return;
  }
  if (key === 'Escape') {
    if (activePopover) {
      e.preventDefault();
      closePopover(true);
    }
  }
}

function handleGotoKeydown(e) {
  if (!booted) return;
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  const el = t.closest('[data-goto][role="button"]');
  if (!el || el !== t) return;
  if (hasOpenModal()) return;
  e.preventDefault();
  el.click();
}

function bindGlobalHandlers() {
  if (handlersBound) return;
  handlersBound = true;
  document.addEventListener('click', handleGlobalClick);
  document.addEventListener('keydown', handleGlobalKeydown);
  document.addEventListener('keydown', handleGotoKeydown);
  window.addEventListener('resize', () => closePopover(false));
  document.addEventListener(
    'scroll',
    (e) => {
      if (!activePopover) return;
      const t = e.target;
      if (t instanceof Node && activePopover.el.contains(t)) return;
      closePopover(false);
    },
    true
  );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) closePopover(false);
  });
}

bindGlobalHandlers();
boot();
