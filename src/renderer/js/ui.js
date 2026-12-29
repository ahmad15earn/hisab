// HISAB — shared UI primitives: toast, modals, dialogs, page header, empty states, tooltips.

import { icon } from './icons.js';
import { L, esc, getLang, initials } from './i18n.js';

let uiContext = { settings: {}, meta: {} };
let currentModal = null;
let domBound = false;

/** Called by app.js after bootstrap so pageHeader can show avatar initials. */
export function setUiContext(ctx = {}) {
  uiContext = {
    settings: { ...(ctx.settings || {}) },
    meta: { ...(ctx.meta || {}) }
  };
}

function onReady(fn) {
  if (typeof document === 'undefined') return;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
  else fn();
}

function safeClass(className) {
  return String(className ?? '').replace(/[^a-zA-Z0-9 _-]/g, ' ').replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ Toast */

export function toast(message, type = 'success') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const kind = ['success', 'error', 'info'].includes(type) ? type : 'info';
  const ic = kind === 'success' ? 'checkCircle' : kind === 'error' ? 'xCircle' : 'info';
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.innerHTML =
    `<span class="toast-ic">${icon(ic, 18)}</span>` +
    `<span class="toast-msg">${esc(message)}</span>` +
    `<button type="button" class="toast-x" aria-label="${esc(L('Dismiss', 'বন্ধ করুন'))}">${icon('close', 14)}</button>`;
  while (root.children.length >= 4) root.firstElementChild.remove();
  root.appendChild(el);

  let done = false;
  const dismiss = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    el.classList.add('out');
    setTimeout(() => el.remove(), 200);
  };
  const timer = setTimeout(dismiss, 3600);
  el.querySelector('.toast-x').addEventListener('click', dismiss);
}

/* ------------------------------------------------------------------ Modal */

