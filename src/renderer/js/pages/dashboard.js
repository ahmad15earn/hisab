// HISAB — Overview (dashboard) page. Real data only; graceful empty states.

import { api } from '../api.js';
import { icon } from '../icons.js';
import {
  L, getLang, esc, formatMoney, formatNumber, formatQty, relativeTime, weekdayShort, localizeText
} from '../i18n.js';
import { pageHeader, emptyState, badge, spinner } from '../ui.js';
import { stackedBarChart, donutChart, lineChart, miniBars } from '../charts.js';

const PERIODS = ['week', 'month', 'year'];
let period = 'month';
let loadSeq = 0;

const DONUT_COLORS = ['#2F8BFF', '#101114', '#9CC8FF', '#FFC48A'];

function safeCount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function fmtPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const r = Math.round(n * 10) / 10;
  return `${formatNumber(r, r % 1 === 0 ? 0 : 1)}%`;
}

const BN_WEEKDAYS = { Mon: 'সোম', Tue: 'মঙ্গল', Wed: 'বুধ', Thu: 'বৃহঃ', Fri: 'শুক্র', Sat: 'শনি', Sun: 'রবি' };
const BN_MONTHS = {
  Jan: 'জানু', Feb: 'ফেব', Mar: 'মার্চ', Apr: 'এপ্রি', May: 'মে', Jun: 'জুন',
  Jul: 'জুল', Aug: 'আগ', Sep: 'সেপ', Oct: 'অক্টো', Nov: 'নভে', Dec: 'ডিসে'
};

function bucketLabel(bucket) {
  const raw = String(bucket?.label ?? '');
  if (getLang() !== 'bn') return raw;
  if (BN_WEEKDAYS[raw]) return BN_WEEKDAYS[raw];
  if (bucket?.weekday && BN_WEEKDAYS[bucket.weekday]) return BN_WEEKDAYS[bucket.weekday];
  const m = raw.match(/^([A-Z][a-z]{2})(\s+\d{4})?$/);
  if (m && BN_MONTHS[m[1]]) {
    return BN_MONTHS[m[1]] + (m[2] ? ' ' + localizeText(m[2].trim()) : '');
  }
  return localizeText(raw);
}

function normalize(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  return {
    period: d.period || period,
    range: d.range || {},
    buckets: Array.isArray(d.buckets) ? d.buckets : [],
    revenue: d.revenue || {},
    customers: d.customers || {},
    today: d.today || {},
    trend: Array.isArray(d.trend) ? d.trend : [],
    topProducts: Array.isArray(d.topProducts) ? d.topProducts : [],
    recentActivity: Array.isArray(d.recentActivity) ? d.recentActivity : [],
    productTable: Array.isArray(d.productTable) ? d.productTable : [],
    isEmpty: d.isEmpty || { noProducts: false, noSales: false }
  };
}

/* ------------------------------------------------------------ Onboarding */

