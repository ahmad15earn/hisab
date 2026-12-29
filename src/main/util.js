'use strict';

/**
 * Shared pure helpers for HISAB main-process modules (no Electron imports).
 */

class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserError';
    this.isUserError = true;
  }
}

function fail(message) {
  throw new UserError(message);
}

const pad2 = (n) => String(n).padStart(2, '0');

/** Local YYYY-MM-DD (never UTC — business dates are local). */
function localDateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Local YYYY-MM-DD HH:mm:ss. */
function localDateTimeStr(d = new Date()) {
  return `${localDateStr(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** Strict YYYY-MM-DD real-calendar-date check. */
function isValidDateStr(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 1900 || y > 2999 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function requireDateStr(value, label = 'Date') {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!isValidDateStr(s)) fail(`${label} must be a valid date (YYYY-MM-DD).`);
  return s;
}

function dateObj(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(s, n) {
  const d = dateObj(s);
  d.setDate(d.getDate() + n);
  return localDateStr(d);
}

/** Whole days from a to b (positive when b is later). DST safe via UTC. */
function daysBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

/** Normalize a datetime input to 'YYYY-MM-DD HH:mm:ss' (local). Date-only keeps today's clock time. */
function normalizeDateTime(value, label = 'Date') {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return localDateTimeStr();
  }
  if (typeof value !== 'string') fail(`${label} is not valid.`);
  const s = value.trim();
  if (isValidDateStr(s)) {
    const now = new Date();
    return `${s} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  }
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (!m) fail(`${label} is not valid.`);
  if (!isValidDateStr(m[1])) fail(`${label} is not valid.`);
  const hh = Number(m[2]);
  const mi = Number(m[3]);
  const ss = m[4] === undefined ? 0 : Number(m[4]);
  if (hh > 23 || mi > 59 || ss > 59) fail(`${label} is not valid.`);
  return `${m[1]} ${pad2(hh)}:${pad2(mi)}:${pad2(ss)}`;
}

function roundTo(x, decimals) {
  const f = 10 ** decimals;
  const sign = x < 0 ? -1 : 1;
  const v = (sign * Math.round((Math.abs(x) + Number.EPSILON) * f)) / f;
  return v === 0 ? 0 : v;
}

const round2 = (x) => roundTo(Number(x) || 0, 2);
const round6 = (x) => roundTo(Number(x) || 0, 6);

function isBlank(v) {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/** Parse a finite number; accepts numeric strings from forms. */
function num(value, label, def) {
  if (isBlank(value)) {
    if (def !== undefined) return def;
    fail(`${label} is required.`);
  }
  if (typeof value === 'boolean' || typeof value === 'object') fail(`${label} must be a valid number.`);
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n)) fail(`${label} must be a valid number.`);
  return n;
}

function toId(value, label = 'Record') {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) fail(`${label} not found.`);
  return n;
}

/** Escape LIKE wildcards; pair with ESCAPE '\\'. */
function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, '\\$&');
}

function likePattern(s) {
  return `%${escapeLike(s)}%`;
}

function moneyEn(n, decimals = 2) {
  const v = round2(n);
  const abs = Math.abs(v);
  const hasDecimals = Math.abs(abs - Math.round(abs)) > 1e-9;
  const digits = hasDecimals || decimals === 2 ? 2 : 0;
  const body = abs.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: decimals === 0 ? 0 : 2 });
  return `${v < 0 ? '-৳ ' : '৳ '}${body}`;
}

function fmtQty(n) {
  const v = round6(Number(n) || 0);
  return String(Number(v.toFixed(6)));
}

