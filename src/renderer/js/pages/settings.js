// HISAB — Settings & Backup page: shop profile, backups, restore flow, privacy, shortcuts.

import { api } from '../api.js';
import { icon } from '../icons.js';
import { L, formatMoney, formatNumber, formatDate, formatDateTime, relativeTime, todayStr, esc, setLang } from '../i18n.js';
import { toast, openModal, closeModal, confirmDialog, alertDialog, pageHeader, emptyState, badge, spinner } from '../ui.js';

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

/* ------------------------------------------------------------------ Helpers */

function toAsciiDigits(value) {
  return String(value ?? '').replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
}

function errMessage(err, fallback) {
  const msg = err && err.message ? String(err.message).trim() : '';
  return msg || fallback;
}

function plainMessage(text) {
  return String(text ?? '').replace(/[<>]/g, '').trim();
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n >= 1024 * 1024) {
    const v = n / (1024 * 1024);
    const d = Math.abs(v - Math.round(v)) < 0.05 || v >= 100 ? 0 : 1;
    return `${formatNumber(v, d)} ${L('MB', 'MB')}`;
  }
  if (n >= 1024) {
    const v = n / 1024;
    const d = Math.abs(v - Math.round(v)) < 0.05 || v >= 100 ? 0 : 1;
    return `${formatNumber(v, d)} ${L('KB', 'KB')}`;
  }
  return `${formatNumber(n, 0)} ${L('B', 'B')}`;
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

function renderBootError(root, ctx, message) {
  root.innerHTML = `
    <div class="page settings-page">
      ${pageHeader({ title: L('Settings & Backup', 'সেটিংস ও ব্যাকআপ'), subtitle: '' })}
      <div class="card set-error-card">
        ${emptyState({
          icon: 'alert',
          title: L('Could not load settings', 'সেটিংস লোড করা যায়নি'),
          text: plainMessage(message) || L('Something went wrong. Please try again.', 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।'),
          action: `<button type="button" class="btn btn-outline" data-set-retry>${icon('refresh', 17)}<span>${esc(L('Try again', 'আবার চেষ্টা করুন'))}</span></button>`,
        })}
      </div>
    </div>
  `;
  const btn = root.querySelector('[data-set-retry]');
  if (btn) {
    btn.addEventListener('click', () => {
      render(root, ctx).catch(() => {});
    });
  }
  toast(message, 'error');
}

/* ------------------------------------------------------------------- Render */