function onboardingHtml() {
  const steps = [
    {
      num: 1,
      ico: 'packagePlus',
      title: L('Add your products', 'পণ্য যোগ করুন'),
      text: L('List what you sell with buying and selling prices.', 'আপনি যা বিক্রি করেন, ক্রয় ও বিক্রয় মূল্যসহ তালিকাভুক্ত করুন।'),
      btn: `${esc(L('Add products', 'পণ্য যোগ করুন'))} ${icon('arrowRight', 15)}`,
      attrs: `data-goto="products"`
    },
    {
      num: 2,
      ico: 'cart',
      title: L('Record a sale', 'বিক্রয় লিখুন'),
      text: L('Ring up your first sale and print a receipt.', 'প্রথম বিক্রয়টি লিখুন ও রসিদ প্রিন্ট করুন।'),
      btn: `${esc(L('Start a sale', 'বিক্রয় শুরু করুন'))} ${icon('arrowRight', 15)}`,
      attrs: `data-goto="sales" data-params='{"tab":"pos","fresh":1}'`
    },
    {
      num: 3,
      ico: 'shield',
      title: L('Back up your data', 'তথ্যের ব্যাকআপ নিন'),
      text: L('Keep a safe copy of your shop on this computer or a drive.', 'দোকানের তথ্যের একটি নিরাপদ কপি এই কম্পিউটারে বা ড্রাইভে রাখুন।'),
      btn: `${esc(L('Open backup', 'ব্যাকআপ খুলুন'))} ${icon('arrowRight', 15)}`,
      attrs: `data-goto="settings"`
    }
  ];
  return (
    `<section class="card onboarding dash-anim" aria-labelledby="onb-title">` +
    `<div class="onb-head">` +
    `<span class="onb-badge">${icon('sparkles', 14)} ${esc(L('Getting started', 'শুরু করা যাক'))}</span>` +
    `<h2 class="onb-title" id="onb-title">${esc(L("Welcome to HISAB — let's set up your shop", 'HISAB-এ স্বাগতম — চলুন দোকান গুছিয়ে নিই'))}</h2>` +
    `<p class="onb-text">${esc(L('Three quick steps and your shop is ready for its first sale.', 'তিনটি সহজ ধাপেই আপনার দোকান প্রথম বিক্রয়ের জন্য প্রস্তুত হবে।'))}</p>` +
    `</div>` +
    `<ol class="onb-steps">` +
    steps
      .map(
        (s) =>
          `<li class="onb-step">` +
          `<div class="onb-step-top">` +
          `<span class="onb-ico">${icon(s.ico, 19)}</span>` +
          `<span class="onb-num" aria-hidden="true">${esc(formatNumber(s.num, 0))}</span>` +
          `</div>` +
          `<div class="onb-step-title">${esc(s.title)}</div>` +
          `<p class="onb-step-text">${esc(s.text)}</p>` +
          `<button type="button" class="btn btn-outline btn-sm onb-btn" ${s.attrs}>${s.btn}</button>` +
          `</li>`
      )
      .join('') +
    `</ol>` +
    `</section>`
  );
}

/* -------------------------------------------------------- Sales analytics */

function metric(label, value, cls = '') {
  return (
    `<div class="dash-metric">` +
    `<span class="dash-metric-label">${esc(label)}</span>` +
    `<span class="dash-metric-value${cls ? ' ' + cls : ''}">${esc(value)}</span>` +
    `</div>`
  );
}

function analyticsCard(data) {
  const buckets = data.buckets.map((b) => ({ ...b, label: bucketLabel(b) }));
  const chart = stackedBarChart({ buckets, height: 250, width: 900 });
  const hasSales = buckets.some((b) => safeCount(b.collected) + safeCount(b.due) > 0.005);
  const r = data.revenue;
  const periodOptions = [
    ['week', L('This week', 'এই সপ্তাহ')],
    ['month', L('This month', 'এই মাস')],
    ['year', L('This year', 'এই বছর')]
  ];

  return (
    `<section class="card dash-analytics dash-anim" aria-labelledby="dash-analytics-title">` +
    `<div class="card-head dash-analytics-head">` +
    `<div class="dash-head-text">` +
    `<h2 class="card-title" id="dash-analytics-title">${esc(L('Sales Analytics', 'বিক্রয় বিশ্লেষণ'))}</h2>` +
    `<p class="card-sub">${esc(L('Collected vs. due across the selected period', 'নির্বাচিত সময়ে আদায় ও বাকি বিক্রয়'))}</p>` +
    `</div>` +
    `<div class="dash-analytics-tools">` +
    `<div class="dash-legend" aria-hidden="true">` +
    `<span class="legend-item"><span class="legend-dot solid"></span>${esc(L('Collected', 'আদায়'))}</span>` +
    `<span class="legend-item"><span class="legend-dot due"></span>${esc(L('Due', 'বাকি'))}</span>` +
    `</div>` +
    `<select id="dash-period" class="select select-sm dash-period" aria-label="${esc(L('Reporting period', 'সময়কাল'))}">` +
    periodOptions
      .map(([value, label]) => `<option value="${value}"${value === period ? ' selected' : ''}>${esc(label)}</option>`)
      .join('') +
    `</select>` +
    `</div>` +
    `</div>` +
    `<div class="dash-chart-wrap">` +
    chart +
    (!hasSales
      ? `<div class="chart-empty-note">${icon('chart', 15)}<span>${esc(L('No sales in this period yet', 'এই সময়ে এখনও কোনো বিক্রয় হয়নি'))}</span></div>`
      : '') +
    `</div>` +
    `<div class="dash-metrics">` +
    metric(L('Avg. order', 'গড় অর্ডার'), formatMoney(r.avgOrder)) +
    metric(L('Gross profit', 'মোট লাভ'), formatMoney(r.grossProfit)) +
    metric(L('Net profit', 'নিট লাভ'), formatMoney(r.netProfit), safeCount(r.netProfit) < -0.005 ? 'is-neg' : '') +
    metric(L('Expenses', 'খরচ'), formatMoney(r.expenses)) +
    `</div>` +
    `</section>`
  );
}

