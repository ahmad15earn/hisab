// HISAB — i18n & formatting helpers (module state, defaults to English)

let currentLang = 'en';

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BN_MONTHS = ['জানু', 'ফেব', 'মার্চ', 'এপ্রি', 'মে', 'জুন', 'জুল', 'আগ', 'সেপ', 'অক্টো', 'নভে', 'ডিসে'];
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const BN_WEEKDAYS = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'];

export function getLang() {
  return currentLang;
}

export function setLang(lang) {
  currentLang = lang === 'bn' ? 'bn' : 'en';
  return currentLang;
}

export function L(en, bn) {
  return currentLang === 'bn' ? bn : en;
}

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function toBnDigits(value) {
  return String(value ?? '').replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]);
}

function localizeDigits(str) {
  return currentLang === 'bn' ? toBnDigits(str) : String(str);
}

function toNumber(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function roundTo(value, decimals) {
  const f = 10 ** decimals;
  return Math.round((Math.abs(value) + Number.EPSILON) * f) / f;
}

/** Indian grouping: 125000 -> "1,25,000" */
function groupIndian(intStr) {
  if (intStr.length <= 3) return intStr;
  const last3 = intStr.slice(-3);
  let rest = intStr.slice(0, -3);
  const parts = [];
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest.length) parts.unshift(rest);
  return parts.join(',') + ',' + last3;
}

function resolveDecimals(value, decimals) {
  if (decimals === 'auto' || decimals === undefined || decimals === null) {
    return Math.abs(value - Math.round(value)) < 0.005 ? 0 : 2;
  }
  const d = Number(decimals);
  return Number.isFinite(d) && d >= 0 ? Math.min(6, Math.floor(d)) : 0;
}

function formatFixedLocalized(absValue, decimals) {
  const s = absValue.toFixed(decimals);
  const [intPart, decPart] = s.split('.');
  let out = groupIndian(intPart);
  if (decPart) out += '.' + decPart;
  return localizeDigits(out);
}

export function formatNumber(value, decimals = 'auto') {
  const n = toNumber(value);
  const negative = n < -1e-9;
  const d = resolveDecimals(n, decimals);
  const abs = roundTo(Math.abs(n), d);
  return (negative ? '-' : '') + formatFixedLocalized(abs, d);
}

export function formatMoney(value, decimals = 'auto') {
  const n = toNumber(value);
  const negative = n < -1e-9;
  const d = resolveDecimals(n, decimals);
  const abs = roundTo(Math.abs(n), d);
  return `${negative ? '-' : ''}৳ ${formatFixedLocalized(abs, d)}`;
}

export function formatQty(value) {
  const n = toNumber(value);
  const negative = n < -1e-9;
  const abs = roundTo(Math.abs(n), 2);
  let s = abs.toFixed(2).replace(/\.?0+$/, '');
  if (!s) s = '0';
  const [intPart, decPart] = s.split('.');
  let out = groupIndian(intPart);
  if (decPart) out += '.' + decPart;
  return (negative ? '-' : '') + localizeDigits(out);
}

/** Parses local datetime strings (YYYY-MM-DD[ HH:mm[:ss]]) and ISO strings. */
function parseDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const str = String(value).trim();
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/);
  if (m) {
    const d = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] || 0),
      Number(m[5] || 0),
      Number(m[6] || 0)
    );
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatDate(value, withYear = true) {
  const d = parseDate(value);
  if (!d) return '—';
  const day = localizeDigits(pad2(d.getDate()));
  const month = currentLang === 'bn' ? BN_MONTHS[d.getMonth()] : EN_MONTHS[d.getMonth()];
  const base = `${day} ${month}`;
  return withYear ? `${base} ${localizeDigits(d.getFullYear())}` : base;
}

export function formatTime(value) {
  const d = parseDate(value);
  if (!d) return '—';
  let h = d.getHours();
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const minutes = pad2(d.getMinutes());
  return localizeDigits(`${h}:${minutes}`) + ' ' + suffix;
}

export function formatDateTime(value) {
  const d = parseDate(value);
  if (!d) return '—';
  return `${formatDate(d, true)} · ${formatTime(d)}`;
}

export function relativeTime(value) {
  const d = parseDate(value);
  if (!d) return '';
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 45) return L('Just now', 'এইমাত্র');
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return currentLang === 'bn' ? `${toBnDigits(mins)} মিনিট আগে` : `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return currentLang === 'bn' ? `${toBnDigits(hrs)} ঘণ্টা আগে` : `${hrs} hr ago`;
  const startOfDay = (dt) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
  if (dayDiff <= 1) return L('Yesterday', 'গতকাল');
  if (dayDiff < 7) return currentLang === 'bn' ? `${toBnDigits(dayDiff)} দিন আগে` : `${dayDiff} days ago`;
  return formatDate(d, true);
}

export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function addDays(dateStr, n) {
  const m = String(dateStr || todayStr()).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return todayStr();
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  d.setDate(d.getDate() + Number(n || 0));
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function localDateOf(datetimeStr) {
  return String(datetimeStr ?? '').slice(0, 10);
}

export function initials(name) {
  const text = String(name ?? '').trim();
  if (!text) return '';
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (Array.from(words[0])[0] + Array.from(words[1])[0]).toUpperCase();
  }
  return Array.from(text).slice(0, 2).join('').toUpperCase();
}

/** Short weekday label ('Sun'..'Sat' / localized) for YYYY-MM-DD. */
export function weekdayShort(dateStr) {
  const d = parseDate(dateStr);
  if (!d) return '';
  return currentLang === 'bn' ? BN_WEEKDAYS[d.getDay()] : EN_WEEKDAYS[d.getDay()];
}

/** Localized short month names for chart labels. */
export function monthShort(monthIndex) {
  const i = ((Number(monthIndex) % 12) + 12) % 12;
  return currentLang === 'bn' ? BN_MONTHS[i] : EN_MONTHS[i];
}

/** Localize digits inside an arbitrary label such as "1–5" when Bangla is active. */
export function localizeText(str) {
  return localizeDigits(String(str ?? ''));
}