function getFocusable(container) {
  if (!container) return [];
  const sel = [
    'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])'
  ].join(',');
  return Array.from(container.querySelectorAll(sel)).filter((el) => {
    if (el.hasAttribute('hidden') || el.closest('.hidden')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  });
}

function focusInitial(dialog) {
  if (!dialog) return;
  const explicit = dialog.querySelector('[data-autofocus]');
  if (explicit && !explicit.disabled) {
    explicit.focus();
    return;
  }
  const auto = dialog.querySelector('.modal-body [autofocus]');
  if (auto && !auto.disabled) {
    auto.focus();
    return;
  }
  const inBody = dialog.querySelector(
    '.modal-body input:not([type="hidden"]):not([disabled]), .modal-body select:not([disabled]), .modal-body textarea:not([disabled])'
  );
  if (inBody) {
    inBody.focus();
    return;
  }
  const closeBtn = dialog.querySelector('.modal-close');
  if (closeBtn) closeBtn.focus();
  else {
    dialog.setAttribute('tabindex', '-1');
    dialog.focus();
  }
}

export function openModal({
  title = '',
  subtitle = '',
  body = '',
  footer = '',
  size = 'md',
  className = '',
  onClose = null
} = {}) {
  const root = document.getElementById('modal-root');
  if (!root) return { el: null, close: () => {}, body: null };

  if (currentModal) closeModal(true);

  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const sizes = ['sm', 'md', 'lg', 'xl'];
  const sz = sizes.includes(size) ? size : 'md';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const dialog = document.createElement('div');
  dialog.className = `modal modal-${sz} ${safeClass(className)}`.trim();
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  if (title) dialog.setAttribute('aria-label', String(title));

  const head =
    `<div class="modal-head">` +
    `<div class="modal-head-text">` +
    (title ? `<h2 class="modal-title">${esc(title)}</h2>` : '') +
    (subtitle ? `<p class="modal-sub">${esc(subtitle)}</p>` : '') +
    `</div>` +
    `<button type="button" class="modal-close" data-modal-close aria-label="${esc(L('Close', 'বন্ধ করুন'))}">${icon('close', 18)}</button>` +
    `</div>`;

  dialog.innerHTML =
    head +
    `<div class="modal-body">${body || ''}</div>` +
    (footer ? `<div class="modal-foot">${footer}</div>` : '');

  backdrop.appendChild(dialog);
  root.appendChild(backdrop);

  const entry = {
    backdrop,
    dialog,
    body: dialog.querySelector('.modal-body'),
    onClose,
    prevFocus,
    closed: false
  };
  currentModal = entry;

  // Trigger enter animation on next frame.
  requestAnimationFrame(() => {
    if (currentModal === entry && !entry.closed) backdrop.classList.add('show');
  });
  // Focus after the modal has been painted.
  setTimeout(() => {
    if (currentModal === entry && !entry.closed) focusInitial(dialog);
  }, 30);

  return {
    el: backdrop,
    body: entry.body,
    close: () => {
      if (currentModal === entry) closeModal();
    }
  };
}

export function closeModal(immediate = false) {
  const entry = currentModal;
  if (!entry) return;
  currentModal = null;
  entry.closed = true;
  const { backdrop, prevFocus, onClose } = entry;

  const reduce =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    backdrop.remove();
    if (!currentModal && prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
      try {
        prevFocus.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
    if (typeof onClose === 'function') {
      try {
        onClose();
      } catch {
        /* ignore listener errors */
      }
    }
  };

  if (immediate || reduce) {
    finish();
  } else {
    backdrop.classList.remove('show');
    backdrop.classList.add('closing');
    setTimeout(finish, 190);
  }
}

export function hasOpenModal() {
  return !!currentModal;
}

export function confirmDialog({
  title,
  message = '',
  confirmText = L('Confirm', 'নিশ্চিত করুন'),
  cancelText = L('Cancel', 'বাতিল'),
  tone = 'primary',
  iconName = ''
} = {}) {
  return new Promise((resolve) => {
    const t = ['danger', 'warning', 'primary'].includes(tone) ? tone : 'primary';
    const ic = iconName || (t === 'primary' ? 'help' : 'alert');
    const okClass = t === 'danger' ? 'btn-danger-solid' : t === 'warning' ? 'btn-warning-solid' : 'btn-primary';
    const body =
      `<div class="confirm-body confirm-${t}">` +
      `<div class="confirm-icon">${icon(ic, 24)}</div>` +
      `<div class="confirm-msg">${message || ''}</div>` +
      `</div>`;
    const footer =
      `<button type="button" class="btn btn-outline" data-confirm-cancel${t !== 'primary' ? ' data-autofocus' : ''}>${esc(cancelText)}</button>` +
      `<button type="button" class="btn ${okClass}" data-confirm-ok${t === 'primary' ? ' data-autofocus' : ''}>${esc(confirmText)}</button>`;

    let settled = false;
    const settle = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const modal = openModal({
      title: title || '',
      body,
      footer,
      size: 'sm',
      className: `modal-confirm modal-confirm-${t}`,
      onClose: () => settle(false)
    });
    if (!modal.el) {
      settle(false);
      return;
    }
    const okBtn = modal.el.querySelector('[data-confirm-ok]');
    const cancelBtn = modal.el.querySelector('[data-confirm-cancel]');
    if (okBtn) okBtn.addEventListener('click', () => {
      settle(true);
      modal.close();
    });
    if (cancelBtn) cancelBtn.addEventListener('click', () => {
      settle(false);
      modal.close();
    });
  });
}

export function alertDialog({ title, message = '', buttonText = L('OK', 'ঠিক আছে') } = {}) {
  return new Promise((resolve) => {
    const body =
      `<div class="confirm-body confirm-info">` +
      `<div class="confirm-icon">${icon('info', 24)}</div>` +
      `<div class="confirm-msg">${message || ''}</div>` +
      `</div>`;
    const footer = `<button type="button" class="btn btn-primary" data-alert-ok data-autofocus>${esc(buttonText)}</button>`;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const modal = openModal({
      title: title || '',
      body,
      footer,
      size: 'sm',
      className: 'modal-alert',
      onClose: done
    });
    if (!modal.el) {
      done();
      return;
    }
    const btn = modal.el.querySelector('[data-alert-ok]');
    if (btn) btn.addEventListener('click', () => {
      done();
      modal.close();
    });
  });
}

/* ------------------------------------------------------- Header & content */

export function pageHeader({ title = '', subtitle = '', actions = '' } = {}) {
  const s = uiContext.settings || {};
  const avatar = initials(s.owner_name) || initials(s.shop_name) || 'H';
  const lang = getLang();
  const switchLabel =
    lang === 'en' ? 'Switch language to বাংলা' : 'Switch language to English';
  return (
    `<header class="page-head">` +
    `<div class="page-head-text">` +
    `<h1 class="page-title">${esc(title)}</h1>` +
    (subtitle ? `<p class="page-sub">${esc(subtitle)}</p>` : '') +
    `</div>` +
    `<div class="page-actions">` +
    (actions || '') +
    `<div class="head-tools" role="group" aria-label="${esc(L('Quick tools', 'দ্রুত সরঞ্জাম'))}">` +
    `<button type="button" class="tool-btn" data-global-action="search" aria-label="${esc(L('Search (Ctrl+K)', 'খুঁজুন (Ctrl+K)'))}" aria-keyshortcuts="Control+K">${icon('search', 19)}</button>` +
    `<button type="button" class="tool-btn" data-global-action="notifications" aria-label="${esc(L('Notifications', 'নোটিফিকেশন'))}" aria-haspopup="dialog">${icon('bell', 19)}<span id="notif-badge" class="notif-badge hidden" aria-hidden="true">0</span></button>` +
    `<button type="button" class="lang-switch" data-global-action="language" aria-label="${esc(switchLabel)}" title="${esc(switchLabel)}">` +
    `<span class="lang-opt${lang === 'en' ? ' active' : ''}">EN</span>` +
    `<span class="lang-opt${lang === 'bn' ? ' active' : ''}">বাং</span>` +
    `</button>` +
    `<button type="button" class="avatar-btn" data-global-action="profile" aria-label="${esc(L('Shop menu', 'দোকানের মেনু'))}" aria-haspopup="menu">${esc(avatar)}</button>` +
    `</div>` +
    `</div>` +
    `</header>`
  );
}

export function emptyState({ icon: iconName = 'box', title = '', text = '', action = '' } = {}) {
  return (
    `<div class="empty">` +
    `<div class="empty-icon">${icon(iconName, 26)}</div>` +
    `<div class="empty-title">${esc(title)}</div>` +
    (text ? `<p class="empty-text">${esc(text)}</p>` : '') +
    (action ? `<div class="empty-action">${action}</div>` : '') +
    `</div>`
  );
}

export function badge(text, tone = 'muted') {
  const tones = ['success', 'warning', 'danger', 'blue', 'dark', 'muted'];
  const t = tones.includes(tone) ? tone : 'muted';
  return `<span class="badge badge-${t}">${esc(text)}</span>`;
}

export function spinner(label = '') {
  return (
    `<div class="page-loading" role="status" aria-live="polite">` +
    `<span class="spinner" aria-hidden="true"></span>` +
    (label ? `<span class="page-loading-label">${esc(label)}</span>` : '') +
    `</div>`
  );
}

/* --------------------------------------------------------------- Delegated */

function initTooltips() {
  const tipEl = document.getElementById('chart-tooltip');
  if (!tipEl) return;
  let active = null;

  const place = (x, y) => {
    const pad = 10;
    const r = tipEl.getBoundingClientRect();
    let left = x + 14;
    let top = y + 14;
    if (left + r.width + pad > window.innerWidth) left = x - r.width - 14;
    if (top + r.height + pad > window.innerHeight) top = y - r.height - 14;
    left = Math.max(pad, left);
    top = Math.max(pad, top);
    tipEl.style.left = `${Math.round(left)}px`;
    tipEl.style.top = `${Math.round(top)}px`;
  };

  const show = (el, x, y) => {
    const html = el.getAttribute('data-tip');
    if (!html) return;
    if (active !== el) {
      tipEl.innerHTML = html;
      active = el;
    }
    tipEl.classList.add('show');
    tipEl.setAttribute('aria-hidden', 'false');
    place(x, y);
  };

  const hide = (el) => {
    if (el && active && el !== active) return;
    if (!active) return;
    active = null;
    tipEl.classList.remove('show');
    tipEl.setAttribute('aria-hidden', 'true');
  };

  const tipOf = (target) => (target instanceof Element ? target.closest('[data-tip]') : null);

  document.addEventListener('pointerover', (e) => {
    const el = tipOf(e.target);
    if (!el) return;
    show(el, e.clientX, e.clientY);
  });

  document.addEventListener('pointermove', (e) => {
    if (!active) return;
    if (!tipOf(e.target)) {
      hide();
      return;
    }
    place(e.clientX, e.clientY);
  });

  document.addEventListener('pointerout', (e) => {
    if (!active) return;
    const from = tipOf(e.target);
    if (!from) return;
    const to = tipOf(e.relatedTarget);
    if (to && to === active) return;
    hide(from);
  });

  document.addEventListener('focusin', (e) => {
    const el = tipOf(e.target);
    if (!el) return;
    const r = el.getBoundingClientRect();
    show(el, r.left + r.width / 2, r.bottom - 8);
  });

  document.addEventListener('focusout', (e) => {
    const el = tipOf(e.target);
    if (el) hide(el);
  });

  document.addEventListener('pointerdown', () => hide(), true);
  window.addEventListener('blur', () => hide());
  window.addEventListener('scroll', () => hide(), true);
}

function initModalDelegation() {
  const modalRoot = document.getElementById('modal-root');
  if (modalRoot) {
    modalRoot.addEventListener('click', (e) => {
      if (!currentModal) return;
      const closer = e.target instanceof Element ? e.target.closest('[data-modal-close]') : null;
      if (closer) {
        closeModal();
        return;
      }
      if (e.target === currentModal.backdrop) closeModal();
    });
  }

  document.addEventListener(
    'keydown',
    (e) => {
      if (!currentModal) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeModal();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = getFocusable(currentModal.dialog);
        if (!focusables.length) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (!currentModal.dialog.contains(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }
        if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    },
    true
  );
}

onReady(() => {
  if (domBound) return;
  domBound = true;
  initModalDelegation();
  initTooltips();
});