/* ------------------------------------------------------- Top products */

function topProductsCard(data) {
  const top = data.topProducts.slice(0, 4);
  let body;
  if (!top.length) {
    body = emptyState({
      icon: 'chart',
      title: L('No product sales yet', 'এখনও পণ্য বিক্রি হয়নি'),
      text: L('Your best sellers will appear here once you record sales.', 'বিক্রয় লিখলে সবচেয়ে বেশি বিক্রি হওয়া পণ্য এখানে দেখা যাবে।')
    });
  } else {
    const segments = top.map((p, i) => ({
      label: p.name,
      value: safeCount(p.revenue),
      color: DONUT_COLORS[i % DONUT_COLORS.length]
    }));
    const donut = donutChart({
      segments,
      centerValue: fmtPct(top[0].sharePct),
      centerLabel: L('Top share', 'শীর্ষ অংশ'),
      size: 160,
      thickness: 20
    });
    const rows = top
      .map(
        (p, i) =>
          `<li class="tp-row">` +
          `<span class="tp-dot" style="background:${DONUT_COLORS[i % DONUT_COLORS.length]}"></span>` +
          `<span class="tp-name" title="${esc(p.name)}">${esc(p.name)}</span>` +
          `<span class="tp-share">${esc(fmtPct(p.sharePct))}</span>` +
          `</li>`
      )
      .join('');
    body = `<div class="tp-body"><div class="tp-donut">${donut}</div><ul class="tp-list">${rows}</ul></div>`;
  }
  return (
    `<section class="card dash-top-products dash-anim" aria-labelledby="dash-top-title">` +
    `<div class="card-head">` +
    `<div><h2 class="card-title" id="dash-top-title">${esc(L('Top selling products', 'সর্বাধিক বিক্রিত পণ্য'))}</h2>` +
    `<p class="card-sub">${esc(L('Share of revenue', 'আয়ের অংশ'))}</p></div>` +
    `</div>` +
    body +
    `</section>`
  );
}

/* ------------------------------------------------------- Recent activity */

function activityMeta(kind, tone) {
  if (kind === 'payment') {
    return { iconName: 'banknote', cls: 'blue', label: L('Payment', 'পেমেন্ট') };
  }
  if (kind === 'purchase') {
    return { iconName: 'truck', cls: 'dark', label: L('Purchase', 'ক্রয়') };
  }
  if (kind === 'expense') {
    return { iconName: 'receipt', cls: 'red', label: L('Expense', 'খরচ') };
  }
  if (tone === 'due') {
    return { iconName: 'cart', cls: 'amber', label: L('Due', 'বাকি') };
  }
  if (tone === 'paid') {
    return { iconName: 'cart', cls: 'green', label: L('Paid', 'পরিশোধিত') };
  }
  return { iconName: 'cart', cls: 'blue', label: L('Sale', 'বিক্রয়') };
}

