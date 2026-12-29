import { api } from '../api.js';
import { icon } from '../icons.js';
import { L, formatMoney, formatNumber, formatQty, formatDate, todayStr, addDays, esc } from '../i18n.js';
import { toast, openModal, closeModal, confirmDialog, alertDialog, pageHeader, emptyState, badge, spinner } from '../ui.js';

/* ------------------------------------------------------------------ */
/*  HISAB — Reports & Analytics                                        */
/* ------------------------------------------------------------------ */

const DONUT_COLORS = ['#2F8BFF', '#101114', '#F59E0B', '#12B76A', '#9CC8FF'];
const OTHER_COLOR = '#CBD5E1';
const PM_TONES = ['sky', 'dark', 'green', 'amber', 'mid'];

const PRESETS = [
  ['today', () => L('Today', 'আজ')],
  ['7d', () => L('7 days', '৭ দিন')],
  ['month', () => L('This month', 'এই মাস')],
  ['last_month', () => L('Last month', 'গত মাস')],
  ['year', () => L('This year', 'এই বছর')],
  ['custom', () => L('Custom', 'কাস্টম')],
];

/* ---------------------------- helpers ----------------------------- */

const num = (v, fb = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
};

function fmtPct(x) {
  const v = Math.round(num(x) * 10) / 10;
  return `${formatNumber(v, Number.isInteger(v) ? 0 : 1)}%`;
}

function isValidDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function daysBetween(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 1;
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}

function presetRange(preset) {
  const today = todayStr();
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case '7d':
      return { from: addDays(today, -6), to: today };
    case 'last_month': {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      const mm = String(pm).padStart(2, '0');
      return { from: `${py}-${mm}-01`, to: `${py}-${mm}-${String(lastDay).padStart(2, '0')}` };
    }
    case 'year':
      return { from: `${y}-01-01`, to: today };
    case 'month':
    default:
      return { from: `${today.slice(0, 8)}01`, to: today };
  }
}