function escHtml(v) {
  return String(v === undefined || v === null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ------------------------------ CSV ------------------------------ */

function csvCell(v) {
  if (v === undefined || v === null) return '';
  let s = String(v);
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

function csvRows(rows) {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

/** UTF-8 BOM + CRLF document so Excel opens Bangla text correctly. */
function csvDocument(rows) {
  return `\uFEFF${csvRows(rows)}\r\n`;
}

/* ------------------------------ Calendar ------------------------------ */

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function startOfWeek(dateStr) {
  const d = dateObj(dateStr);
  const dow = d.getDay(); // 0 Sun .. 6 Sat
  const offset = (dow + 6) % 7; // Monday = 0
  return addDays(dateStr, -offset);
}

function monthRange(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  const from = `${y}-${pad2(m)}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  return { from, to: `${y}-${pad2(m)}-${pad2(lastDay)}` };
}

function prevMonthRange(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return monthRange(`${py}-${pad2(pm)}-01`);
}

function yearRange(dateStr) {
  const y = Number(dateStr.slice(0, 4));
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

/** Calendar range for list filters: today | week (Mon–Sun) | month | null (all). */
function calendarRange(range, today = localDateStr()) {
  if (range === 'today') return { from: today, to: today };
  if (range === 'week') {
    const from = startOfWeek(today);
    return { from, to: addDays(from, 6) };
  }
  if (range === 'month') return monthRange(today);
  return null;
}

function prettyDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${d} ${MONTHS_SHORT[m - 1]} ${y}`;
}

function prettyDateTime(dtStr) {
  if (!dtStr) return '';
  const [datePart, timePart] = String(dtStr).split(' ');
  const base = isValidDateStr(datePart) ? prettyDate(datePart) : datePart;
  if (!timePart) return base;
  const [hh, mm] = timePart.split(':').map(Number);
  const ampm = hh >= 12 ? 'PM' : 'AM';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${base}, ${h12}:${pad2(mm)} ${ampm}`;
}

/** Human-friendly translation of raw SQLite errors (never leaks stacks). */
function translateError(err) {
  if (!err) return 'Something went wrong. Please try again.';
  if (err.isUserError) return err.message;
  const msg = String(err.message || '');
  if (/UNIQUE constraint failed: products\.sku/i.test(msg)) return 'This SKU is already used by another product.';
  if (/UNIQUE constraint failed: categories\.name/i.test(msg)) return 'A category with this name already exists.';
  if (/UNIQUE constraint failed: sales\.invoice_no|UNIQUE constraint failed: purchases\.invoice_no/i.test(msg)) return 'An invoice with this number already exists. Please try again.';
  if (/UNIQUE constraint failed/i.test(msg)) return 'A record with the same unique value already exists.';
  if (/FOREIGN KEY constraint failed/i.test(msg)) return 'This record is linked to other data and cannot be changed.';
  if (/CHECK constraint failed/i.test(msg)) return 'Some of the entered values are not allowed.';
  if (/NOT NULL constraint failed/i.test(msg)) return 'Please fill in all required fields.';
  if (/database is locked|SQLITE_BUSY|database table is locked/i.test(msg)) return 'The database is busy. Please try again in a moment.';
  if (/readonly|SQLITE_READONLY/i.test(msg)) return 'The database file is read-only. Check folder permissions and try again.';
  if (/no such table|no such column|malformed|SQLITE_CORRUPT|not a database/i.test(msg)) return 'The data file could not be read. Please restore a backup from Settings.';
  if (/disk I\/O|SQLITE_FULL|no space left/i.test(msg)) return 'The disk could not be written. Check free space and try again.';
  return 'Something went wrong. Please try again.';
}

module.exports = {
  UserError,
  fail,
  localDateStr,
  localDateTimeStr,
  isValidDateStr,
  requireDateStr,
  dateObj,
  addDays,
  daysBetween,
  normalizeDateTime,
  round2,
  round6,
  roundTo,
  isBlank,
  num,
  toId,
  escapeLike,
  likePattern,
  moneyEn,
  fmtQty,
  escHtml,
  csvCell,
  csvRows,
  csvDocument,
  MONTHS_SHORT,
  WEEKDAYS_SHORT,
  startOfWeek,
  monthRange,
  prevMonthRange,
  yearRange,
  calendarRange,
  prettyDate,
  prettyDateTime,
  translateError,
};