function activityCard(data) {
  const list = data.recentActivity.slice(0, 5);
  let body;
  if (!list.length) {
    body = emptyState({
      icon: 'clock',
      title: L('No activity yet', 'এখনও কোনো কার্যক্রম নেই'),
      text: L('Sales, payments, purchases and expenses will show up here.', 'বিক্রয়, পেমেন্ট, ক্রয় ও খরচ এখানে দেখা যাবে।')
    });
  } else {
    body =
      `<div class="activity-list">` +
      list
        .map((a) => {
          const meta = activityMeta(a.kind, a.tone);
          const title = String(a.title ?? '');
          const subtitle = String(a.subtitle ?? '');
          return (
            `<div class="activity-row">` +
            `<span class="activity-ico tone-${meta.cls}">${icon(meta.iconName, 18)}</span>` +
            `<div class="activity-main">` +
            `<div class="activity-title" title="${esc(title)}">${esc(title)}</div>` +
            `<div class="activity-sub">` +
            `<span class="activity-tag tone-${meta.cls}">${esc(meta.label)}</span>` +
            (subtitle ? `<span class="activity-dot" aria-hidden="true">·</span><span class="activity-desc" title="${esc(subtitle)}">${esc(subtitle)}</span>` : '') +
            `</div>` +
            `</div>` +
            `<div class="activity-right">` +
            `<div class="activity-amt">${esc(formatMoney(a.amount))}</div>` +
            `<div class="activity-time">${esc(relativeTime(a.at))}</div>` +
            `</div>` +
            `</div>`
          );
        })
        .join('') +
      `</div>`;
  }
  return (
    `<section class="card dash-activity dash-anim" aria-labelledby="dash-activity-title">` +
    `<div class="card-head">` +
    `<div><h2 class="card-title" id="dash-activity-title">${esc(L('Recent activity', 'সাম্প্রতিক কার্যক্রম'))}</h2>` +
    `<p class="card-sub">${esc(L('Latest sales, payments & more', 'সর্বশেষ বিক্রয়, পেমেন্ট ও আরও'))}</p></div>` +
    `<button type="button" class="btn btn-ghost btn-sm dash-link" data-goto="sales" data-params='{"tab":"history"}'>${esc(L('View sales', 'বিক্রয় দেখুন'))} ${icon('chevronRight', 15)}</button>` +
    `</div>` +
    body +
    `</section>`
  );
}

/* ------------------------------------------------------ Product performance */