function rangeDatesText(from, to) {
  return from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`;
}

function rangeText(from, to) {
  const days = daysBetween(from, to);
  const n = formatNumber(days, 0);
  return `${rangeDatesText(from, to)} · ${L(`${n} ${days === 1 ? 'day' : 'days'}`, `${n} দিন`)}`;
}

function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = Array.from(parts[0])[0] || '';
  const last = parts.length > 1 ? (Array.from(parts[parts.length - 1])[0] || '') : '';
  return (first + last).toUpperCase();
}

function methodInfo(raw) {
  const key = String(raw || '').trim().toLowerCase();
  const map = {
    cash: { label: L('Cash', 'ক্যাশ'), ico: 'banknote' },
    bkash: { label: L('bKash', 'বিকাশ'), ico: 'phone' },
    nagad: { label: L('Nagad', 'নগদ'), ico: 'phone' },
    rocket: { label: L('Rocket', 'রকেট'), ico: 'phone' },
    card: { label: L('Card', 'কার্ড'), ico: 'creditCard' },
    bank: { label: L('Bank', 'ব্যাংক'), ico: 'banknote' },
    due: { label: L('Due', 'বাকি'), ico: 'clock' },
    other: { label: L('Other', 'অন্যান্য'), ico: 'wallet' },
  };
  if (map[key]) return map[key];
  if (!key) return { label: L('Other', 'অন্যান্য'), ico: 'wallet' };
  return { label: String(raw), ico: 'wallet' };
}

function bucketShort(b, i) {
  const key = String(b && b.key != null ? b.key : '');
  const fallback = b && (b.label || b.key) ? String(b.label || b.key) : String(i + 1);
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
      const s = formatDate(key, false);
      if (s) return String(s);
    } else if (/^\d{4}-\d{2}$/.test(key)) {
      const full = String(formatDate(`${key}-01`, true) || '');
      const stripped = full.replace(/^\S+\s+/, '');
      if (full && stripped && stripped !== full) return stripped;
    }
  } catch (_) { /* fall through to backend label */ }
  return fallback;
}

function bucketLong(b, i) {
  const key = String(b && b.key != null ? b.key : '');
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
      const s = formatDate(key, true);
      if (s) return String(s);
    }
    if (/^\d{4}-\d{2}$/.test(key)) return bucketShort(b, i);
  } catch (_) { /* fall through to backend label */ }
  return bucketShort(b, i);
}

/* --------------------------- normalizer --------------------------- */

function normalizeReport(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const s = d.summary && typeof d.summary === 'object' ? d.summary : {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  const sales = num(s.sales_total);
  const cogs = num(s.cogs);
  const expenses = num(s.expenses_total);
  const gross = s.gross_profit == null ? sales - cogs : num(s.gross_profit);
  const net = s.net_profit == null ? gross - expenses : num(s.net_profit);
  const count = num(s.sales_count);
  const collected = num(s.collected);
  const summary = {
    sales_total: sales,
    sales_count: count,
    cogs,
    gross_profit: gross,
    expenses_total: expenses,
    net_profit: net,
    discounts: num(s.discounts),
    collected,
    credit_sales: s.credit_sales == null ? Math.max(0, sales - collected) : num(s.credit_sales),
    avg_sale: s.avg_sale == null ? (count > 0 ? sales / count : 0) : num(s.avg_sale),
    purchases_total: num(s.purchases_total),
    payments_received: num(s.payments_received),
  };
  const buckets = arr(d.buckets).map((b, i) => ({
    key: String(b && b.key != null ? b.key : i),
    label: String((b && b.label) || ''),
    sales: num(b && b.sales),
    collected: num(b && b.collected),
    due: num(b && b.due),
    cogs: num(b && b.cogs),
    profit: b && b.profit != null ? num(b.profit) : num(b && b.sales) - num(b && b.cogs),
    expenses: num(b && b.expenses),
  }));
  const payment_methods = arr(d.payment_methods).map((m) => ({
    method: String(m && m.method != null ? m.method : ''),
    total: num(m && m.total),
    count: num(m && m.count),
  }));
  const top_products = arr(d.top_products).map((p) => ({
    product_id: p && p.product_id,
    name: String((p && p.name) || ''),
    quantity: num(p && p.quantity),
    revenue: num(p && p.revenue),
    cost: num(p && p.cost),
    profit: p && p.profit != null ? num(p.profit) : num(p && p.revenue) - num(p && p.cost),
  }));
  const expense_breakdown = arr(d.expense_breakdown).map((e) => ({
    category: String((e && e.category) || ''),
    total: num(e && e.total),
  }));
  const low_stock = arr(d.low_stock).map((p) => ({
    id: p && p.id,
    name: String((p && p.name) || ''),
    stock: num(p && p.stock),
    unit: String((p && p.unit) || ''),
    low_stock_level: num(p && p.low_stock_level),
  }));
  const dues = (v) => arr(v).map((c) => ({
    id: c && c.id,
    name: String((c && c.name) || ''),
    phone: String((c && c.phone) || ''),
    due: num(c && c.due),
  }));
  const dc = d.counts && typeof d.counts === 'object' ? d.counts : {};
  const counts = {
    products: num(dc.products),
    customers: num(dc.customers),
    suppliers: num(dc.suppliers),
    low_stock: num(dc.low_stock, low_stock.length),
    out_of_stock: num(dc.out_of_stock),
  };
  return {
    summary,
    buckets,
    payment_methods,
    top_products,
    expense_breakdown,
    low_stock,
    customer_dues: dues(d.customer_dues),
    supplier_dues: dues(d.supplier_dues),
    counts,
  };
}

/* --------------------------- shared bits -------------------------- */

function repEmpty(ico, tone, title, text, action = '') {
  return `<div class="rep-empty">
    <span class="rep-empty-ico is-${tone}" aria-hidden="true">${icon(ico, 22)}</span>
    <p class="rep-empty-title">${esc(title)}</p>
    ${text ? `<p class="rep-empty-text">${esc(text)}</p>` : ''}
    ${action ? `<div class="rep-empty-action">${action}</div>` : ''}
  </div>`;
}

function cardHead(title, sub, right = '') {
  return `<div class="card-head rep-card-head">
    <div class="rep-card-head-text">
      <h3 class="card-title rep-card-title">${esc(title)}</h3>
      ${sub ? `<p class="card-sub rep-card-sub">${esc(sub)}</p>` : ''}
    </div>
    ${right ? `<div class="rep-card-head-right">${right}</div>` : ''}
  </div>`;
}

/* ------------------------------ KPIs ------------------------------ */

function kpiHTML({ label, value, subHTML, ico, tone, dark = false }) {
  return `<article class="rep-kpi${dark ? ' rep-kpi--dark' : ''}">
    <div class="rep-kpi-top">
      <span class="rep-kpi-label">${esc(label)}</span>
      <span class="rep-kpi-ico is-${tone}" aria-hidden="true">${icon(ico, 19)}</span>
    </div>
    <div class="rep-kpi-value" title="${esc(value)}">${esc(value)}</div>
    <div class="rep-kpi-sub">${subHTML}</div>
  </article>`;
}

function kpisHTML(r) {
  const s = r.summary;
  const hasSales = s.sales_total > 0;
  const marginPct = hasSales ? (s.gross_profit / s.sales_total) * 100 : null;
  const expPct = hasSales ? (s.expenses_total / s.sales_total) * 100 : null;
  const netPct = hasSales ? (s.net_profit / s.sales_total) * 100 : null;
  const cogsPct = hasSales ? (s.cogs / s.sales_total) * 100 : null;
  const ofSales = (p) => L(`${fmtPct(p)} of sales`, `বিক্রয়ের ${fmtPct(p)}`);
  const invoices = formatNumber(s.sales_count, 0);

  const salesCard = kpiHTML({
    label: L('Total Sales', 'মোট বিক্রয়'),
    value: formatMoney(s.sales_total),
    ico: 'trendUp',
    tone: 'skyfill',
    subHTML: `<span>${esc(L(`${invoices} ${s.sales_count === 1 ? 'invoice' : 'invoices'}`, `${invoices}টি ইনভয়েস`))}</span>`,
  });

  const grossCard = kpiHTML({
    label: L('Gross Profit', 'মোট লাভ'),
    value: formatMoney(s.gross_profit),
    ico: 'chart',
    tone: 'green',
    subHTML: `<span>${esc(marginPct == null ? L('No sales yet', 'এখনো কোনো বিক্রয় নেই') : L(`Margin ${fmtPct(marginPct)}`, `মার্জিন ${fmtPct(marginPct)}`))}</span>`,
  });

  const expenseCard = kpiHTML({
    label: L('Expenses', 'খরচ'),
    value: formatMoney(s.expenses_total),
    ico: 'wallet',
    tone: 'amber',
    subHTML: `<span>${esc(expPct == null ? L('Rent, bills & more', 'ভাড়া, বিল ও অন্যান্য') : ofSales(expPct))}</span>`,
  });

  const netState = s.net_profit > 0.005 ? 'pos' : (s.net_profit < -0.005 ? 'neg' : 'zero');
  const netCard = kpiHTML({
    label: L('Net Profit', 'নিট লাভ'),
    value: formatMoney(s.net_profit),
    ico: s.net_profit < -0.005 ? 'trendDown' : 'trendUp',
    tone: 'glass',
    dark: true,
    subHTML: `<span class="rep-kpi-dot is-${netState}" aria-hidden="true"></span><span>${esc(L('After all expenses', 'সব খরচের পর'))}</span>${netPct != null ? `<span class="rep-kpi-sep" aria-hidden="true">·</span><span>${esc(L(`Net margin ${fmtPct(netPct)}`, `নিট মার্জিন ${fmtPct(netPct)}`))}</span>` : ''}`,
  });

  const cogsCard = kpiHTML({
    label: L('Cost of Goods Sold', 'বিক্রিত পণ্যের মূল্য'),
    value: formatMoney(s.cogs),
    ico: 'box',
    tone: 'slate',
    subHTML: `<span>${esc(cogsPct == null ? L('Cost of items sold', 'বিক্রি হওয়া পণ্যের ক্রয়মূল্য') : ofSales(cogsPct))}</span>`,
  });

  const collectedCard = kpiHTML({
    label: L('Collected', 'আদায়'),
    value: formatMoney(s.collected),
    ico: 'banknote',
    tone: 'skysoft',
    subHTML: `<span>${esc(L(`Credit sales ${formatMoney(s.credit_sales)}`, `বাকিতে বিক্রয় ${formatMoney(s.credit_sales)}`))}</span>`,
  });

  return salesCard + grossCard + expenseCard + netCard + cogsCard + collectedCard;
}

/* --------------------------- trend chart -------------------------- */

function barPath(x, y, w, h, r, roundBottom) {
  const rr = Math.max(0, Math.min(r, w / 2, h));
  if (!roundBottom) {
    return `M${x},${y + h} L${x},${y + rr} Q${x},${y} ${x + rr},${y} L${x + w - rr},${y} Q${x + w},${y} ${x + w},${y + rr} L${x + w},${y + h} Z`;
  }
  return `M${x},${y} L${x + w},${y} L${x + w},${y + h - rr} Q${x + w},${y + h} ${x + w - rr},${y + h} L${x + rr},${y + h} Q${x},${y + h} ${x},${y + h - rr} Z`;
}

function buildTrendSvg(buckets, availW) {
  const n = buckets.length;
  if (!n) return null;
  let posMax = 0;
  let negMin = 0;
  for (const b of buckets) {
    if (b.sales > posMax) posMax = b.sales;
    if (b.profit > posMax) posMax = b.profit;
    if (b.profit < negMin) negMin = b.profit;
  }
  if (posMax <= 0 && negMin >= 0) return null;

  const H = 248;
  const topPad = 14;
  const bottomPad = 30;
  const padX = 10;
  const plotH = H - topPad - bottomPad;
  const span = (posMax - negMin) || 1;
  const zeroY = topPad + plotH * (posMax / span);
  const scale = plotH / span;
  const shorts = buckets.map((b, i) => bucketShort(b, i));
  const longs = buckets.map((b, i) => bucketLong(b, i));
  const maxLen = Math.max(1, ...shorts.map((s) => s.length));
  const minSlot = Math.min(116, Math.max(46, Math.ceil(maxLen * 6.6) + 16));
  const W = Math.max(Math.max(Math.round(num(availW, 640)), 300), minSlot * n + padX * 2);
  const innerW = W - padX * 2;
  const slotW = innerW / n;
  const barW = Math.max(7, Math.min(18, slotW * 0.24));
  const gap = Math.max(3, Math.min(5, barW * 0.28));
  const radius = Math.min(5, barW / 2);
  const stride = Math.max(1, Math.ceil(n / 14));
  const f1 = (v) => (Math.round(v * 10) / 10).toString();

  const grid = [];
  for (let k = 0; k <= 3; k += 1) {
    const y = f1(topPad + (plotH * k) / 4);
    grid.push(`<line x1="${padX}" y1="${y}" x2="${W - padX}" y2="${y}" class="rep-grid-line"/>`);
  }

  let bars = '';
  let labels = '';
  let hits = '';
  let totalSales = 0;
  let totalProfit = 0;
  for (let i = 0; i < n; i += 1) {
    const b = buckets[i];
    totalSales += b.sales;
    totalProfit += b.profit;
    const slotX = padX + slotW * i;
    const cx = slotX + slotW / 2;
    const xS = cx - (barW * 2 + gap) / 2;
    const xP = xS + barW + gap;
    const delay = Math.min(i * 18, 260);
    const sH = Math.max(0, b.sales) * scale;
    const pH = Math.abs(b.profit) * scale;
    const pPos = b.profit >= 0;
    let shapes = '';
    if (sH > 0.4) {
      shapes += `<path class="rep-bar rep-bar--sales" style="animation-delay:${delay}ms" d="${barPath(num(f1(xS)), num(f1(zeroY - sH)), num(f1(barW)), num(f1(sH)), radius, false)}" fill="url(#repSalesGrad)"/>`;
    } else {
      shapes += `<rect class="rep-bar-stub rep-bar-stub--sales" x="${f1(xS)}" y="${f1(zeroY - 2)}" width="${f1(barW)}" height="3" rx="1.5"/>`;
    }
    if (pH > 0.4) {
      const py = pPos ? zeroY - pH : zeroY;
      shapes += `<path class="rep-bar rep-bar--profit${pPos ? '' : ' is-neg'}" style="animation-delay:${delay + 30}ms" d="${barPath(num(f1(xP)), num(f1(py)), num(f1(barW)), num(f1(pH)), radius, !pPos)}" fill="${pPos ? '#101114' : '#E5484D'}"/>`;
    } else {
      shapes += `<rect class="rep-bar-stub rep-bar-stub--profit" x="${f1(xP)}" y="${f1(zeroY - 2)}" width="${f1(barW)}" height="3" rx="1.5"/>`;
    }
    bars += `<g class="rep-trend-col">${shapes}</g>`;

    if ((n - 1 - i) % stride === 0) {
      labels += `<text class="rep-xlabel" x="${f1(cx)}" y="${H - 9}" text-anchor="middle">${esc(shorts[i])}</text>`;
    }

    const tip = `<span class="tt-label">${esc(longs[i])}</span>`
      + `<br>${esc(L('Sales', 'বিক್ರয়'))}: <b>${esc(formatMoney(b.sales))}</b>`
      + `<br>${esc(L('Profit', 'লাভ'))}: <b>${esc(formatMoney(b.profit))}</b>`
      + `<br>${esc(L('Collected', 'আদায়'))}: ${esc(formatMoney(b.collected))}`
      + `<br>${esc(L('Due', 'বাকি'))}: ${esc(formatMoney(b.due))}`
      + `<br>${esc(L('Expenses', 'খরচ'))}: ${esc(formatMoney(b.expenses))}`;
    hits += `<rect class="rep-trend-hit" x="${f1(slotX + 1)}" y="${topPad}" width="${f1(Math.max(4, slotW - 2))}" height="${plotH + bottomPad - 4}" rx="10" data-tip="${esc(tip)}"/>`;
  }

  const aria = `${L('Sales and profit chart', 'বিক্রয় ও লাভের চার্ট')}. ${L('Sales', 'বিক্রয়')} ${formatMoney(totalSales)}, ${L('Profit', 'লাভ')} ${formatMoney(totalProfit)}.`;
  const svg = `<svg class="rep-trend-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="repSalesGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2F8BFF"/>
      <stop offset=".55" stop-color="#5FA9FF"/>
      <stop offset="1" stop-color="#B4D6FF"/>
    </linearGradient>
  </defs>
  ${grid.join('')}
  <line class="rep-axis-line" x1="${padX}" y1="${f1(zeroY)}" x2="${W - padX}" y2="${f1(zeroY)}"/>
  ${bars}
  ${labels}
  ${hits}
</svg>`;
  return { svg, width: W };
}

function trendCardHTML(r, days) {
  const buckets = r.buckets;
  const hasData = buckets.some((b) => b.sales > 0 || b.profit > 0 || b.profit < 0);
  const monthly = num(days) > 45;
  const legend = `<div class="rep-legend" aria-hidden="true">
    <span class="rep-legend-item"><i class="rep-legend-dot dot-sales"></i>${esc(L('Sales', 'বিক্রয়'))}</span>
    <span class="rep-legend-item"><i class="rep-legend-dot dot-profit"></i>${esc(L('Profit', 'লাভ'))}</span>
  </div>`;
  const head = cardHead(L('Sales & Profit', 'বিক্রয় ও লাভ'), monthly ? L('Monthly totals', 'মাসিক মোট') : L('Daily totals', 'দৈনিক মোট'), legend);
  if (!hasData) {
    const action = `<button type="button" class="btn btn-soft btn-sm" data-goto="sales" data-params='{"tab":"pos"}'>${icon('plus', 16)} ${esc(L('New Sale', 'নতুন বিক্রয়'))}</button>`;
    return `<section class="card rep-card rep-card--trend">
      ${head}
      <div class="rep-trend-empty">
        ${repEmpty('chart', 'sky', L('No sales in this period', 'এই সময়ে কোনো বিক্রয় হয়নি'), L('Try another date range or record a new sale.', 'অন্য তারিখ পরিসর বেছে নিন অথবা নতুন বিক্রয় লিখুন।'), action)}
      </div>
    </section>`;
  }
  let best = buckets[0];
  for (const b of buckets) if (b.sales > best.sales) best = b;
  const bestIdx = buckets.indexOf(best);
  const avg = r.summary.sales_total / Math.max(1, buckets.length);
  const foot = `<div class="rep-trend-foot">
    <div class="rep-mini">
      <span class="rep-mini-label">${esc(L('Best period', 'সেরা সময়'))}</span>
      <span class="rep-mini-value"><span class="rep-mini-tag">${esc(bucketLong(best, bestIdx))}</span>${esc(formatMoney(best.sales))}</span>
    </div>
    <div class="rep-mini">
      <span class="rep-mini-label">${esc(monthly ? L('Avg / month', 'মাসিক গড়') : L('Avg / day', 'দৈনিক গড়'))}</span>
      <span class="rep-mini-value">${esc(formatMoney(avg))}</span>
    </div>
    <div class="rep-mini">
      <span class="rep-mini-label">${esc(L('Discounts given', 'প্রদত্ত ছাড়'))}</span>
      <span class="rep-mini-value">${esc(formatMoney(r.summary.discounts))}</span>
    </div>
  </div>`;
  return `<section class="card rep-card rep-card--trend">
    ${head}
    <div class="rep-trend-scroll" data-rep-trend-scroll tabindex="0" role="group" aria-label="${esc(L('Sales and profit chart', 'বিক্রয় ও লাভের চার্ট'))}">
      <div class="rep-trend-host" data-rep-trend-host></div>
    </div>
    ${foot}
  </section>`;
}

/* ------------------------ payment methods ------------------------- */

function paymentsCardHTML(r) {
  const list = r.payment_methods.filter((m) => m.total > 0).sort((a, b) => b.total - a.total);
  const sum = list.reduce((a, m) => a + m.total, 0);
  let body;
  if (!list.length || sum <= 0) {
    body = repEmpty('wallet', 'sky', L('No payment data yet', 'এখনো পেমেন্টের তথ্য নেই'), L('Payments will appear here once you record sales.', 'বিক্রয় লেখা শুরু করলে পেমেন্ট এখানে দেখা যাবে।'));
  } else {
    const rows = list.map((m, i) => {
      const info = methodInfo(m.method);
      const share = Math.max(0, Math.min(100, (m.total / sum) * 100));
      const raw = String(m.method || '').trim().toLowerCase();
      const tone = raw === 'due' ? 'red' : PM_TONES[i % PM_TONES.length];
      const cnt = formatNumber(m.count, 0);
      const cntTxt = L(`${cnt} ${m.count === 1 ? 'invoice' : 'invoices'}`, `${cnt}টি ইনভয়েস`);
      return `<li class="rep-pm-row">
        <span class="rep-pm-ico tone-${tone}" aria-hidden="true">${icon(info.ico, 18)}</span>
        <div class="rep-pm-main">
          <div class="rep-pm-line">
            <span class="rep-pm-name">${esc(info.label)}</span>
            <span class="rep-pm-count">${esc(cntTxt)}</span>
            <span class="rep-pm-amt">${esc(formatMoney(m.total))}</span>
          </div>
          <div class="rep-pm-bar-row">
            <div class="rep-pm-bar"><span class="rep-pm-fill tone-${tone}" style="width:${share.toFixed(1)}%"></span></div>
            <span class="rep-pm-pct">${esc(fmtPct(share))}</span>
          </div>
        </div>
      </li>`;
    }).join('');
    body = `<ul class="rep-pm-list">${rows}</ul>`;
  }
  const foot = `<div class="rep-pm-foot">
    <span class="rep-pm-foot-ico" aria-hidden="true">${icon('banknote', 18)}</span>
    <div class="rep-pm-foot-text">
      <span class="rep-pm-foot-label">${esc(L('Payments received', 'গৃহীত পেমেন্ট'))}</span>
      <span class="rep-pm-foot-sub">${esc(L('Collected against customer dues', 'গ্রাহকের বাকি থেকে আদায়'))}</span>
    </div>
    <span class="rep-pm-foot-val">${esc(formatMoney(r.summary.payments_received))}</span>
  </div>`;
  return `<section class="card rep-card rep-card--payments">
    ${cardHead(L('Payment methods', 'পেমেন্ট মাধ্যম'), L('How customers paid', 'গ্রাহকরা যেভাবে পরিশোধ করেছেন'))}
    <div class="rep-pm-body">${body}</div>
    ${foot}
  </section>`;
}

/* ------------------------ expense breakdown ----------------------- */

function expenseCardHTML(r) {
  const items = r.expense_breakdown.filter((e) => e.total > 0).sort((a, b) => b.total - a.total);
  const total = items.reduce((a, e) => a + e.total, 0);
  let body;
  if (!items.length || total <= 0) {
    body = repEmpty('receipt', 'amber', L('No expenses in this period', 'এই সময়ে কোনো খরচ হয়নি'), L('Expenses you record will be broken down here.', 'আপনার লেখা খরচ এখানে ভাগ করে দেখানো হবে।'));
  } else {
    const segs = items.slice(0, 5).map((e, i) => ({ label: e.category, value: e.total, color: DONUT_COLORS[i % DONUT_COLORS.length] }));
    const otherSum = items.slice(5).reduce((a, e) => a + e.total, 0);
    if (otherSum > 0.004) segs.push({ label: L('Other', 'অন্যান্য'), value: otherSum, color: OTHER_COLOR });

    const size = 188;
    const th = 22;
    const c = size / 2;
    const rad = (size - th) / 2;
    const circ = 2 * Math.PI * rad;
    const gapLen = segs.length > 1 ? 4 : 0;
    let offset = 0;
    const arcs = segs.map((s) => {
      const frac = s.value / total;
      const len = Math.max(0.5, frac * circ - gapLen);
      const dash = `${len.toFixed(2)} ${(circ - len).toFixed(2)}`;
      const off = (-offset).toFixed(2);
      offset += frac * circ;
      const tip = `<span class="tt-label">${esc(s.label)}</span><br><b>${esc(formatMoney(s.value))}</b><br>${esc(fmtPct(frac * 100))}`;
      return `<circle class="rep-donut-arc" cx="${c}" cy="${c}" r="${rad}" fill="none" stroke="${s.color}" stroke-width="${th}" stroke-linecap="${segs.length > 1 ? 'round' : 'butt'}" stroke-dasharray="${dash}" stroke-dashoffset="${off}" transform="rotate(-90 ${c} ${c})" data-tip="${esc(tip)}"/>`;
    }).join('');
    const donut = `<div class="rep-donut">
      <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(L('Expense breakdown by category', 'বিভাগ অনুযায়ী খরচের বিভাজন'))}">
        <circle cx="${c}" cy="${c}" r="${rad}" fill="none" stroke="#EEF2F7" stroke-width="${th}"/>
        ${arcs}
      </svg>
      <div class="rep-donut-center">
        <span class="rep-donut-center-label">${esc(L('Total expenses', 'মোট খরচ'))}</span>
        <span class="rep-donut-center-val">${esc(formatMoney(total))}</span>
      </div>
    </div>`;
    const legend = segs.map((s) => {
      const pct = fmtPct((s.value / total) * 100);
      const tip = `<span class="tt-label">${esc(s.label)}</span><br><b>${esc(formatMoney(s.value))}</b><br>${esc(pct)}`;
      return `<li class="rep-dl-row" data-tip="${esc(tip)}">
        <span class="rep-dl-dot" style="background:${s.color}"></span>
        <span class="rep-dl-name">${esc(s.label)}</span>
        <span class="rep-dl-amt">${esc(formatMoney(s.value))}</span>
        <span class="rep-dl-pct">${esc(pct)}</span>
      </li>`;
    }).join('');
    body = `<div class="rep-exp-body">${donut}<ul class="rep-dl">${legend}</ul></div>`;
  }
  return `<section class="card rep-card rep-card--expenses">
    ${cardHead(L('Expense breakdown', 'খরচের বিভাজন'), L('Where the money went', 'টাকা কোথায় খরচ হয়েছে'))}
    ${body}
  </section>`;
}

/* -------------------------- top products -------------------------- */

function productsCardHTML(r) {
  const items = r.top_products.slice().sort((a, b) => b.revenue - a.revenue).slice(0, 8);
  let body;
  if (!items.length) {
    body = repEmpty('shoppingBag', 'sky', L('No products sold in this period', 'এই সময়ে কোনো পণ্য বিক্রি হয়নি'), L('Your best sellers will be listed here after a sale.', 'বিক্রয় হলে সেরা পণ্যগুলো এখানে দেখা যাবে।'));
  } else {
    const maxRev = Math.max(1, ...items.map((p) => p.revenue));
    const rows = items.map((p, i) => {
      const share = Math.max(0, Math.min(100, (p.revenue / maxRev) * 100));
      const tone = p.profit > 0.005 ? 'is-pos' : (p.profit < -0.005 ? 'is-neg' : 'is-zero');
      const rankCls = i === 0 ? ' is-first' : (i === 1 ? ' is-second' : (i === 2 ? ' is-third' : ''));
      return `<li class="rep-prod-row">
        <span class="rep-prod-rank${rankCls}" aria-hidden="true">${formatNumber(i + 1, 0)}</span>
        <div class="rep-prod-main">
          <span class="rep-prod-name" title="${esc(p.name)}">${esc(p.name)}</span>
          <span class="rep-prod-share" aria-hidden="true"><span style="width:${share.toFixed(1)}%"></span></span>
        </div>
        <span class="rep-prod-num rep-prod-qty">${esc(formatQty(p.quantity))}</span>
        <span class="rep-prod-num rep-prod-rev">${esc(formatMoney(p.revenue))}</span>
        <span class="rep-prod-num rep-prod-profit ${tone}">${esc(formatMoney(p.profit))}</span>
      </li>`;
    }).join('');
    body = `<div class="rep-prod-table">
      <div class="rep-prod-head" aria-hidden="true">
        <span class="rep-prod-rank-h">#</span>
        <span>${esc(L('Product', 'পণ্য'))}</span>
        <span class="rep-prod-num">${esc(L('Qty sold', 'বিক্রি'))}</span>
        <span class="rep-prod-num">${esc(L('Revenue', 'আয়'))}</span>
        <span class="rep-prod-num">${esc(L('Profit', 'লাভ'))}</span>
      </div>
      <ol class="rep-prod-list">${rows}</ol>
    </div>`;
  }
  return `<section class="card rep-card rep-card--products">
    ${cardHead(L('Top selling products', 'সর্বাধিক বিক্রিত পণ্য'), L('Ranked by revenue', 'আয় অনুযায়ী সাজানো'))}
    ${body}
  </section>`;
}

/* -------------------------- outstanding dues ---------------------- */

function duesColumnHTML(kind, list) {
  const isCust = kind === 'customer';
  const title = isCust ? L('Customer dues', 'গ্রাহকের বাকি') : L('Supplier payables', 'সরবরাহকারীর পাওনা');
  const ico = isCust ? 'users' : 'supplier';
  const goto = isCust ? 'customers' : 'suppliers';
  const linkAria = isCust ? L('View all customers with due', 'বাকি থাকা সব গ্রাহক দেখুন') : L('View all suppliers to pay', 'পাওনা থাকা সব সরবরাহকারী দেখুন');
  const head = `<div class="rep-dues-col-head">
    <span class="rep-dues-col-ico is-${kind}" aria-hidden="true">${icon(ico, 15)}</span>
    <h4 class="rep-dues-col-title">${esc(title)}</h4>
    <span class="rep-dues-count">${esc(formatNumber(list.length, 0))}</span>
    <button type="button" class="rep-link rep-dues-link" data-goto="${goto}" data-params='{"filter":"due"}' aria-label="${esc(linkAria)}">${esc(L('View all', 'সব দেখুন'))} ${icon('arrowRight', 13)}</button>
  </div>`;
  if (!list.length) {
    const emptyTxt = isCust ? L('No customer dues', 'গ্রাহকের কোনো বাকি নেই') : L('No supplier payables', 'সরবরাহকারীর কোনো পাওনা নেই');
    return `<div class="rep-dues-col">
      ${head}
      <div class="rep-dues-none">
        <span class="rep-dues-none-ico" aria-hidden="true">${icon('checkCircle', 18)}</span>
        <span>${esc(emptyTxt)}</span>
      </div>
    </div>`;
  }
  const rows = list.map((p) => {
    const phone = p.phone ? esc(p.phone) : esc(L('No phone', 'ফোন নেই'));
    return `<li class="rep-due-row">
      <span class="rep-ava rep-ava--${kind}" aria-hidden="true">${esc(initialsOf(p.name))}</span>
      <div class="rep-due-info">
        <span class="rep-due-name" title="${esc(p.name)}">${esc(p.name)}</span>
        <span class="rep-due-phone${p.phone ? '' : ' is-none'}">${phone}</span>
      </div>
      <span class="rep-due-amt">${esc(formatMoney(p.due))}</span>
    </li>`;
  }).join('');
  const sum = list.reduce((a, p) => a + p.due, 0);
  return `<div class="rep-dues-col">
    ${head}
    <ul class="rep-due-list" tabindex="0" aria-label="${esc(title)}">${rows}</ul>
    <div class="rep-dues-total">
      <span>${esc(L('Listed total', 'তালিকাভুক্ত মোট'))}</span>
      <b>${esc(formatMoney(sum))}</b>
    </div>
  </div>`;
}

function duesCardHTML(r) {
  const cust = r.customer_dues.filter((c) => c.due > 0);
  const sup = r.supplier_dues.filter((c) => c.due > 0);
  let body;
  if (!cust.length && !sup.length) {
    body = repEmpty('checkCircle', 'green', L('No outstanding dues', 'কোনো বকেয়া নেই'), L('Customers and suppliers are all settled up.', 'গ্রাহক ও সরবরাহকারীর সব হিসাব পরিশোধিত।'));
  } else {
    body = `<div class="rep-dues-split">${duesColumnHTML('customer', cust)}${duesColumnHTML('supplier', sup)}</div>`;
  }
  return `<section class="card rep-card rep-card--dues">
    ${cardHead(L('Outstanding dues', 'বকেয়া হিসাব'), L('Money to collect and to pay', 'আদায় ও পরিশোধের বাকি'))}
    ${body}
  </section>`;
}

/* --------------------------- low stock ---------------------------- */

function stockCardHTML(r) {
  const low = r.low_stock.slice();
  const outCount = r.counts.out_of_stock;
  const lowCount = Math.max(r.counts.low_stock, low.length);
  const parts = [];
  if (lowCount > 0) parts.push(L(`${formatNumber(lowCount, 0)} low`, `${formatNumber(lowCount, 0)}টি কম`));
  if (outCount > 0) parts.push(L(`${formatNumber(outCount, 0)} out of stock`, `${formatNumber(outCount, 0)}টি স্টক শেষ`));
  const sub = parts.length ? parts.join(' · ') : L('Stock levels look healthy', 'স্টকের অবস্থা ভালো আছে');
  let body;
  if (!low.length && outCount <= 0) {
    body = repEmpty('checkCircle', 'green', L('All products are well stocked', 'সব পণ্যের স্টক ঠিক আছে'), L('Nothing is running low right now.', 'এই মুহূর্তে কোনো পণ্যের স্টক কম নেই।'));
  } else {
    let outBanner = '';
    if (outCount > 0) {
      const outTxt = outCount === 1
        ? L('1 product is out of stock', '১টি পণ্যের স্টক শেষ')
        : L(`${formatNumber(outCount, 0)} products are out of stock`, `${formatNumber(outCount, 0)}টি পণ্যের স্টক শেষ`);
      outBanner = `<div class="rep-stock-out">
        <span class="rep-stock-out-ico" aria-hidden="true">${icon('alert', 16)}</span>
        <span class="rep-stock-out-text">${esc(outTxt)}</span>
        <button type="button" class="rep-link" data-goto="products" data-params='{"stock_filter":"out"}' aria-label="${esc(L('View out of stock products', 'স্টক শেষ হওয়া পণ্য দেখুন'))}">${esc(L('View', 'দেখুন'))} ${icon('arrowRight', 13)}</button>
      </div>`;
    }
    const rows = low.map((p) => {
      const level = p.low_stock_level;
      const ratio = level > 0 ? Math.max(4, Math.min(100, (p.stock / level) * 100)) : 100;
      const stockTxt = `${formatQty(p.stock)}${p.unit ? ` ${p.unit}` : ''}`;
      const metaTxt = L(`Stock ${stockTxt} · alert at ${formatQty(level)}`, `স্টক ${stockTxt} · সীমা ${formatQty(level)}`);
      return `<li class="rep-stock-row">
        <span class="rep-stock-ico" aria-hidden="true">${icon('box', 17)}</span>
        <div class="rep-stock-main">
          <span class="rep-stock-name" title="${esc(p.name)}">${esc(p.name)}</span>
          <span class="rep-stock-meta">${esc(metaTxt)}</span>
          <span class="rep-stock-bar" aria-hidden="true"><span style="width:${ratio.toFixed(1)}%"></span></span>
        </div>
        ${badge(L('Low', 'কম'), 'warning')}
      </li>`;
    }).join('');
    const list = low.length
      ? `<ul class="rep-stock-list" tabindex="0" aria-label="${esc(L('Low stock items', 'কম স্টকের পণ্য'))}">${rows}</ul>`
      : '';
    const foot = low.length
      ? `<div class="rep-stock-foot"><button type="button" class="rep-link" data-goto="products" data-params='{"stock_filter":"low"}'>${esc(L('View all low stock', 'কম স্টকের সব পণ্য'))} ${icon('arrowRight', 13)}</button></div>`
      : '';
    body = `${outBanner}${list}${foot}`;
  }
  return `<section class="card rep-card rep-card--stock">
    ${cardHead(L('Low stock alert', 'স্টক সতর্কতা'), sub)}
    ${body}
  </section>`;
}

/* --------------------------- assemblers --------------------------- */

function reportHTML(r, from, to) {
  const days = daysBetween(from, to);
  return `<div class="rep-report">
    <section class="rep-kpis" aria-label="${esc(L('Key figures', 'মূল পরিসংখ্যান'))}">${kpisHTML(r)}</section>
    <div class="rep-bento">
      ${trendCardHTML(r, days)}
      ${paymentsCardHTML(r)}
      ${productsCardHTML(r)}
      ${expenseCardHTML(r)}
      ${duesCardHTML(r)}
      ${stockCardHTML(r)}
    </div>
  </div>`;
}

function skeletonHTML() {
  const kpi = '<div class="rep-skel rep-skel-kpi"></div>';
  return `<div class="rep-skel" aria-hidden="true">
    <div class="rep-skel-kpis">${kpi.repeat(6)}</div>
    <div class="rep-skel-bento">
      <div class="rep-skel rep-skel-card is-tall"></div>
      <div class="rep-skel rep-skel-card is-tall"></div>
      <div class="rep-skel rep-skel-card is-tall"></div>
      <div class="rep-skel rep-skel-card is-tall"></div>
    </div>
  </div>`;
}

function errorHTML(err) {
  const msg = err && err.message ? String(err.message) : L('Could not load the report.', 'রিপোর্ট লোড করা যায়নি।');
  return `<section class="rep-state" role="alert">
    <span class="rep-empty-ico is-red" aria-hidden="true">${icon('alert', 24)}</span>
    <p class="rep-empty-title">${esc(L('Could not load the report', 'রিপোর্ট লোড করা যায়নি'))}</p>
    <p class="rep-empty-text">${esc(msg)}</p>
    <div class="rep-empty-action">
      <button type="button" class="btn btn-primary btn-sm" data-rep-retry>${icon('refresh', 16)} ${esc(L('Retry', 'আবার চেষ্টা করুন'))}</button>
    </div>
  </section>`;
}

/* ------------------------------ page ------------------------------ */

export async function render(root, ctx) {
  let state = { preset: 'month', from: '', to: '' };
  const initRange = presetRange('month');
  state.from = initRange.from;
  state.to = initRange.to;
  const customDraft = { from: state.from, to: state.to };

  let report = null;
  let error = null;
  let reqSeq = 0;
  let exporting = null;
  let trendObs = null;
  let lastTrendW = 0;

  const subtitleNow = () => `${L('Sales, profit and dues at a glance', 'বিক্রয়, লাভ ও বাকি এক নজরে')} · ${rangeText(state.from, state.to)}`;
  const rangeShort = () => rangeDatesText(state.from, state.to);

  const headerActions = `<button type="button" class="btn btn-outline rep-export" data-rep-export="csv" aria-label="${esc(L('Export report as CSV', 'রিপোর্ট CSV হিসেবে এক্সপোর্ট করুন'))}">${icon('download', 17)}<span data-rep-export-label>${esc(L('Export CSV', 'CSV এক্সপোর্ট'))}</span></button><button type="button" class="btn btn-primary rep-export" data-rep-export="pdf" aria-label="${esc(L('Export report as PDF', 'রিপোর্ট PDF হিসেবে এক্সপোর্ট করুন'))}">${icon('fileText', 17)}<span data-rep-export-label>${esc(L('Export PDF', 'PDF এক্সপোর্ট'))}</span></button>`;

  const chips = PRESETS.map(([key, label]) => `<button type="button" class="rep-chip${key === state.preset ? ' is-active' : ''}" data-rep-preset="${key}" aria-pressed="${key === state.preset ? 'true' : 'false'}">${esc(label())}</button>`).join('');

  root.innerHTML = `<div class="page rep-page">
    ${pageHeader({ title: L('Reports & Analytics', 'রিপোর্ট ও বিশ্লেষণ'), subtitle: subtitleNow(), actions: headerActions })}
    <section class="rep-toolbar" aria-label="${esc(L('Report date range', 'রিপোর্টের তারিখ পরিসর'))}">
      <div class="rep-toolbar-row">
        <div class="rep-presets" role="group" aria-label="${esc(L('Date range presets', 'তারিখ পরিসরের প্রিসেট'))}">${chips}</div>
        <div class="rep-meta">
          <span class="rep-meta-ico" aria-hidden="true">${icon('calendar', 15)}</span>
          <span data-rep-meta-text>${esc(rangeShort())}</span>
          <span class="rep-meta-spin" data-rep-spin hidden aria-hidden="true"></span>
        </div>
      </div>
      <form class="rep-custom" data-rep-custom hidden novalidate>
        <div class="rep-field">
          <label for="rep-from">${esc(L('From', 'থেকে'))}</label>
          <input class="input rep-date" type="date" id="rep-from" name="from" data-rep-date="from" value="${esc(customDraft.from)}" max="${esc(todayStr())}">
        </div>
        <div class="rep-field">
          <label for="rep-to">${esc(L('To', 'পর্যন্ত'))}</label>
          <input class="input rep-date" type="date" id="rep-to" name="to" data-rep-date="to" value="${esc(customDraft.to)}" max="${esc(todayStr())}">
        </div>
        <button type="submit" class="btn btn-primary btn-sm rep-apply">${icon('check', 16)} ${esc(L('Apply', 'প্রয়োগ করুন'))}</button>
      </form>
    </section>
    <div class="rep-content" data-rep-content aria-live="polite">${skeletonHTML()}</div>
  </div>`;

  const contentEl = root.querySelector('[data-rep-content]');
  const subEl = root.querySelector('.page-head .page-sub') || root.querySelector('.page-sub');
  const customForm = root.querySelector('[data-rep-custom]');
  const fromInput = root.querySelector('[data-rep-date="from"]');
  const toInput = root.querySelector('[data-rep-date="to"]');
  const metaText = root.querySelector('[data-rep-meta-text]');
  const spinEl = root.querySelector('[data-rep-spin]');

  /* ----- controls sync ----- */

  function syncControls() {
    root.querySelectorAll('[data-rep-preset]').forEach((btn) => {
      const on = btn.getAttribute('data-rep-preset') === state.preset;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const isCustom = state.preset === 'custom';
    if (customForm) customForm.hidden = !isCustom;
    if (fromInput) fromInput.value = customDraft.from || state.from;
    if (toInput) toInput.value = customDraft.to || state.to;
    if (subEl) subEl.textContent = subtitleNow();
    if (metaText) metaText.textContent = rangeShort();
  }

  function syncExportButtons() {
    root.querySelectorAll('[data-rep-export]').forEach((btn) => {
      const kind = btn.getAttribute('data-rep-export');
      const active = exporting === kind;
      const busy = exporting !== null;
      btn.disabled = busy;
      btn.classList.toggle('is-busy', active);
      btn.setAttribute('aria-busy', active ? 'true' : 'false');
      const labelEl = btn.querySelector('[data-rep-export-label]');
      const icoEl = btn.querySelector('svg');
      if (labelEl) {
        const base = kind === 'csv' ? L('Export CSV', 'CSV এক্সপোর্ট') : L('Export PDF', 'PDF এক্সপোর্ট');
        labelEl.textContent = active ? L('Exporting…', 'এক্সপোর্ট হচ্ছে…') : base;
      }
      let sp = btn.querySelector('.rep-btn-spin');
      if (active) {
        if (!sp) {
          sp = document.createElement('span');
          sp.className = 'rep-btn-spin';
          sp.setAttribute('aria-hidden', 'true');
          btn.insertBefore(sp, btn.firstChild);
        }
        if (icoEl) icoEl.style.display = 'none';
      } else {
        if (sp) sp.remove();
        if (icoEl) icoEl.style.display = '';
      }
    });
  }

  /* ----- loading & painting ----- */

  function setLoading(on) {
    if (contentEl) {
      contentEl.classList.toggle('is-loading', on && !!report);
      contentEl.setAttribute('aria-busy', on ? 'true' : 'false');
    }
    if (spinEl) spinEl.hidden = !on;
  }

  function disconnectTrend() {
    if (trendObs) {
      try { trendObs.disconnect(); } catch (_) { /* noop */ }
      trendObs = null;
    }
    lastTrendW = 0;
  }

  function mountTrendChart() {
    disconnectTrend();
    if (!contentEl || !report) return;
    const scroll = contentEl.querySelector('[data-rep-trend-scroll]');
    const host = contentEl.querySelector('[data-rep-trend-host]');
    if (!scroll || !host) return;
    const current = report;
    const measure = () => Math.max(260, Math.floor(scroll.clientWidth || 640));
    const paintTrend = (w) => {
      if (!host.isConnected) return;
      const built = buildTrendSvg(current.buckets, w);
      if (!built) {
        host.style.width = '';
        host.innerHTML = '';
        return;
      }
      host.style.width = `${built.width}px`;
      host.innerHTML = built.svg;
      lastTrendW = w;
    };
    paintTrend(measure());
    if (typeof ResizeObserver !== 'undefined') {
      trendObs = new ResizeObserver(() => {
        if (!scroll.isConnected) {
          disconnectTrend();
          return;
        }
        const w = measure();
        if (Math.abs(w - lastTrendW) > 4) paintTrend(w);
      });
      trendObs.observe(scroll);
    }
  }

  function paint() {
    disconnectTrend();
    if (!contentEl) return;
    contentEl.classList.remove('is-loading');
    if (error || !report) {
      contentEl.innerHTML = error ? errorHTML(error) : skeletonHTML();
      return;
    }
    contentEl.innerHTML = reportHTML(report, state.from, state.to);
    mountTrendChart();
  }

  async function load() {
    const seq = (reqSeq += 1);
    setLoading(true);
    try {
      const raw = await api('reports.get', { from: state.from, to: state.to });
      if (seq !== reqSeq) return;
      report = normalizeReport(raw);
      error = null;
      setLoading(false);
      paint();
    } catch (err) {
      if (seq !== reqSeq) return;
      report = null;
      error = err instanceof Error ? err : new Error(L('Could not load the report.', 'রিপোর্ট লোড করা যায়নি।'));
      setLoading(false);
      paint();
      toast(error.message || L('Could not load the report.', 'রিপোর্ট লোড করা যায়নি।'), 'error');
    }
  }

  /* ----- actions ----- */

  function onPreset(key) {
    if (key === 'custom') {
      if (!customDraft.from || !customDraft.to) {
        customDraft.from = state.from;
        customDraft.to = state.to;
      }
      state.preset = 'custom';
      syncControls();
      if (fromInput) fromInput.focus({ preventScroll: true });
      return;
    }
    const next = presetRange(key);
    state = { preset: key, from: next.from, to: next.to };
    customDraft.from = next.from;
    customDraft.to = next.to;
    syncControls();
    load();
  }

  function applyCustom() {
    const f = String(fromInput ? fromInput.value : '').trim();
    const t = String(toInput ? toInput.value : '').trim();
    customDraft.from = f;
    customDraft.to = t;
    if (!f || !t) {
      toast(L('Choose both a start and end date.', 'শুরুর তারিখ ও শেষের তারিখ দুটোই বেছে নিন।'), 'error');
      if (f ? toInput : fromInput) (f ? toInput : fromInput).focus();
      return;
    }
    if (!isValidDate(f) || !isValidDate(t)) {
      toast(L('Enter valid dates.', 'সঠিক তারিখ দিন।'), 'error');
      return;
    }
    if (f > t) {
      toast(L('Start date must be on or before the end date.', 'শুরুর তারিখ শেষ তারিখের আগে বা সমান হতে হবে।'), 'error');
      if (toInput) toInput.focus();
      return;
    }
    state = { preset: 'custom', from: f, to: t };
    syncControls();
    load();
  }

  async function runExport(kind) {
    if (exporting || (kind !== 'csv' && kind !== 'pdf')) return;
    exporting = kind;
    syncExportButtons();
    try {
      const res = await api(kind === 'csv' ? 'reports.exportCsv' : 'reports.exportPdf', { from: state.from, to: state.to });
      if (res && res.canceled) return;
      const savedPath = res && res.path ? String(res.path) : '';
      if (savedPath) toast(`${L('Report saved:', 'রিপোর্ট সংরক্ষিত হয়েছে:')} ${savedPath}`, 'success');
      else toast(L('Report saved.', 'রিপোর্ট সংরক্ষিত হয়েছে।'), 'success');
    } catch (err) {
      toast((err && err.message) ? String(err.message) : L('Could not export the report.', 'রিপোর্ট এক্সপোর্ট করা যায়নি।'), 'error');
    } finally {
      exporting = null;
      syncExportButtons();
    }
  }

  /* ----- events ----- */

  root.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const presetBtn = target.closest('[data-rep-preset]');
    if (presetBtn && root.contains(presetBtn)) {
      onPreset(presetBtn.getAttribute('data-rep-preset'));
      return;
    }
    const exportBtn = target.closest('[data-rep-export]');
    if (exportBtn && root.contains(exportBtn)) {
      runExport(exportBtn.getAttribute('data-rep-export'));
      return;
    }
    const retryBtn = target.closest('[data-rep-retry]');
    if (retryBtn && root.contains(retryBtn)) load();
  });

  if (customForm) {
    customForm.addEventListener('submit', (e) => {
      e.preventDefault();
      applyCustom();
    });
  }
  if (fromInput) fromInput.addEventListener('input', () => { customDraft.from = fromInput.value; });
  if (toInput) toInput.addEventListener('input', () => { customDraft.to = toInput.value; });

  syncControls();
  syncExportButtons();
  await load();
}
