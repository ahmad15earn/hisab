'use strict';

/**
 * Printable documents (receipt + business report).
 * Pure Node: embeds local Hind Siliguri woff2 fonts as base64 so Chromium can
 * render Bangla offline in both PDF (printToPDF) and paper printing. Text stays
 * real selectable DOM text.
 */

const fs = require('node:fs');
const path = require('node:path');

const FONT_DIR = path.join(__dirname, '..', 'renderer', 'assets', 'fonts');
const FONT_WEIGHTS = ['400', '600', '700'];
const BN_UNICODE_RANGE = 'U+0980-09FF, U+200C-200D, U+25CC, U+20B9, U+09F3';
const LATIN_UNICODE_RANGE = 'U+0000-024F, U+2000-206F, U+20AC, U+2122, U+2212';

let fontCssCache = null;

function fontCss() {
  if (fontCssCache !== null) return fontCssCache;
  const faces = [];
  const read = (file) => {
    try {
      return fs.readFileSync(path.join(FONT_DIR, file)).toString('base64');
    } catch (_e) {
      return null;
    }
  };
  for (const w of FONT_WEIGHTS) {
    const bn = read(`hind-siliguri-bengali-${w}-normal.woff2`);
    if (bn) {
      faces.push(
        `@font-face{font-family:'Hind Siliguri';font-style:normal;font-weight:${w};font-display:block;` +
        `src:url(data:font/woff2;base64,${bn}) format('woff2');unicode-range:${BN_UNICODE_RANGE};}`
      );
    }
    const la = read(`hind-siliguri-latin-${w}-normal.woff2`);
    if (la) {
      faces.push(
        `@font-face{font-family:'Hind Siliguri';font-style:normal;font-weight:${w};font-display:block;` +
        `src:url(data:font/woff2;base64,${la}) format('woff2');unicode-range:${LATIN_UNICODE_RANGE};}`
      );
    }
  }
  fontCssCache = faces.join('\n');
  return fontCssCache;
}

/* ------------------------------ formatting ------------------------------ */

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const BN_MONTHS = ['জানু', 'ফেব', 'মার্চ', 'এপ্রি', 'মে', 'জুন', 'জুল', 'আগ', 'সেপ্ট', 'অক্টো', 'নভে', 'ডিসে'];
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function digits(s, lang) {
  const str = String(s);
  return lang === 'bn' ? str.replace(/\d/g, (d) => BN_DIGITS[Number(d)]) : str;
}

function fmtNum(n, lang, decimals) {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  const frac = Math.abs(abs - Math.round(abs)) > 1e-9;
  const minF = decimals !== undefined ? decimals : (frac ? 2 : 0);
  const body = abs.toLocaleString('en-IN', { minimumFractionDigits: minF, maximumFractionDigits: Math.max(minF, 2) });
  return digits(`${v < 0 && abs > 0 ? '-' : ''}${body}`, lang);
}

function fmtMoney(n, lang, decimals = 2) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const body = digits(Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }), lang);
  return `${v < 0 ? '-৳ ' : '৳ '}${body}`;
}

function fmtQty(n, lang) {
  const v = Math.round((Number(n) || 0) * 1e6) / 1e6;
  return digits(String(Number(v.toFixed(3))), lang);
}

function fmtDate(dateStr, lang) {
  const s = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return digits(String(dateStr || ''), lang);
  const [y, m, d] = s.split('-').map(Number);
  const months = lang === 'bn' ? BN_MONTHS : EN_MONTHS;
  return digits(`${d} ${months[m - 1]} ${y}`, lang);
}

function fmtDateTime(dtStr, lang) {
  const s = String(dtStr || '');
  const [datePart, timePart] = s.split(' ');
  let out = fmtDate(datePart, lang);
  if (timePart) {
    const [hh, mm] = timePart.split(':').map(Number);
    if (Number.isFinite(hh) && Number.isFinite(mm)) {
      const ampm = hh >= 12 ? 'PM' : 'AM';
      const h12 = hh % 12 === 0 ? 12 : hh % 12;
      out += `, ${digits(`${h12}:${String(mm).padStart(2, '0')}`, lang)} ${ampm}`;
    }
  }
  return out;
}

function localNowStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function esc(v) {
  return String(v === undefined || v === null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ------------------------------ shared pieces ------------------------------ */

const LOGO_MARK = `<svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#101114"/><path d="M9.5 11.5h13l-1.2 9.2a2.4 2.4 0 0 1-2.38 2.08h-5.84a2.4 2.4 0 0 1-2.38-2.08L9.5 11.5Z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="M12.6 11.5a3.4 3.4 0 0 1 6.8 0" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/><path d="m12.6 16.2 2.4 2.4 4.4-4.6" fill="none" stroke="#4DA3FF" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function brandRow(label) {
  return `<div class="brandbar"><div class="brand"><span class="brand-mark">${LOGO_MARK}</span><span class="brand-word">HISAB</span></div><span class="doc-tag">${esc(label)}</span></div>`;
}

const BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:#F1F5FA;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:'Hind Siliguri','Segoe UI',sans-serif;color:#101114;font-size:10.5pt;line-height:1.45;font-weight:400}
.sheet{background:#fff;padding:14mm 13mm 12mm;position:relative}
.num{font-variant-numeric:tabular-nums;white-space:nowrap}
.muted{color:#7C8798}
.right{text-align:right}
.center{text-align:center}
`.trim();

/* ------------------------------ receipt ------------------------------ */

const RECEIPT_TEXT = {
  en: {
    invoice: 'INVOICE', invoiceNo: 'Invoice No', date: 'Date', billedTo: 'Billed To', walkIn: 'Walk-in Customer',
    paymentMethod: 'Payment Method', status: 'Status', paid: 'PAID', due: 'DUE', void: 'VOID', completed: 'Paid in full',
    sl: '#', item: 'Item', qty: 'Qty', price: 'Unit Price', amount: 'Amount',
    subtotal: 'Subtotal', discount: 'Discount', total: 'Grand Total', paidLabel: 'Paid', dueLabel: 'Due', note: 'Note',
    thanks: 'Thank you for shopping with us!', thanksSub: 'We look forward to serving you again.',
    generated: 'Generated offline by HISAB', items: 'items', itemOne: 'item', phone: 'Phone', address: 'Address',
    itemCount: 'Items',
  },
  bn: {
    invoice: 'ইনভয়েস', invoiceNo: 'ইনভয়েস নম্বর', date: 'তারিখ', billedTo: 'ক্রেতা', walkIn: 'খুচরা ক্রেতা',
    paymentMethod: 'পেমেন্ট মাধ্যম', status: 'অবস্থা', paid: 'পরিশোধিত', due: 'বাকি', void: 'বাতিল', completed: 'সম্পূর্ণ পরিশোধিত',
    sl: 'ক্র.', item: 'পণ্য', qty: 'পরিমাণ', price: 'একক দর', amount: 'মোট',
    subtotal: 'সাবটোটাল', discount: 'ছাড়', total: 'সর্বমোট', paidLabel: 'পরিশোধ', dueLabel: 'বাকি', note: 'নোট',
    thanks: 'আমাদের সাথে কেনাকাটার জন্য ধন্যবাদ!', thanksSub: 'আবার আসবেন, পাশে থাকব।',
    generated: 'HISAB দ্বারা অফলাইনে তৈরি', items: 'টি পণ্য', itemOne: 'টি পণ্য', phone: 'ফোন', address: 'ঠিকানা',
    itemCount: 'পণ্য সংখ্যা',
  },
};

const RECEIPT_CSS = `
${BASE_CSS}
.sheet{padding:15mm 14mm 12mm}
.brandbar{display:flex;justify-content:space-between;align-items:center;margin-bottom:11mm}
.brand{display:flex;align-items:center;gap:8px}
.brand-mark{display:inline-flex}
.brand-word{font-weight:700;font-size:15pt;letter-spacing:.18em}
.doc-tag{font-size:8.5pt;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:#0B6BFF;background:#EAF3FF;padding:5px 12px;border-radius:999px}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:10mm;padding-bottom:7mm;border-bottom:1.5px solid #101114}
.shop-name{font-size:25pt;font-weight:700;line-height:1.15;letter-spacing:-.01em}
.shop-meta{margin-top:4px;color:#5B6675;font-size:9.5pt}
.inv-box{text-align:right;flex-shrink:0}
.inv-label{font-size:8pt;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#7C8798}
.inv-no{font-size:14pt;font-weight:700;color:#0B6BFF;margin-top:2px}
.inv-date{font-size:9pt;color:#5B6675;margin-top:2px}
.status-pill{display:inline-block;margin-top:6px;padding:3px 11px;border-radius:999px;font-size:8pt;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.status-paid{background:#E8F8F0;color:#0B8A50}
.status-due{background:#FFF5E5;color:#B45309}
.status-void{background:#FDECEC;color:#C0363B}
.meta-grid{display:flex;gap:8mm;padding:6mm 0 5mm}
.meta-col{flex:1;min-width:0}
.meta-col.right-col{flex:1.1}
.meta-k{font-size:7.8pt;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:#7C8798;margin-bottom:3px}
.meta-v{font-size:10.5pt;font-weight:600;color:#101114}
.meta-sub{font-size:9pt;color:#5B6675;margin-top:1px}
table.items{width:100%;border-collapse:collapse;margin-top:2mm}
table.items thead th{background:#101114;color:#fff;font-size:8.2pt;font-weight:600;letter-spacing:.08em;text-transform:uppercase;padding:8px 10px;text-align:left}
table.items thead th.num{text-align:right}
table.items thead th:first-child{border-radius:8px 0 0 8px;width:34px;text-align:center}
table.items thead th:last-child{border-radius:0 8px 8px 0}
table.items tbody td{padding:8px 10px;border-bottom:1px solid #EEF2F7;vertical-align:top;font-size:9.8pt}
table.items tbody td:first-child{text-align:center;color:#7C8798;font-weight:600}
table.items tbody tr:nth-child(even) td{background:#FAFCFF}
.it-name{font-weight:600;color:#101114}
.it-unit{font-size:8.2pt;color:#7C8798;margin-top:1px}
.totals-wrap{display:flex;justify-content:space-between;gap:8mm;margin-top:6mm;align-items:flex-start}
.notes{flex:1;min-width:0}
.note-box{background:#F6F8FB;border-radius:10px;padding:9px 12px;font-size:9pt;color:#344054}
.note-box b{display:block;font-size:7.8pt;text-transform:uppercase;letter-spacing:.1em;color:#7C8798;margin-bottom:2px}
.vat-note{font-size:8.5pt;color:#7C8798;line-height:1.5}
.totals{width:72mm;flex-shrink:0}
.t-row{display:flex;justify-content:space-between;padding:4px 2px;font-size:9.8pt;color:#344054}
.t-row .lbl{font-weight:400}
.t-row.disc .val{color:#C0363B}
.t-rule{border-top:1px dashed #D5DCE6;margin:4px 0}
.t-total{display:flex;justify-content:space-between;align-items:center;background:#101114;color:#fff;border-radius:11px;padding:10px 13px;margin:5px 0 6px}
.t-total .lbl{font-size:9pt;font-weight:600;letter-spacing:.06em;text-transform:uppercase;opacity:.75}
.t-total .val{font-size:15pt;font-weight:700}
.t-paid .val{color:#0B8A50;font-weight:600}
.t-due .val{color:#C0363B;font-weight:700}
.t-due.zero .val{color:#5B6675;font-weight:600}
.void-stamp{position:absolute;top:74mm;left:50%;transform:translateX(-50%) rotate(-14deg);border:4px solid rgba(192,54,59,.5);color:rgba(192,54,59,.5);font-size:44pt;font-weight:700;letter-spacing:.22em;padding:4px 22px 4px 28px;border-radius:10px;pointer-events:none;z-index:2}
.receipt-foot{margin-top:12mm;padding-top:5mm;border-top:1px solid #EEF2F7;display:flex;justify-content:space-between;align-items:flex-end;gap:8mm}
.thanks{font-size:11pt;font-weight:600;color:#101114}
.thanks-sub{font-size:9pt;color:#7C8798;margin-top:1px}
.foot-brand{font-size:8pt;color:#9AA4B2;text-align:right;white-space:nowrap}
.foot-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:#2F8BFF;margin-right:5px;vertical-align:middle}
`;

function buildReceiptHtml(detail) {
  const { sale, items, shop } = detail;
  const lang = shop && shop.language === 'bn' ? 'bn' : 'en';
  const T = RECEIPT_TEXT[lang];
  const isVoid = sale.status === 'void';
  const dueVal = Number(sale.due_amount) || 0;
  const paidVal = Number(sale.paid) || 0;
  const statusKey = isVoid ? 'void' : dueVal > 0.005 ? 'due' : 'paid';
  const statusClass = isVoid ? 'status-void' : dueVal > 0.005 ? 'status-due' : 'status-paid';
  const itemCount = (items || []).length;

  const rows = (items || []).map((it, i) => `
        <tr>
          <td class="num">${digits(i + 1, lang)}</td>
          <td><div class="it-name">${esc(it.product_name)}</div><div class="it-unit">${esc(fmtQty(it.quantity, lang))} ${esc(it.unit)} × ${esc(fmtMoney(it.unit_price, lang))}</div></td>
          <td class="num right">${esc(fmtQty(it.quantity, lang))} ${esc(it.unit)}</td>
          <td class="num right">${esc(fmtMoney(it.unit_price, lang))}</td>
          <td class="num right">${esc(fmtMoney(it.subtotal, lang))}</td>
        </tr>`).join('');

  const discount = Number(sale.discount) || 0;
  const shopMeta = [shop.shop_address, shop.shop_phone ? `${T.phone}: ${shop.shop_phone}` : ''].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ');
  const customerName = sale.customer_name || T.walkIn;
  const customerPhone = sale.customer_phone ? `${T.phone}: ${sale.customer_phone}` : '';

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(T.invoice)} ${esc(sale.invoice_no)}</title>
<style>
${fontCss()}
@page{size:A4;margin:0}
${RECEIPT_CSS}
</style>
</head>
<body>
<div class="sheet">
  ${isVoid ? `<div class="void-stamp">${esc(T.void)}</div>` : ''}
  ${brandRow(T.invoice)}
  <div class="head">
    <div>
      <div class="shop-name">${esc(shop.shop_name || 'HISAB')}</div>
      ${shopMeta ? `<div class="shop-meta">${shopMeta}</div>` : ''}
    </div>
    <div class="inv-box">
      <div class="inv-label">${esc(T.invoiceNo)}</div>
      <div class="inv-no num">${esc(sale.invoice_no)}</div>
      <div class="inv-date">${esc(fmtDateTime(sale.sold_at, lang))}</div>
      <span class="status-pill ${statusClass}">${esc(T[statusKey])}</span>
    </div>
  </div>
  <div class="meta-grid">
    <div class="meta-col">
      <div class="meta-k">${esc(T.billedTo)}</div>
      <div class="meta-v">${esc(customerName)}</div>
      ${customerPhone ? `<div class="meta-sub">${esc(customerPhone)}</div>` : ''}
    </div>
    <div class="meta-col right-col">
      <div class="meta-k">${esc(T.paymentMethod)}</div>
      <div class="meta-v">${esc(sale.payment_method || 'Cash')}</div>
      <div class="meta-sub">${esc(digits(itemCount, lang))} ${esc(itemCount === 1 ? T.itemOne : T.items)}</div>
    </div>
  </div>
  <table class="items">
    <thead>
      <tr><th>${esc(T.sl)}</th><th>${esc(T.item)}</th><th class="num">${esc(T.qty)}</th><th class="num">${esc(T.price)}</th><th class="num">${esc(T.amount)}</th></tr>
    </thead>
    <tbody>${rows || `<tr><td colspan="5" class="center muted">—</td></tr>`}
    </tbody>
  </table>
  <div class="totals-wrap">
    <div class="notes">
      ${sale.note ? `<div class="note-box"><b>${esc(T.note)}</b>${esc(sale.note)}</div>` : `<div class="vat-note">${esc(T.thanksSub)}</div>`}
    </div>
    <div class="totals">
      <div class="t-row"><span class="lbl">${esc(T.subtotal)}</span><span class="val num">${esc(fmtMoney(sale.subtotal, lang))}</span></div>
      ${discount > 0 ? `<div class="t-row disc"><span class="lbl">${esc(T.discount)}</span><span class="val num">− ${esc(fmtMoney(discount, lang))}</span></div>` : ''}
      <div class="t-total"><span class="lbl">${esc(T.total)}</span><span class="val num">${esc(fmtMoney(sale.total, lang))}</span></div>
      <div class="t-row t-paid"><span class="lbl">${esc(T.paidLabel)}</span><span class="val num">${esc(fmtMoney(paidVal, lang))}</span></div>
      <div class="t-row t-due ${dueVal > 0.005 ? '' : 'zero'}"><span class="lbl">${esc(T.dueLabel)}</span><span class="val num">${esc(fmtMoney(Math.max(dueVal, 0), lang))}</span></div>
    </div>
  </div>
  <div class="receipt-foot">
    <div>
      <div class="thanks">${esc(T.thanks)}</div>
      <div class="thanks-sub">${esc(T.thanksSub)}</div>
    </div>
    <div class="foot-brand"><span class="foot-dot"></span>${esc(T.generated)}</div>
  </div>
</div>
</body>
</html>`;
}

/* ------------------------------ report ------------------------------ */

const REPORT_TEXT = {
  en: {
    title: 'Business Report', subtitle: 'Sales, profit, expenses & dues overview', period: 'Period', generated: 'Generated',
    days: 'days', summary: 'Executive Summary',
    salesTotal: 'Total Sales', grossProfit: 'Gross Profit', netProfit: 'Net Profit', expenses: 'Expenses',
    collected: 'Collected', creditSales: 'Credit Sales', purchases: 'Purchases', paymentsReceived: 'Payments Received',
    breakdown: 'Sales & Expenses Breakdown', periodCol: 'Period', salesCol: 'Sales', collectedCol: 'Collected', dueCol: 'Credit Due',
    cogsCol: 'COGS', profitCol: 'Profit', expensesCol: 'Expenses', totalRow: 'Total',
    paymentMethods: 'Payment Methods', methodCol: 'Method', amountCol: 'Amount', countCol: 'Sales',
    topProducts: 'Top Selling Products', productCol: 'Product', qtyCol: 'Qty Sold', revenueCol: 'Revenue', profitCol2: 'Profit',
    expensesByCategory: 'Expenses by Category', categoryCol: 'Category',
    customerDues: 'Customer Dues', supplierDues: 'Supplier Payables', nameCol: 'Name', phoneCol: 'Phone', dueLabel: 'Due',
    lowStock: 'Low Stock Alert', stockCol: 'In Stock', reorderCol: 'Reorder Level', unitCol: 'Unit',
    noData: 'No records in this period.', footer: 'Generated offline by HISAB · All figures in BDT (৳)',
    invoices: 'invoices', cogsNote: 'Cost of goods sold', discounts: 'Discounts', avgSale: 'Average sale',
    topCustomers: 'Top 10 outstanding customers', topSuppliers: 'Top 10 unpaid suppliers',
  },
  bn: {
    title: 'ব্যবসায়িক রিপোর্ট', subtitle: 'বিক্রয়, লাভ, খরচ ও বাকির সারসংক্ষেপ', period: 'সময়কাল', generated: 'তৈরি',
    days: 'দিন', summary: 'সারসংক্ষেপ',
    salesTotal: 'মোট বিক্রয়', grossProfit: 'মোট লাভ', netProfit: 'নিট লাভ', expenses: 'মোট খরচ',
    collected: 'আদায়', creditSales: 'বাকিতে বিক্রয়', purchases: 'মোট ক্রয়', paymentsReceived: 'পেমেন্ট প্রাপ্তি',
    breakdown: 'বিক্রয় ও খরচের বিবরণ', periodCol: 'সময়', salesCol: 'বিক্রয়', collectedCol: 'আদায়', dueCol: 'বাকি',
    cogsCol: 'ক্রয়মূল্য', profitCol: 'লাভ', expensesCol: 'খরচ', totalRow: 'সর্বমোট',
    paymentMethods: 'পেমেন্ট মাধ্যম', methodCol: 'মাধ্যম', amountCol: 'টাকা', countCol: 'বিক্রয় সংখ্যা',
    topProducts: 'সর্বাধিক বিক্রীত পণ্য', productCol: 'পণ্য', qtyCol: 'বিক্রীত পরিমাণ', revenueCol: 'রাজস্ব', profitCol2: 'লাভ',
    expensesByCategory: 'খরচের বিভাগ', categoryCol: 'বিভাগ',
    customerDues: 'গ্রাহকের বাকি', supplierDues: 'সরবরাহকারীর দেনা', nameCol: 'নাম', phoneCol: 'ফোন', dueLabel: 'বাকি',
    lowStock: 'কম স্টকের পণ্য', stockCol: 'মজুত', reorderCol: 'সতর্কতা মাত্রা', unitCol: 'একক',
    noData: 'এই সময়ে কোনো তথ্য নেই।', footer: 'HISAB দ্বারা অফলাইনে তৈরি · সকল অর্থ টাকায় (৳)',
    invoices: 'টি ইনভয়েস', cogsNote: 'বিক্রীত পণ্যের ক্রয়মূল্য', discounts: 'মোট ছাড়', avgSale: 'গড় বিক্রয়',
    topCustomers: 'সর্বাধিক বাকি থাকা ১০ জন গ্রাহক', topSuppliers: 'সর্বাধিক দেনা থাকা ১০ জন সরবরাহকারী',
  },
};

const REPORT_CSS = `
${BASE_CSS}
body{font-size:9.4pt}
.sheet{padding:13mm 12mm 11mm}
.brandbar{display:flex;justify-content:space-between;align-items:center;margin-bottom:7mm}
.brand{display:flex;align-items:center;gap:8px}
.brand-mark{display:inline-flex}
.brand-word{font-weight:700;font-size:14pt;letter-spacing:.18em}
.doc-tag{font-size:8pt;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:#0B6BFF;background:#EAF3FF;padding:4px 11px;border-radius:999px}
.rpt-title{font-size:23pt;font-weight:700;line-height:1.12;letter-spacing:-.015em}
.shop-line{font-size:10.5pt;font-weight:600;color:#344054;margin-top:3px}
.shop-meta{font-size:8.8pt;color:#7C8798;margin-top:1px}
.period-bar{display:flex;justify-content:space-between;align-items:center;gap:6mm;margin-top:5mm;background:#F6F8FB;border-radius:12px;padding:8px 12px}
.period-bar .k{font-size:7.4pt;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:#7C8798;display:block}
.period-bar .v{font-size:10pt;font-weight:600;color:#101114}
.period-bar .sub{font-size:8.4pt;color:#7C8798;font-weight:400;margin-left:4px}
.sec-title{font-size:11.5pt;font-weight:700;letter-spacing:-.005em;margin:0 0 2.5mm;display:flex;align-items:center;gap:6px}
.sec-title::before{content:'';width:4px;height:14px;border-radius:3px;background:#2F8BFF;display:inline-block}
.summary-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;margin-top:5mm}
.kpi{border:1px solid #E7ECF3;border-radius:13px;padding:9px 11px;background:#fff;break-inside:avoid}
.kpi .k{font-size:7.4pt;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:#7C8798}
.kpi .v{font-size:14.5pt;font-weight:700;margin-top:2px;letter-spacing:-.01em;line-height:1.2}
.kpi .s{font-size:7.8pt;color:#7C8798;margin-top:1px}
.kpi.dark{background:#101114;border-color:#101114;color:#fff}
.kpi.dark .k{color:rgba(255,255,255,.62)}
.kpi.dark .v{color:#fff}
.kpi.dark .s{color:rgba(255,255,255,.55)}
.kpi.sky{background:linear-gradient(135deg,#3D9BFF 0%,#1E7BFF 55%,#77B2FF 100%);border-color:transparent;color:#fff}
.kpi.sky .k{color:rgba(255,255,255,.8)}
.kpi.sky .v{color:#fff}
.kpi.sky .s{color:rgba(255,255,255,.75)}
.kpi.pos .v{color:#0B8A50}
.kpi.neg .v{color:#C0363B}
.note-strip{display:flex;flex-wrap:wrap;gap:4mm;font-size:8.4pt;color:#5B6675;margin-top:3.2mm;padding:0 2px}
.note-strip b{color:#101114;font-weight:600}
.block{margin-top:6mm;break-inside:avoid}
.two-col{display:flex;gap:4mm;margin-top:6mm;align-items:flex-start}
.two-col > .block{flex:1;min-width:0;margin-top:0}
table.grid{width:100%;border-collapse:collapse;font-size:8.9pt}
table.grid th{font-size:7.3pt;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#7C8798;text-align:left;padding:6px 8px;border-bottom:1.2px solid #DFE6EF;white-space:nowrap}
table.grid th.num,table.grid td.num{text-align:right}
table.grid td{padding:5.5px 8px;border-bottom:1px solid #F0F3F8;vertical-align:top}
table.grid tbody tr:nth-child(even) td{background:#FAFCFF}
table.grid tfoot td{padding:6px 8px;font-weight:700;border-top:1.2px solid #101114;border-bottom:none;background:#fff!important}
table.grid td.name{font-weight:600;color:#101114}
table.grid td.sub{color:#7C8798;font-size:8pt}
.empty-row td{text-align:center;color:#9AA4B2;padding:10px!important}
.pos{color:#0B8A50}.neg{color:#C0363B}
.dues-note{font-size:7.8pt;color:#7C8798;margin-top:-1mm;margin-bottom:2mm}
.rpt-foot{margin-top:9mm;padding-top:4mm;border-top:1px solid #EEF2F7;display:flex;justify-content:space-between;align-items:center;font-size:7.8pt;color:#8A94A3}
.foot-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:#2F8BFF;margin-right:5px;vertical-align:middle}
@media print{html,body{background:#fff}}
`;

function buildReportHtml(report, settings = {}) {
  const lang = settings.language === 'bn' ? 'bn' : 'en';
  const T = REPORT_TEXT[lang];
  const r = report;
  const s = r.summary;
  const money = (n) => fmtMoney(n, lang);

  const periodLabel = `${fmtDate(r.range.from, lang)} – ${fmtDate(r.range.to, lang)}`;
  const genAt = fmtDateTime(settings._generatedAt || localNowStr(), lang);
  const shopMeta = [settings.shop_address, settings.shop_phone ? `${T.phone || (lang === 'bn' ? 'ফোন' : 'Phone')}: ${settings.shop_phone}` : '']
    .filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ');

  const kpi = (cls, k, v, sub = '') =>
    `<div class="kpi ${cls}"><div class="k">${esc(k)}</div><div class="v num">${esc(v)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ''}</div>`;

  const sumKpis = [
    kpi('dark', T.salesTotal, money(s.sales_total), `${fmtNum(s.sales_count, lang)} ${T.invoices}`),
    kpi('sky', T.grossProfit, money(s.gross_profit), `${T.cogsNote}: ${money(s.cogs)}`),
    kpi(s.net_profit >= 0 ? 'pos' : 'neg', T.netProfit, money(s.net_profit), `${T.expenses}: ${money(s.expenses_total)}`),
    kpi('', T.expenses, money(s.expenses_total), ''),
    kpi('', T.collected, money(s.collected), ''),
    kpi('', T.creditSales, money(s.credit_sales), ''),
    kpi('', T.purchases, money(s.purchases_total), ''),
    kpi('', T.paymentsReceived, money(s.payments_received), ''),
  ].join('');

  /* buckets table */
  let bucketRows = (r.buckets || []).map((b) => `
      <tr><td class="name">${esc(b.label)}</td><td class="num">${esc(money(b.sales))}</td><td class="num">${esc(money(b.collected))}</td><td class="num">${esc(money(b.due))}</td><td class="num">${esc(money(b.cogs))}</td><td class="num">${esc(money(b.profit))}</td><td class="num">${esc(money(b.expenses))}</td></tr>`).join('');
  if (!bucketRows) bucketRows = `<tr class="empty-row"><td colspan="7">${esc(T.noData)}</td></tr>`;
  const bucketTotals = `<tr><td>${esc(T.totalRow)}</td><td class="num">${esc(money(s.sales_total))}</td><td class="num">${esc(money(s.collected))}</td><td class="num">${esc(money(s.credit_sales))}</td><td class="num">${esc(money(s.cogs))}</td><td class="num">${esc(money(s.gross_profit))}</td><td class="num">${esc(money(s.expenses_total))}</td></tr>`;

  /* simple table builder */
  const simpleRows = (list, cols, mapRow, emptyCols, foot = '') => {
    const body = (list || []).length
      ? list.map((x) => `<tr>${mapRow(x)}</tr>`).join('')
      : `<tr class="empty-row"><td colspan="${cols}">${esc(T.noData)}</td></tr>`;
    return `<table class="grid"><thead><tr>${colsHtml(emptyCols)}</tr></thead><tbody>${body}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ''}</table>`;
  };
  function colsHtml(cols) {
    return cols.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('');
  }

  const pmTable = simpleRows(
    r.payment_methods, 3,
    (p) => `<td class="name">${esc(p.method)}</td><td class="num">${esc(fmtNum(p.count, lang))}</td><td class="num">${esc(money(p.total))}</td>`,
    [{ label: T.methodCol }, { label: T.countCol, num: true }, { label: T.amountCol, num: true }]
  );

  const expTable = simpleRows(
    r.expense_breakdown, 2,
    (e) => `<td class="name">${esc(e.category)}</td><td class="num">${esc(money(e.total))}</td>`,
    [{ label: T.categoryCol }, { label: T.amountCol, num: true }],
    (r.expense_breakdown || []).length ? `<tr><td>${esc(T.totalRow)}</td><td class="num">${esc(money(s.expenses_total))}</td></tr>` : ''
  );

  const topTable = simpleRows(
    r.top_products, 5,
    (p, i) => `<td class="num" style="color:#7C8798">${esc(digits(i + 1, lang))}</td><td class="name">${esc(p.name)}<div class="sub">${esc(fmtQty(p.quantity, lang))} ×</div></td><td class="num">${esc(money(p.revenue))}</td><td class="num">${esc(money(p.cost))}</td><td class="num ${p.profit >= 0 ? 'pos' : 'neg'}">${esc(money(p.profit))}</td>`,
    [{ label: '#' }, { label: T.productCol }, { label: T.revenueCol, num: true }, { label: T.cogsCol, num: true }, { label: T.profitCol2, num: true }],
    (r.top_products || []).length ? `<tr><td></td><td>${esc(T.totalRow)}</td><td class="num">${esc(money(r.top_products.reduce((a, x) => a + x.revenue, 0)))}</td><td class="num">${esc(money(r.top_products.reduce((a, x) => a + x.cost, 0)))}</td><td class="num">${esc(money(r.top_products.reduce((a, x) => a + x.profit, 0)))}</td></tr>` : ''
  );

  const custTable = simpleRows(
    r.customer_dues, 3,
    (c) => `<td class="name">${esc(c.name)}</td><td class="sub">${esc(c.phone || '—')}</td><td class="num neg">${esc(money(c.due))}</td>`,
    [{ label: T.nameCol }, { label: T.phoneCol }, { label: T.dueLabel, num: true }]
  );
  const suppTable = simpleRows(
    r.supplier_dues, 3,
    (c) => `<td class="name">${esc(c.name)}</td><td class="sub">${esc(c.phone || '—')}</td><td class="num neg">${esc(money(c.due))}</td>`,
    [{ label: T.nameCol }, { label: T.phoneCol }, { label: T.dueLabel, num: true }]
  );

  const lowTable = simpleRows(
    r.low_stock, 4,
    (p) => `<td class="name">${esc(p.name)}</td><td class="num">${esc(fmtQty(p.stock, lang))}</td><td class="sub">${esc(p.unit)}</td><td class="num">${esc(fmtQty(p.low_stock_level, lang))}</td>`,
    [{ label: T.productCol }, { label: T.stockCol, num: true }, { label: T.unitCol }, { label: T.reorderCol, num: true }]
  );

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>HISAB — ${esc(T.title)}</title>
<style>
${fontCss()}
@page{size:A4;margin:0}
${REPORT_CSS}
</style>
</head>
<body>
<div class="sheet">
  ${brandRow(T.title)}
  <div class="rpt-title">${esc(T.title)}</div>
  <div class="shop-line">${esc(settings.shop_name || 'HISAB')}${settings.owner_name ? ` · ${esc(settings.owner_name)}` : ''}</div>
  ${shopMeta ? `<div class="shop-meta">${shopMeta}</div>` : ''}
  <div class="period-bar">
    <div><span class="k">${esc(T.period)}</span><span class="v">${esc(periodLabel)}</span><span class="sub">· ${esc(digits(r.range.days, lang))} ${esc(T.days)}</span></div>
    <div class="right"><span class="k">${esc(T.generated)}</span><span class="v">${esc(genAt)}</span></div>
  </div>

  <div class="summary-grid">${sumKpis}</div>
  <div class="note-strip">
    <span>${esc(T.discounts)}: <b>${esc(money(s.discounts))}</b></span>
    <span>${esc(T.avgSale)}: <b>${esc(money(s.avg_sale))}</b></span>
    <span>${esc(T.cogsNote)}: <b>${esc(money(s.cogs))}</b></span>
  </div>

  <div class="block">
    <div class="sec-title">${esc(T.breakdown)}</div>
    <table class="grid">
      <thead><tr><th>${esc(T.periodCol)}</th><th class="num">${esc(T.salesCol)}</th><th class="num">${esc(T.collectedCol)}</th><th class="num">${esc(T.dueCol)}</th><th class="num">${esc(T.cogsCol)}</th><th class="num">${esc(T.profitCol)}</th><th class="num">${esc(T.expensesCol)}</th></tr></thead>
      <tbody>${bucketRows}</tbody>
      <tfoot>${bucketTotals}</tfoot>
    </table>
  </div>

  <div class="two-col">
    <div class="block">
      <div class="sec-title">${esc(T.paymentMethods)}</div>
      ${pmTable}
    </div>
    <div class="block">
      <div class="sec-title">${esc(T.expensesByCategory)}</div>
      ${expTable}
    </div>
  </div>

  <div class="block">
    <div class="sec-title">${esc(T.topProducts)}</div>
    ${topTable}
  </div>

  <div class="two-col">
    <div class="block">
      <div class="sec-title">${esc(T.customerDues)}</div>
      <div class="dues-note">${esc(T.topCustomers)}</div>
      ${custTable}
    </div>
    <div class="block">
      <div class="sec-title">${esc(T.supplierDues)}</div>
      <div class="dues-note">${esc(T.topSuppliers)}</div>
      ${suppTable}
    </div>
  </div>

  <div class="block">
    <div class="sec-title">${esc(T.lowStock)}</div>
    ${lowTable}
  </div>

  <div class="rpt-foot">
    <span><span class="foot-dot"></span>${esc(T.footer)}</span>
    <span class="num">${esc(digits(fmtNum(r.counts.products, lang), lang))} ${esc(T.productCol)} · ${esc(digits(fmtNum(r.counts.customers, lang), lang))} ${esc(lang === 'bn' ? 'গ্রাহক' : 'customers')} · ${esc(digits(fmtNum(r.counts.suppliers, lang), lang))} ${esc(lang === 'bn' ? 'সরবরাহকারী' : 'suppliers')}</span>
  </div>
</div>
</body>
</html>`;
}

module.exports = { buildReceiptHtml, buildReportHtml, fontCss };