export async function render(root, ctx) {
  const title = L('Settings & Backup', 'সেটিংস ও ব্যাকআপ');
  const subtitle = L('Manage your shop profile and keep your data safe', 'আপনার দোকানের প্রোফাইল পরিচালনা করুন ও তথ্য নিরাপদে রাখুন');

  root.innerHTML = `
    <div class="page settings-page">
      <div class="set-loading">${spinner(L('Loading settings…', 'সেটিংস লোড হচ্ছে…'))}</div>
    </div>
  `;
  const loadingMarker = root.querySelector('.set-loading');

  let boot = null;
  try {
    boot = await api('app.bootstrap');
  } catch (err) {
    const st = ctx && ctx.state ? ctx.state : null;
    if (st && st.settings && st.meta) {
      boot = { settings: st.settings, categories: st.categories || [], meta: st.meta };
    } else {
      if (loadingMarker && loadingMarker.isConnected) {
        renderBootError(root, ctx, errMessage(err, L('Could not load settings.', 'সেটিংস লোড করা যায়নি।')));
      }
      return;
    }
  }
  // The user navigated away while bootstrap was loading — do not overwrite the new page.
  if (!loadingMarker || !loadingMarker.isConnected) return;
  if (!boot || typeof boot !== 'object') boot = {};

  const settings = boot.settings && typeof boot.settings === 'object' ? { ...boot.settings } : {};
  const meta = boot.meta && typeof boot.meta === 'object' ? { ...boot.meta } : {};
  if (ctx && ctx.state) {
    ctx.state.settings = settings;
    ctx.state.meta = meta;
    if (Array.isArray(boot.categories)) ctx.state.categories = boot.categories;
  }

  const vals = {
    shop_name: settings.shop_name ?? '',
    owner_name: settings.owner_name ?? '',
    shop_phone: settings.shop_phone ?? '',
    shop_address: settings.shop_address ?? '',
    invoice_prefix: settings.invoice_prefix || 'INV',
    low_stock_threshold: settings.low_stock_threshold ?? '5',
    language: settings.language === 'bn' ? 'bn' : 'en',
  };
  let initialLang = vals.language;
  const dataPath = String(meta.dbPath || meta.dataDir || '');
  const initialBackupDir = String(meta.backupDir || '');
  const lastBackupAt = meta.lastBackupAt || null;
  const version = String(meta.version || '1.0.0');

  const headerHtml = pageHeader({ title, subtitle });

  const privacyItems = [
    L('100% offline — no internet connection is ever needed.', '১০০% অফলাইন — কখনোই ইন্টারনেট সংযোগের প্রয়োজন নেই।'),
    L('Your shop data lives in a local SQLite database on this computer.', 'আপনার দোকানের তথ্য এই কম্পিউটারের স্থানীয় একটি SQLite ডাটাবেসে থাকে।'),
    L('Everything is stored inside Windows AppData and never leaves this PC.', 'সবকিছু উইন্ডোজের AppData ফোল্ডারে সংরক্ষিত থাকে, কখনো এই পিসি ছাড়ে না।'),
    L('No accounts, no sign-ups and no cloud sync.', 'কোনো অ্যাকাউন্ট নেই, সাইন-আপ নেই, ক্লাউড সিঙ্কও নেই।'),
  ];

  const shortcutRows = [
    { label: L('Search', 'খুঁজুন'), keys: ['Ctrl', 'K'] },
    { label: L('New sale', 'নতুন বিক্রয়'), keys: ['F2'] },
    { label: L('New purchase', 'নতুন ক্রয়'), keys: ['F4'] },
    { label: L('Switch pages', 'পাতা বদলান'), keys: ['Ctrl', '1', '…', '9'] },
    { label: L('Close dialog', 'ডায়ালগ বন্ধ করুন'), keys: ['Esc'] },
  ];

  root.innerHTML = `
    <div class="page settings-page">
      ${headerHtml}
      <div class="settings-grid">
        <div class="settings-main">

          <section class="card settings-card set-profile-card" aria-labelledby="set-profile-title">
            <div class="set-card-head">
              <span class="set-icon-tile" aria-hidden="true">${icon('sliders', 20)}</span>
              <div class="set-card-head-text">
                <h2 class="card-title" id="set-profile-title">${esc(L('Shop profile', 'দোকানের প্রোফাইল'))}</h2>
                <p class="card-sub">${esc(L('This information appears on receipts and reports.', 'এই তথ্য রিসিট ও রিপোর্টে দেখা যায়।'))}</p>
              </div>
            </div>
            <form id="set-profile-form" class="set-form" novalidate autocomplete="off">
              <div class="form-grid set-form-grid">
                <div class="field span-2">
                  <label class="label" for="set-shop-name">${esc(L('Shop name', 'দোকানের নাম'))} <span class="set-req" aria-hidden="true">*</span></label>
                  <input id="set-shop-name" name="shop_name" class="input" type="text" maxlength="80" value="${esc(vals.shop_name)}"
                    placeholder="${esc(L('e.g. Rahman General Store', 'যেমন: রহমান জেনারেল স্টোর'))}" required>
                  <div class="set-err" data-err-for="shop_name" aria-live="polite"></div>
                </div>
                <div class="field">
                  <label class="label" for="set-owner-name">${esc(L('Owner name', 'মালিকের নাম'))}</label>
                  <input id="set-owner-name" name="owner_name" class="input" type="text" maxlength="60" value="${esc(vals.owner_name)}"
                    placeholder="${esc(L('Optional', 'ঐচ্ছিক'))}">
                  <div class="set-err" data-err-for="owner_name" aria-live="polite"></div>
                </div>
                <div class="field">
                  <label class="label" for="set-phone">${esc(L('Shop phone', 'দোকানের ফোন'))}</label>
                  <input id="set-phone" name="shop_phone" class="input" type="tel" maxlength="20" inputmode="tel" value="${esc(vals.shop_phone)}" placeholder="01XXXXXXXXX">
                  <div class="set-err" data-err-for="shop_phone" aria-live="polite"></div>
                </div>
                <div class="field span-2">
                  <label class="label" for="set-address">${esc(L('Shop address', 'দোকানের ঠিকানা'))}</label>
                  <textarea id="set-address" name="shop_address" class="textarea set-textarea" rows="2" maxlength="200"
                    placeholder="${esc(L('Shown on receipts and reports', 'রিসিট ও রিপোর্টে দেখা যাবে'))}">${esc(vals.shop_address)}</textarea>
                  <div class="set-err" data-err-for="shop_address" aria-live="polite"></div>
                </div>
                <div class="span-2 set-trio">
                  <div class="field">
                    <label class="label" for="set-prefix">${esc(L('Invoice prefix', 'ইনভয়েস প্রিফিক্স'))} <span class="set-req" aria-hidden="true">*</span></label>
                    <input id="set-prefix" name="invoice_prefix" class="input set-mono" type="text" maxlength="8" value="${esc(vals.invoice_prefix)}"
                      placeholder="INV" autocapitalize="characters" spellcheck="false" required>
                    <div class="hint">${esc(L('1–8 characters: A–Z, 0–9 and dash.', '১–৮ অক্ষর: A–Z, 0–9 ও ড্যাশ।'))}</div>
                    <div class="set-err" data-err-for="invoice_prefix" aria-live="polite"></div>
                  </div>
                  <div class="field">
                    <label class="label" for="set-threshold">${esc(L('Low stock alert at', 'কম স্টকের সতর্কতা'))}</label>
                    <input id="set-threshold" name="low_stock_threshold" class="input set-mono" type="number" min="0" step="1" inputmode="numeric" value="${esc(vals.low_stock_threshold)}">
                    <div class="hint">${esc(L('Products at or below this stock are flagged as low.', 'এই স্টক বা কম হলে পণ্য কম স্টক হিসেবে চিহ্নিত হবে।'))}</div>
                    <div class="set-err" data-err-for="low_stock_threshold" aria-live="polite"></div>
                  </div>
                  <div class="field">
                    <label class="label" for="set-language">${esc(L('Language', 'ভাষা'))}</label>
                    <select id="set-language" name="language" class="select">
                      <option value="en"${vals.language === 'en' ? ' selected' : ''}>English</option>
                      <option value="bn"${vals.language === 'bn' ? ' selected' : ''}>বাংলা</option>
                    </select>
                    <div class="hint">${esc(L('Save changes to switch the whole app.', 'পুরো অ্যাপের ভাষা বদলাতে সংরক্ষণ করুন।'))}</div>
                    <div class="set-err" data-err-for="language" aria-live="polite"></div>
                  </div>
                </div>
              </div>
              <div class="set-form-foot">
                <span class="set-form-note">${icon('shield', 15)}<span>${esc(L('Saved on this computer only.', 'শুধু এই কম্পিউটারে সংরক্ষিত হয়।'))}</span></span>
                <button type="submit" class="btn btn-primary set-save-btn" id="set-save-profile">
                  ${icon('save', 17)}<span data-btn-label>${esc(L('Save changes', 'পরিবর্তন সংরক্ষণ'))}</span>
                </button>
              </div>
            </form>
          </section>

          <section class="card settings-card backup-card" aria-labelledby="backup-title">
            <div class="card-head backup-head">
              <div class="set-card-head">
                <span class="set-icon-tile" aria-hidden="true">${icon('shield', 20)}</span>
                <div class="set-card-head-text">
                  <h2 class="card-title" id="backup-title">${esc(L('Backup & restore', 'ব্যাকআপ ও পুনরুদ্ধার'))}</h2>
                  <p class="card-sub">${esc(L('Keep a complete copy of your shop data, ready whenever you need it.', 'দোকানের সব তথ্যের একটি পূর্ণ কপি রাখুন, প্রয়োজনের মুহূর্তে কাজে লাগবে।'))}</p>
                </div>
              </div>
              <span class="backup-status" id="backup-status"></span>
            </div>

            <div class="backup-hero">
              <div class="backup-hero-text">
                <div class="backup-hero-title">${icon('sparkles', 16)}<span>${esc(L('Quick backup', 'দ্রুত ব্যাকআপ'))}</span></div>
                <p>${esc(L('Saves your entire database as one file in the backup folder below. It takes just a second.', 'আপনার পুরো ডাটাবেস নিচের ব্যাকআপ ফোল্ডারে একটি ফাইল হিসেবে সেভ হয়। মাত্র এক সেকেন্ডের কাজ।'))}</p>
              </div>
              <div class="backup-hero-actions">
                <button type="button" class="btn btn-blue" data-action="backup-quick">
                  ${icon('shield', 17)}<span data-btn-label>${esc(L('Quick Backup', 'দ্রুত ব্যাকআপ'))}</span>
                </button>
                <button type="button" class="btn btn-outline" data-action="backup-save-as">
                  ${icon('download', 17)}<span data-btn-label>${esc(L('Save Backup As…', 'অন্যত্র ব্যাকআপ সংরক্ষণ…'))}</span>
                </button>
              </div>
            </div>

            <div class="backup-paths">
              <div class="backup-path-row">
                <div class="backup-path-label">
                  <span class="backup-path-title">${icon('database', 15)}<span>${esc(L('Data location', 'তথ্যের অবস্থান'))}</span></span>
                  <span class="backup-path-hint">${esc(L('Your live database on this computer.', 'এই কম্পিউটারে আপনার মূল ডাটাবেস।'))}</span>
                </div>
                <div class="backup-path-ctrl">
                  <code class="path-box" title="${esc(dataPath)}">${esc(dataPath || '—')}</code>
                  <button type="button" class="btn btn-outline btn-sm" data-action="open-data-folder">
                    ${icon('folder', 16)}<span data-btn-label>${esc(L('Open data folder', 'ডেটা ফোল্ডার খুলুন'))}</span>
                  </button>
                </div>
              </div>
              <div class="backup-path-row">
                <div class="backup-path-label">
                  <span class="backup-path-title">${icon('folder', 15)}<span>${esc(L('Backup folder', 'ব্যাকআপ ফোল্ডার'))}</span></span>
                  <span class="backup-path-hint">${esc(L('Quick backups are saved here.', 'দ্রুত ব্যাকআপ এখানে সংরক্ষিত হয়।'))}</span>
                </div>
                <div class="backup-path-ctrl">
                  <code class="path-box" id="backup-dir-path" title="${esc(initialBackupDir)}">${esc(initialBackupDir || '—')}</code>
                  <div class="backup-path-btns">
                    <button type="button" class="btn btn-outline btn-sm" data-action="backup-choose-folder">
                      ${icon('folder', 16)}<span data-btn-label>${esc(L('Choose folder', 'ফোল্ডার বাছুন'))}</span>
                    </button>
                    <button type="button" class="btn btn-ghost btn-sm" data-action="backup-open-folder">
                      ${icon('external', 16)}<span data-btn-label>${esc(L('Open folder', 'ফোল্ডার খুলুন'))}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="backup-restore-zone">
              <div class="backup-restore-text">
                <span class="backup-restore-icon" aria-hidden="true">${icon('restore', 19)}</span>
                <div>
                  <div class="backup-restore-title">${esc(L('Restore from a backup file', 'ব্যাকআপ ফাইল থেকে পুনরুদ্ধার'))}</div>
                  <p>${esc(L('Choose a backup file to replace all current shop data. A safety copy of your current data is made first.', 'সব বর্তমান তথ্য বদলে দিতে একটি ব্যাকআপ ফাইল বাছুন। আগে বর্তমান তথ্যের একটি নিরাপত্তা কপি তৈরি করা হয়।'))}</p>
                </div>
              </div>
              <button type="button" class="btn btn-danger-soft" data-action="backup-restore">
                ${icon('restore', 17)}<span data-btn-label>${esc(L('Restore from Backup…', 'ব্যাকআপ থেকে পুনরুদ্ধার…'))}</span>
              </button>
            </div>

            <p class="backup-note">${icon('info', 15)}<span>${esc(L('Safety backups of your current data are kept automatically in local app data (7 copies). Everything works 100% offline.', 'আপনার বর্তমান তথ্যের নিরাপত্তা ব্যাকআপ স্থানীয় অ্যাপ ডেটায় স্বয়ংক্রিয়ভাবে রাখা হয় (৭টি কপি)। সবকিছু ১০০% অফলাইনে কাজ করে।'))}</span></p>
          </section>

        </div>

        <aside class="settings-side">

          <section class="card settings-card backup-recent-card" aria-labelledby="recent-title">
            <div class="card-head backup-recent-head">
              <div class="set-card-head">
                <span class="set-icon-tile" aria-hidden="true">${icon('database', 20)}</span>
                <div class="set-card-head-text">
                  <h2 class="card-title" id="recent-title">${esc(L('Recent backups', 'সাম্প্রতিক ব্যাকআপ'))}</h2>
                  <p class="card-sub">${esc(L('Your latest backup files, newest first.', 'আপনার সাম্প্রতিক ব্যাকআপ ফাইল, নতুনটি আগে।'))}</p>
                </div>
              </div>
              <button type="button" class="icon-btn backup-refresh-btn" data-action="backup-refresh"
                aria-label="${esc(L('Refresh backups', 'ব্যাকআপ তালিকা রিফ্রেশ করুন'))}" title="${esc(L('Refresh backups', 'ব্যাকআপ তালিকা রিফ্রেশ করুন'))}">${icon('refresh', 18)}</button>
            </div>
            <div class="backup-list-wrap" id="backup-list-wrap" aria-live="polite">${spinner()}</div>
          </section>

          <section class="card settings-card set-privacy-card" aria-labelledby="set-privacy-title">
            <div class="set-card-head">
              <span class="set-icon-tile set-icon-tile-white" aria-hidden="true">${icon('shield', 20)}</span>
              <div class="set-card-head-text">
                <h2 class="card-title" id="set-privacy-title">${esc(L('Data & privacy', 'তথ্য ও গোপনীয়তা'))}</h2>
                <p class="card-sub">${esc(L('Private by design and offline by default.', 'শুরু থেকেই ব্যক্তিগত, স্বভাবতই অফলাইন।'))}</p>
              </div>
            </div>
            <ul class="privacy-list">
              ${privacyItems.map((text) => `<li class="privacy-item"><span class="privacy-check" aria-hidden="true">${icon('check', 13)}</span><span>${esc(text)}</span></li>`).join('')}
            </ul>
          </section>

          <section class="card settings-card set-shortcuts-card" aria-labelledby="set-shortcuts-title">
            <div class="set-card-head">
              <span class="set-icon-tile" aria-hidden="true">${icon('help', 20)}</span>
              <div class="set-card-head-text">
                <h2 class="card-title" id="set-shortcuts-title">${esc(L('Keyboard shortcuts', 'কিবোর্ড শর্টকাট'))}</h2>
                <p class="card-sub">${esc(L('Move around HISAB without touching the mouse.', 'মাউস ছাড়াই HISAB-এ কাজ করুন।'))}</p>
              </div>
            </div>
            <div class="shortcut-rows">
              ${shortcutRows.map((row) => `
                <div class="shortcut-row">
                  <span class="shortcut-row-label">${esc(row.label)}</span>
                  <span class="shortcut-keys">${row.keys.map((k) => (`…`.includes(k) || k === '…' ? `<span class="shortcut-dots" aria-hidden="true">…</span>` : `<kbd>${esc(k)}</kbd>`)).join('')}</span>
                </div>`).join('')}
            </div>
          </section>

        </aside>
      </div>

      <footer class="set-about">
        ${icon('shoppingBag', 15)}
        <span>${esc(L(
          `HISAB v${version} · Made for Bangladeshi shop owners · Data stays on this computer.`,
          `HISAB v${version} · বাংলাদেশের দোকানদারদের জন্য তৈরি · তথ্য এই কম্পিউটারেই থাকে।`,
        ))}</span>
      </footer>
    </div>
  `;

  const page = root.querySelector('.settings-page');
  if (!page) return;
  const form = page.querySelector('#set-profile-form');
  const saveBtn = page.querySelector('#set-save-profile');
  const statusEl = page.querySelector('#backup-status');
  const dirEl = page.querySelector('#backup-dir-path');
  const listWrap = page.querySelector('#backup-list-wrap');
  const refreshBtn = page.querySelector('.backup-refresh-btn');

  /* ----------------------------------------------------- Shop profile form */

  let saving = false;

  function setFieldError(name, message) {
    const slot = form.querySelector(`[data-err-for="${name}"]`);
    const control = form.querySelector(`[name="${name}"]`);
    const on = Boolean(message);
    if (slot) {
      slot.textContent = message || '';
      slot.classList.toggle('show', on);
    }
    if (control) {
      control.classList.toggle('is-invalid', on);
      if (on) control.setAttribute('aria-invalid', 'true');
      else control.removeAttribute('aria-invalid');
    }
  }

  function clearAllErrors() {
    form.querySelectorAll('[data-err-for]').forEach((slot) => {
      slot.textContent = '';
      slot.classList.remove('show');
    });
    form.querySelectorAll('.is-invalid').forEach((el) => {
      el.classList.remove('is-invalid');
      el.removeAttribute('aria-invalid');
    });
  }

  function setFormValues(values) {
    for (const key of ['shop_name', 'owner_name', 'shop_phone', 'shop_address', 'invoice_prefix', 'low_stock_threshold', 'language']) {
      const el = form.querySelector(`[name="${key}"]`);
      if (el && values[key] !== undefined) el.value = values[key];
    }
  }

  form.addEventListener('input', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    const name = t.getAttribute('name');
    if (!name) return;
    if (name === 'invoice_prefix' && t instanceof HTMLInputElement) {
      const start = typeof t.selectionStart === 'number' ? t.selectionStart : t.value.length;
      const upper = t.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8);
      if (upper !== t.value) {
        t.value = upper;
        try {
          const pos = Math.min(start, upper.length);
          t.setSelectionRange(pos, pos);
        } catch { /* ignore */ }
      }
    }
    setFieldError(name, '');
  });

  form.addEventListener('change', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    const name = t.getAttribute('name');
    if (name) setFieldError(name, '');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saving) return;
    clearAllErrors();

    const raw = (name) => {
      const el = form.querySelector(`[name="${name}"]`);
      return el ? String(el.value ?? '') : '';
    };
    const shopName = raw('shop_name').replace(/\s+/g, ' ').trim();
    const ownerName = raw('owner_name').replace(/\s+/g, ' ').trim();
    const phone = toAsciiDigits(raw('shop_phone')).replace(/\s+/g, ' ').trim();
    const address = raw('shop_address').trim();
    const prefix = raw('invoice_prefix').trim().toUpperCase();
    const thresholdRaw = toAsciiDigits(raw('low_stock_threshold')).trim();
    const language = raw('language') === 'bn' ? 'bn' : 'en';

    const errors = {};
    if (!shopName) errors.shop_name = L('Shop name is required.', 'দোকানের নাম লেখা আবশ্যক।');
    else if (shopName.length > 80) errors.shop_name = L('Shop name must be 80 characters or fewer.', 'দোকানের নাম ৮০ অক্ষরের বেশি হতে পারবে না।');
    if (ownerName.length > 60) errors.owner_name = L('Owner name must be 60 characters or fewer.', 'মালিকের নাম ৬০ অক্ষরের বেশি হতে পারবে না।');
    if (phone && !/^[0-9+\-\s()]{6,20}$/.test(phone)) errors.shop_phone = L('Enter a valid phone number (6–20 digits).', 'সঠিক ফোন নম্বর লিখুন (৬–২০ অঙ্ক)।');
    if (address.length > 200) errors.shop_address = L('Address must be 200 characters or fewer.', 'ঠিকানা ২০০ অক্ষরের বেশি হতে পারবে না।');
    if (!prefix) errors.invoice_prefix = L('Invoice prefix is required.', 'ইনভয়েস প্রিফিক্স আবশ্যক।');
    else if (!/^(?=.*[A-Z0-9])[A-Z0-9-]{1,8}$/.test(prefix)) errors.invoice_prefix = L('Use 1–8 uppercase letters, numbers or dashes.', '১–৮টি বড় হাতের অক্ষর, সংখ্যা বা ড্যাশ ব্যবহার করুন।');

    let threshold = NaN;
    if (thresholdRaw === '' || !/^\d+$/.test(thresholdRaw)) {
      errors.low_stock_threshold = L('Enter a whole number, 0 or more.', '০ বা তার বেশি একটি পূর্ণসংখ্যা লিখুন।');
    } else {
      threshold = Number(thresholdRaw);
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1000000) {
        errors.low_stock_threshold = L('Enter a whole number between 0 and 1,000,000.', '০ থেকে ১০,০০,০০০-এর মধ্যে একটি পূর্ণসংখ্যা লিখুন।');
      }
    }

    const order = ['shop_name', 'owner_name', 'shop_phone', 'shop_address', 'invoice_prefix', 'low_stock_threshold', 'language'];
    let firstInvalid = null;
    for (const key of order) {
      if (errors[key]) {
        setFieldError(key, errors[key]);
        if (!firstInvalid) firstInvalid = key;
      }
    }
    // Show normalized prefix even when validation fails so the user sees what was checked.
    const prefixEl = form.querySelector('[name="invoice_prefix"]');
    if (prefixEl) prefixEl.value = prefix;
    if (firstInvalid) {
      const control = form.querySelector(`[name="${firstInvalid}"]`);
      if (control && typeof control.focus === 'function') control.focus();
      return;
    }

    const payload = {
      shop_name: shopName,
      owner_name: ownerName,
      shop_phone: phone,
      shop_address: address,
      invoice_prefix: prefix,
      low_stock_threshold: String(threshold),
      language,
    };
    const langChanged = language !== initialLang;

    saving = true;
    setBtnBusy(saveBtn, true, L('Saving…', 'সংরক্ষণ হচ্ছে…'));
    let updated;
    try {
      updated = await api('settings.update', payload);
    } catch (err) {
      saving = false;
      if (saveBtn && saveBtn.isConnected) setBtnBusy(saveBtn, false);
      toast(errMessage(err, L('Could not save settings.', 'সেটিংস সংরক্ষণ করা যায়নি।')), 'error');
      return;
    }

    const merged = updated && typeof updated === 'object' ? { ...settings, ...updated } : { ...settings, ...payload };
    if (ctx && ctx.state) ctx.state.settings = merged;
    if (page.isConnected) setFormValues(payload);
    Object.assign(vals, payload);
    initialLang = language;
    saving = false;
    if (saveBtn && saveBtn.isConnected) setBtnBusy(saveBtn, false);

    if (langChanged) {
      setLang(language);
      toast(L('Settings saved', 'সেটিংস সংরক্ষিত হয়েছে'));
      try {
        if (ctx && typeof ctx.reload === 'function') await ctx.reload();
        else if (ctx && typeof ctx.rerender === 'function') await ctx.rerender();
      } catch { /* app.js surfaces page-level errors */ }
      return;
    }
    toast(L('Settings saved', 'সেটিংস সংরক্ষিত হয়েছে'));
  });

  /* ----------------------------------------------------------- Backups state */

  const backupState = { dir: initialBackupDir, files: [], loading: false, loaded: false, error: '' };
  let backupSeq = 0;

  function syncBackupDir() {
    if (!dirEl) return;
    const dir = backupState.dir || '—';
    dirEl.textContent = dir;
    if (backupState.dir) dirEl.title = backupState.dir;
    else dirEl.removeAttribute('title');
  }

  function renderBackupStatus(mtime) {
    if (!statusEl) return;
    if (mtime) {
      statusEl.className = 'backup-status is-ok';
      statusEl.innerHTML = `${icon('checkCircle', 15)}<span>${esc(L('Last backup', 'সর্বশেষ ব্যাকআপ'))}: ${esc(relativeTime(mtime))}</span>`;
      statusEl.title = formatDateTime(mtime);
    } else {
      statusEl.className = 'backup-status is-none';
      statusEl.innerHTML = `${icon('alert', 15)}<span>${esc(L('No backup yet', 'এখনও কোনো ব্যাকআপ নেই'))}</span>`;
      statusEl.removeAttribute('title');
    }
  }

  function paintBackups() {
    if (!listWrap) return;
    if (backupState.error) {
      listWrap.innerHTML = `<div class="backup-list-msg">
        <span class="backup-list-msg-icon" aria-hidden="true">${icon('alert', 22)}</span>
        <p>${esc(backupState.error)}</p>
        <button type="button" class="btn btn-outline btn-sm" data-action="backup-refresh">${icon('refresh', 15)}<span>${esc(L('Try again', 'আবার চেষ্টা করুন'))}</span></button>
      </div>`;
      return;
    }
    const all = Array.isArray(backupState.files) ? backupState.files : [];
    const files = all.slice(0, 8);
    if (!files.length) {
      listWrap.innerHTML = `<div class="backup-empty">
        <span class="backup-empty-icon" aria-hidden="true">${icon('database', 22)}</span>
        <div class="backup-empty-title">${esc(L('No backups yet — create your first backup.', 'এখনও কোনো ব্যাকআপ নেই — প্রথম ব্যাকআপ তৈরি করুন।'))}</div>
        <p class="backup-empty-text">${esc(L('One click saves a full copy of your shop data to the backup folder.', 'এক ক্লিকেই দোকানের সব তথ্যের পূর্ণ কপি ব্যাকআপ ফোল্ডারে সেভ হয়ে যাবে।'))}</p>
        <button type="button" class="btn btn-soft btn-sm" data-action="backup-quick">${icon('shield', 15)}<span>${esc(L('Create backup', 'ব্যাকআপ তৈরি করুন'))}</span></button>
      </div>`;
      return;
    }
    const rows = files.map((f) => {
      const name = String(f && f.name ? f.name : '');
      const size = formatBytes(f && f.size);
      const when = formatDateTime(f && f.mtime);
      const path = String(f && f.path ? f.path : name);
      return `<li class="backup-file" title="${esc(path)}">
        <span class="backup-file-icon" aria-hidden="true">${icon('database', 18)}</span>
        <div class="backup-file-info">
          <div class="backup-file-name">${esc(name)}</div>
          <div class="backup-file-meta"><span>${esc(size)}</span><span class="backup-file-dot" aria-hidden="true">·</span><span>${esc(when)}</span></div>
        </div>
      </li>`;
    }).join('');
    listWrap.innerHTML = `<ul class="backup-list">${rows}</ul>${
      all.length > files.length
        ? `<p class="backup-more">${esc(L('Showing the 8 newest backups. Open the backup folder to see all.', 'নতুন ৮টি ব্যাকআপ দেখানো হচ্ছে। সব দেখতে ব্যাকআপ ফোল্ডার খুলুন।'))}</p>`
        : ''
    }`;
  }

  async function loadBackups() {
    const seq = ++backupSeq;
    backupState.loading = true;
    backupState.error = '';
    if (refreshBtn) {
      refreshBtn.classList.add('is-spinning');
      refreshBtn.setAttribute('aria-busy', 'true');
    }
    if (!backupState.loaded && listWrap) listWrap.innerHTML = spinner();
    try {
      const res = await api('backup.list', {});
      if (seq !== backupSeq || !page.isConnected) return;
      const dir = res && typeof res.dir === 'string' && res.dir ? res.dir : backupState.dir;
      backupState.dir = dir || '';
      backupState.files = res && Array.isArray(res.files) ? res.files : [];
      backupState.loaded = true;
      backupState.error = '';
      syncBackupDir();
      renderBackupStatus(backupState.files.length ? backupState.files[0].mtime : null);
      paintBackups();
    } catch (err) {
      if (seq !== backupSeq || !page.isConnected) return;
      const msg = errMessage(err, L('Could not load backups.', 'ব্যাকআপ তালিকা লোড করা যায়নি।'));
      if (!backupState.loaded) {
        backupState.error = msg;
        paintBackups();
      }
      toast(msg, 'error');
    } finally {
      if (seq === backupSeq) {
        backupState.loading = false;
        if (refreshBtn && refreshBtn.isConnected) {
          refreshBtn.classList.remove('is-spinning');
          refreshBtn.removeAttribute('aria-busy');
        }
      }
    }
  }

  /* --------------------------------------------------------- Backup actions */

  async function runQuickBackup(btn) {
    if (btn && btn.disabled) return;
    if (btn) setBtnBusy(btn, true, L('Backing up…', 'ব্যাকআপ হচ্ছে…'));
    let res;
    try {
      res = await api('backup.run', { mode: 'quick' });
    } catch (err) {
      if (btn && btn.isConnected) setBtnBusy(btn, false);
      toast(errMessage(err, L('Backup failed. Please try again.', 'ব্যাকআপ ব্যর্থ হয়েছে। আবার চেষ্টা করুন।')), 'error');
      return;
    }
    if (btn && btn.isConnected) setBtnBusy(btn, false);
    if (!page.isConnected) return;
    if (!res || res.canceled) return;
    toast(res.path
      ? L(`Backup saved to ${res.path}`, `ব্যাকআপ সংরক্ষণ হয়েছে: ${res.path}`)
      : L('Backup saved', 'ব্যাকআপ সংরক্ষিত হয়েছে'));
    if (res.createdAt) renderBackupStatus(res.createdAt);
    await loadBackups();
  }

  async function runSaveAsBackup(btn) {
    if (btn && btn.disabled) return;
    if (btn) setBtnBusy(btn, true, L('Saving…', 'সংরক্ষণ হচ্ছে…'));
    let res;
    try {
      res = await api('backup.run', { mode: 'saveAs' });
    } catch (err) {
      if (btn && btn.isConnected) setBtnBusy(btn, false);
      toast(errMessage(err, L('Backup failed. Please try again.', 'ব্যাকআপ ব্যর্থ হয়েছে। আবার চেষ্টা করুন।')), 'error');
      return;
    }
    if (btn && btn.isConnected) setBtnBusy(btn, false);
    if (!page.isConnected) return;
    if (!res || res.canceled) return;
    toast(res.path
      ? L(`Backup saved to ${res.path}`, `ব্যাকআপ সংরক্ষণ হয়েছে: ${res.path}`)
      : L('Backup saved', 'ব্যাকআপ সংরক্ষিত হয়েছে'));
    await loadBackups();
  }

  async function chooseFolder(btn) {
    if (btn && btn.disabled) return;
    if (btn) setBtnBusy(btn, true);
    let res;
    try {
      res = await api('backup.chooseFolder', {});
    } catch (err) {
      if (btn && btn.isConnected) setBtnBusy(btn, false);
      toast(errMessage(err, L('Could not change the backup folder.', 'ব্যাকআপ ফোল্ডার বদলানো যায়নি।')), 'error');
      return;
    }
    if (btn && btn.isConnected) setBtnBusy(btn, false);
    if (!page.isConnected) return;
    if (!res || res.canceled) return;
    if (res.backupDir) {
      backupState.dir = String(res.backupDir);
      backupState.files = [];
      backupState.loaded = false;
      backupState.error = '';
      backupState.loading = true;
      syncBackupDir();
      if (listWrap) listWrap.innerHTML = spinner();
      if (ctx && ctx.state && ctx.state.settings) {
        ctx.state.settings = { ...ctx.state.settings, backup_dir: backupState.dir };
      }
    }
    toast(L('Backup folder updated', 'ব্যাকআপ ফোল্ডার হালনাগাদ হয়েছে'));
    await loadBackups();
  }

  async function openBackupFolder(btn) {
    if (btn && btn.disabled) return;
    if (btn) setBtnBusy(btn, true);
    try {
      const res = await api('backup.openFolder', {});
      if (res && res.opened === false) toast(L('Could not open the backup folder.', 'ব্যাকআপ ফোল্ডার খোলা যায়নি।'), 'error');
    } catch (err) {
      toast(errMessage(err, L('Could not open the backup folder.', 'ব্যাকআপ ফোল্ডার খোলা যায়নি।')), 'error');
    } finally {
      if (btn && btn.isConnected) setBtnBusy(btn, false);
    }
  }

  async function openDataFolder(btn) {
    if (btn && btn.disabled) return;
    if (btn) setBtnBusy(btn, true);
    try {
      const res = await api('app.openDataFolder', {});
      if (res && res.opened === false) toast(L('Could not open the data folder.', 'ডেটা ফোল্ডার খোলা যায়নি।'), 'error');
    } catch (err) {
      toast(errMessage(err, L('Could not open the data folder.', 'ডেটা ফোল্ডার খোলা যায়নি।')), 'error');
    } finally {
      if (btn && btn.isConnected) setBtnBusy(btn, false);
    }
  }

  async function runRestoreBackup(btn) {
    if (btn && btn.disabled) return;
    const confirmMessage = L(
      '<p>Restoring replaces <strong>all current shop data</strong> — products, sales, purchases, customers, suppliers, expenses and settings — with the data from the backup file you choose.</p>'
        + '<p class="backup-confirm-note">A safety backup of your current data is created automatically before restoring, so you can go back if needed.</p>',
      '<p>পুনরুদ্ধার করলে <strong>বর্তমান সব তথ্য</strong> — পণ্য, বিক্রয়, ক্রয়, গ্রাহক, সরবরাহকারী, খরচ ও সেটিংস — মুছে গিয়ে আপনি যে ব্যাকআপ ফাইল বাছবেন তার তথ্য বসে যাবে।</p>'
        + '<p class="backup-confirm-note">পুনরুদ্ধারের আগে আপনার বর্তমান তথ্যের একটি নিরাপত্তা ব্যাকআপ স্বয়ংক্রিয়ভাবে তৈরি হবে, যাতে প্রয়োজনে ফিরে যেতে পারেন।</p>',
    );
    const ok = await confirmDialog({
      title: L('Restore from backup?', 'ব্যাকআপ থেকে পুনরুদ্ধার করবেন?'),
      message: confirmMessage,
      confirmText: L('Choose backup file', 'ব্যাকআপ ফাইল বাছুন'),
      cancelText: L('Cancel', 'বাতিল'),
      tone: 'danger',
    });
    if (!ok) return;
    if (btn && btn.isConnected) setBtnBusy(btn, true, L('Restoring…', 'পুনরুদ্ধার হচ্ছে…'));

    let res;
    try {
      res = await api('backup.restore', {});
    } catch (err) {
      if (btn && btn.isConnected) setBtnBusy(btn, false);
      toast(errMessage(err, L('Restore failed. Your current data was not changed.', 'পুনরুদ্ধার ব্যর্থ হয়েছে। আপনার বর্তমান তথ্য অপরিবর্তিত আছে।')), 'error');
      return;
    }
    if (!res || res.canceled || !res.restored) {
      if (btn && btn.isConnected) setBtnBusy(btn, false);
      return;
    }

    const source = String(res.sourceFile || '');
    const safety = String(res.safetyBackup || '');
    const okMessage = L(
      '<p>Your shop data has been restored from the backup. HISAB will now reload with the restored data.</p>'
        + (source ? `<p class="backup-alert-meta"><span class="backup-alert-label">Restored from</span><code class="backup-alert-path">${esc(source)}</code></p>` : '')
        + (safety ? `<p class="backup-alert-meta"><span class="backup-alert-label">Safety copy of your previous data</span><code class="backup-alert-path">${esc(safety)}</code></p>` : ''),
      '<p>আপনার দোকানের তথ্য ব্যাকআপ থেকে সফলভাবে পুনরুদ্ধার হয়েছে। HISAB এখন পুনরুদ্ধার করা তথ্যসহ রিলোড হবে।</p>'
        + (source ? `<p class="backup-alert-meta"><span class="backup-alert-label">যে ফাইল থেকে পুনরুদ্ধার হয়েছে</span><code class="backup-alert-path">${esc(source)}</code></p>` : '')
        + (safety ? `<p class="backup-alert-meta"><span class="backup-alert-label">আগের তথ্যের নিরাপত্তা কপি</span><code class="backup-alert-path">${esc(safety)}</code></p>` : ''),
    );
    await alertDialog({
      title: L('Backup restored', 'ব্যাকআপ পুনরুদ্ধার সম্পন্ন'),
      message: okMessage,
      buttonText: L('Continue', 'এগিয়ে যান'),
    });

    try {
      if (ctx && typeof ctx.reload === 'function') await ctx.reload();
      else if (ctx && typeof ctx.rerender === 'function') await ctx.rerender();
    } catch { /* app.js surfaces page-level errors */ }
    if (btn && btn.isConnected) setBtnBusy(btn, false);
  }

  /* ---------------------------------------------------------------- Events */

  page.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const hit = target.closest('[data-action]');
    if (!hit || !page.contains(hit)) return;
    const action = hit.getAttribute('data-action');
    if (action === 'backup-quick') runQuickBackup(hit);
    else if (action === 'backup-save-as') runSaveAsBackup(hit);
    else if (action === 'backup-restore') runRestoreBackup(hit);
    else if (action === 'backup-choose-folder') chooseFolder(hit);
    else if (action === 'backup-open-folder') openBackupFolder(hit);
    else if (action === 'open-data-folder') openDataFolder(hit);
    else if (action === 'backup-refresh') loadBackups();
  });

  /* ---------------------------------------------------------- Initial state */

  renderBackupStatus(lastBackupAt);
  syncBackupDir();
  paintBackups();
  loadBackups();
}