function productTableCard(data) {
  const rows = data.productTable.slice(0, 5);
  const head =
    `<div class="card-head dash-products-head">` +
    `<div><h2 class="card-title" id="dash-products-title">${esc(L('Product performance', 'পণ্যের কার্যকারিতা'))}</h2>` +
    `<p class="card-sub">${esc(L('Stock, pricing and units sold', 'স্টক, মূল্য ও বিক্রিত পরিমাণ'))}</p></div>` +
    `<button type="button" class="btn btn-ghost btn-sm dash-link" data-goto="products">${esc(L('View all', 'সব দেখুন'))} ${icon('chevronRight', 15)}</button>` +
    `</div>`;

  if (!rows.length) {
    return (
      `<section class="card card-flush dash-products dash-anim" aria-labelledby="dash-products-title">` +
      head +
      emptyState({
        icon: 'box',
        title: L('No products yet', 'এখনও কোনো পণ্য নেই'),
        text: L('Add the items you sell to start tracking stock and profit.', 'স্টক ও লাভ দেখতে আপনার বিক্রিত পণ্যগুলো যোগ করুন।'),
        action: `<button type="button" class="btn btn-primary btn-sm" data-goto="products">${icon('plus', 16)} ${esc(L('Add product', 'পণ্য যোগ করুন'))}</button>`
      }) +
      `</section>`
    );
  }

  const body = rows
    .map((p) => {
      const stock = safeCount(p.stock);
      const lowLevel = safeCount(p.low_stock_level);
      const status = p.stock_status || (stock <= 0 ? 'out' : stock <= lowLevel ? 'low' : 'ok');
      const stockBadge =
        status === 'out'
          ? badge(L('Out', 'শেষ'), 'danger')
          : status === 'low'
            ? badge(L('Low', 'কম'), 'warning')
            : '';
      const margin = Number(p.margin_pct);
      const marginHtml = Number.isFinite(margin)
        ? `<span class="margin-val ${margin > 0.005 ? 'is-pos' : 'is-flat'}">${esc(fmtPct(margin))}</span>`
        : `<span class="muted">—</span>`;
      return (
        `<tr>` +
        `<td>` +
        `<div class="cell-item">` +
        `<span class="thumb">${icon('box', 18)}</span>` +
        `<div class="cell-stack">` +
        `<span class="cell-main">${esc(p.name)}</span>` +
        `<span class="cell-sub">${esc(p.category_name || L('Uncategorized', 'অবিভাগ'))}</span>` +
        `</div>` +
        `</div>` +
        `</td>` +
        `<td>` +
        `<div class="stock-cell">` +
        `<span class="mono-num stock-num">${esc(formatQty(stock))}<span class="stock-unit">${esc(p.unit || '')}</span></span>` +
        stockBadge +
        `</div>` +
        `</td>` +
        `<td class="num">${esc(formatMoney(p.purchase_price))}</td>` +
        `<td class="num">${marginHtml}</td>` +
        `<td class="num strong">${esc(formatMoney(p.sale_price))}</td>` +
        `<td class="num">${esc(formatQty(p.sold_qty || 0))}</td>` +
        `</tr>`
      );
    })
    .join('');

  return (
    `<section class="card card-flush dash-products dash-anim" aria-labelledby="dash-products-title">` +
    head +
    `<div class="table-wrap dash-table-wrap">` +
    `<table class="table dash-table">` +
    `<thead><tr>` +
    `<th scope="col">${esc(L('Item', 'পণ্য'))}</th>` +
    `<th scope="col">${esc(L('Stock', 'স্টক'))}</th>` +
    `<th scope="col" class="num">${esc(L('Cost', 'ক্রয়'))}</th>` +
    `<th scope="col" class="num">${esc(L('Margin', 'মার্জিন'))}</th>` +
    `<th scope="col" class="num">${esc(L('Price', 'বিক্রয়'))}</th>` +
    `<th scope="col" class="num">${esc(L('Sold', 'বিক্রি'))}</th>` +
    `</tr></thead>` +
    `<tbody>${body}</tbody>` +
    `</table>` +
    `</div>` +
    `</section>`
  );
}

/* ----------------------------------------------------------- Right rail */

function customersCard(c) {
  const total = safeCount(c.totalActive);
  const withDue = safeCount(c.withDue);
  const clear = safeCount(c.clear);
  const newCount = safeCount(c.newThisPeriod);
  const duePctRaw = Number(c.duePct);
  const duePct = Number.isFinite(duePctRaw)
    ? Math.max(0, Math.min(100, duePctRaw))
    : total > 0
      ? (withDue / total) * 100
      : 0;

  const segs = [];
  if (withDue > 0) segs.push(`<span class="cust-seg due" style="flex-grow:${withDue}"></span>`);
  if (clear > 0) segs.push(`<span class="cust-seg clear" style="flex-grow:${clear}"></span>`);

  return (
    `<article class="card dash-customers dash-anim" data-goto="customers" role="button" tabindex="0" aria-label="${esc(`${L('Total customers', 'মোট গ্রাহক')}: ${formatNumber(total, 0)}. ${L('Open customers', 'গ্রাহক দেখুন')}`)}">` +
    `<div class="cust-head">` +
    `<span class="dash-feature-label">${esc(L('Total Customers', 'মোট গ্রাহক'))}</span>` +
    `<span class="cust-more" aria-hidden="true">${icon('more', 18)}</span>` +
    `</div>` +
    `<div class="cust-value">${esc(formatNumber(total, 0))}</div>` +
    `<div class="cust-delta-row">` +
    `<span class="cust-delta"><span class="cust-arrow" aria-hidden="true">↑</span> +${esc(formatNumber(newCount, 0))}</span>` +
    `<span class="cust-delta-label">${esc(L('new this month', 'এই মাসে নতুন'))}</span>` +
    `</div>` +
    `<div class="cust-bar" aria-hidden="true">${segs.join('')}</div>` +
    `<div class="cust-foot">` +
    `<div class="cust-legend">` +
    `<span class="cust-legend-item"><span class="cust-dot is-due"></span>${esc(L('With due', 'বাকি আছে'))} <b>${esc(formatNumber(withDue, 0))}</b></span>` +
    `<span class="cust-legend-item"><span class="cust-dot is-clear"></span>${esc(L('Clear', 'পরিষ্কার'))} <b>${esc(formatNumber(clear, 0))}</b></span>` +
    `</div>` +
    `<div class="cust-pill-wrap">` +
    `<span class="cust-pill">${esc(fmtPct(duePct))}</span>` +
    `<span class="cust-pill-label">${esc(L('with due', 'বাকি সহ'))}</span>` +
    `</div>` +
    `</div>` +
    `</article>`
  );
}

function revenueCard(data) {
  const r = data.revenue;
  const total = safeCount(r.total);
  const prev = safeCount(r.prevTotal);
  const rawDelta = r.deltaPct;
  const delta = rawDelta === null || rawDelta === undefined || rawDelta === '' ? null : Number(rawDelta);
  let pill;
  if (delta === null || !Number.isFinite(delta)) {
    pill = `<span class="rev-delta">${esc(total > 0.005 ? L('New', 'নতুন') : '—')}</span>`;
  } else {
    const up = delta >= 0;
    pill = `<span class="rev-delta${up ? '' : ' is-down'}"><span aria-hidden="true">${up ? '↑' : '↓'}</span> ${esc(formatNumber(Math.abs(delta), 'auto'))}%</span>`;
  }
  const points = data.buckets.map((b) => ({ label: bucketLabel(b), value: safeCount(b.collected) }));
  const bars = miniBars({ points, height: 84, width: 300 });
  const totalStr = formatMoney(total);

  return (
    `<article class="card dash-revenue dash-anim" data-goto="reports" role="button" tabindex="0" aria-label="${esc(`${L('Total revenue', 'মোট আয়')}: ${totalStr}. ${L('Open reports', 'রিপোর্ট দেখুন')}`)}">` +
    `<div class="rev-head">` +
    `<span class="dash-feature-label">${esc(L('Total Revenue', 'মোট আয়'))}</span>` +
    `<span class="rev-ico" aria-hidden="true">${icon('sparkles', 17)}</span>` +
    `</div>` +
    `<div class="rev-value${totalStr.length > 11 ? ' is-long' : ''}">${esc(totalStr)}</div>` +
    `<div class="rev-delta-row">` +
    pill +
    `<span class="rev-prev">${esc(L('vs', 'বনাম'))} ${esc(formatMoney(prev))} ${esc(L('last period', 'গত সময়'))}</span>` +
    `</div>` +
    `<div class="rev-bars">${bars}</div>` +
    `</article>`
  );
}

function todayCard(data) {
  const t = data.today;
  const points = data.trend.map((p) => ({
    label: weekdayShort(p.date) || String(p.label ?? ''),
    value: safeCount(p.value)
  }));
  const chart = lineChart({
    points,
    height: 88,
    width: 300,
    stroke: '#101114',
    fill: 'rgba(47,139,255,.12)',
    marker: true,
    labelColor: 'rgba(52,64,84,.55)'
  });
  const salesStr = formatMoney(t.sales);

  return (
    `<article class="card dash-today dash-anim" data-goto="sales" data-params='{"tab":"history"}' role="button" tabindex="0" aria-label="${esc(`${L("Today's sales", 'আজকের বিক্রয়')}: ${salesStr}. ${L('Open sales history', 'বিক্রয়ের তালিকা দেখুন')}`)}">` +
    `<div class="today-head">` +
    `<span class="dash-feature-label">${esc(L("Today's Sales", 'আজকের বিক্রয়'))}</span>` +
    `<span class="today-ico" aria-hidden="true">${icon('receipt', 17)}</span>` +
    `</div>` +
    `<div class="today-value${salesStr.length > 11 ? ' is-long' : ''}">${esc(salesStr)}</div>` +
    `<div class="today-sub">` +
    `<span>${esc(formatNumber(safeCount(t.orders), 0))} ${esc(L('orders', 'অর্ডার'))}</span>` +
    `<span class="today-dot" aria-hidden="true">·</span>` +
    `<span>${esc(L('Profit', 'লাভ'))} <b>${esc(formatMoney(t.profit))}</b></span>` +
    `</div>` +
    `<div class="today-chart">${chart}</div>` +
    `</article>`
  );
}

function railActions() {
  return (
    `<div class="dash-rail-actions">` +
    `<button type="button" class="btn btn-primary btn-lg dash-export" data-goto="reports">${icon('download', 18)} ${esc(L('Export report', 'রিপোর্ট এক্সপোর্ট'))}</button>` +
    `<p class="dash-tip">${icon('shield', 15)}<span>${esc(L('All data is stored safely on this computer.', 'সব তথ্য এই কম্পিউটারেই নিরাপদে সংরক্ষিত থাকে।'))}</span></p>` +
    `</div>`
  );
}

/* --------------------------------------------------------------- View */

function view(data) {
  const isEmpty = data.isEmpty || {};
  const showOnboarding = !!(isEmpty.noProducts && isEmpty.noSales);
  const actions = `<button type="button" class="btn btn-primary" data-goto="sales" data-params='{"tab":"pos","fresh":1}'>${icon('plus', 18)} ${esc(L('New Sale', 'নতুন বিক্রয়'))}</button>`;

  return (
    `<div class="page dash-page">` +
    pageHeader({
      title: L('Overview', 'ওভারভিউ'),
      subtitle: L('Detailed information about your store', 'আপনার দোকানের বিস্তারিত তথ্য'),
      actions
    }) +
    (showOnboarding ? onboardingHtml() : '') +
    `<div class="dash-grid">` +
    `<div class="dash-main">` +
    analyticsCard(data) +
    `<div class="dash-mid">` +
    topProductsCard(data) +
    activityCard(data) +
    `</div>` +
    productTableCard(data) +
    `</div>` +
    `<aside class="dash-rail" aria-label="${esc(L('Key numbers', 'প্রধান সংখ্যা'))}">` +
    customersCard(data.customers) +
    revenueCard(data) +
    todayCard(data) +
    railActions() +
    `</aside>` +
    `</div>` +
    `</div>`
  );
}

function errorView(err) {
  const msg = err && err.message ? String(err.message) : L('Something went wrong.', 'কিছু একটা ভুল হয়েছে।');
  return (
    `<div class="page dash-page">` +
    pageHeader({
      title: L('Overview', 'ওভারভিউ'),
      subtitle: L('Detailed information about your store', 'আপনার দোকানের বিস্তারিত তথ্য')
    }) +
    `<div class="card state-card">` +
    emptyState({
      icon: 'alert',
      title: L("Couldn't load your overview", 'ওভারভিউ লোড করা যায়নি'),
      text: msg,
      action: `<button type="button" class="btn btn-primary" data-dash-retry>${icon('refresh', 17)} ${esc(L('Try again', 'আবার চেষ্টা করুন'))}</button>`
    }) +
    `</div>` +
    `</div>`
  );
}

function bind(root, ctx) {
  const select = root.querySelector('.dash-period');
  if (select) {
    select.addEventListener('change', () => {
      period = PERIODS.includes(select.value) ? select.value : 'month';
      if (ctx && typeof ctx.rerender === 'function') ctx.rerender();
    });
  }
  const retry = root.querySelector('[data-dash-retry]');
  if (retry) {
    retry.addEventListener('click', () => render(root, ctx || {}));
  }
}

export async function render(root, ctx = {}) {
  if (ctx.params && PERIODS.includes(ctx.params.period)) period = ctx.params.period;
  const seq = ++loadSeq;
  root.innerHTML = spinner(L('Loading overview…', 'ওভারভিউ লোড হচ্ছে…'));
  let raw;
  try {
    raw = await api('dashboard.get', { period });
  } catch (err) {
    if (seq !== loadSeq) return;
    root.innerHTML = errorView(err);
    bind(root, ctx);
    return;
  }
  if (seq !== loadSeq) return;
  const data = normalize(raw);
  root.innerHTML = view(data);
  bind(root, ctx);
}
