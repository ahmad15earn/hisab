// HISAB — Parties (Customers & Suppliers) shared page renderer.
// Owned by the Parties agent. Both pages call renderPartyPage(root, ctx, config).
import { api } from '../api.js';
import { icon } from '../icons.js';
import { L, formatMoney, formatNumber, formatDate, esc, initials } from '../i18n.js';
import { toast, openModal, closeModal, confirmDialog, pageHeader, emptyState, badge, spinner } from '../ui.js';

const FILTERS = ['all', 'due', 'clear', 'archived'];
const PAY_METHODS = [
  { value: 'Cash', icon: 'banknote', label: ['Cash', 'ক্যাশ'] },
  { value: 'bKash', icon: 'wallet', label: ['bKash', 'বিকাশ'] },
  { value: 'Nagad', icon: 'wallet', label: ['Nagad', 'নগদ'] },
  { value: 'Bank', icon: 'creditCard', label: ['Bank', 'ব্যাংক'] },
];
const METHOD_LABELS = {
  Cash: ['Cash', 'ক্যাশ'],
  bKash: ['bKash', 'বিকাশ'],
  Nagad: ['Nagad', 'নগদ'],
  Bank: ['Bank', 'ব্যাংক'],
  Card: ['Card', 'কার্ড'],
  Due: ['Due', 'বাকি'],
};

const t = (pair) => L(pair[0], pair[1]);
const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const isAdvance = (v) => num(v) < -0.005;
const hasDue = (v) => num(v) > 0.005;
const isArchived = (p) => p && (p.is_active === 0 || p.is_active === false || p.is_active === '0');
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function pad2(n) {
  return String(n).padStart(2, '0');
}
function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function isValidDateStr(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00`);
  return !Number.isNaN(d.getTime());
}
function methodLabel(method) {
  if (!method) return '';
  const m = METHOD_LABELS[method];
  return m ? t(m) : String(method);
}
function normalizeId(v) {
  const s = String(v);
  return /^\d+$/.test(s) ? Number(s) : v;
}

/* ------------------------------------------------------------------ */
/* Configs                                                             */
/* ------------------------------------------------------------------ */

export function createPartyConfig(kind) {
  const isCustomer = kind !== 'suppliers';
  return isCustomer ? CUSTOMER_CONFIG : SUPPLIER_CONFIG;
}

const CUSTOMER_CONFIG = {
  kind: 'customers',
  exportType: 'customers',
  partyKey: 'customer',
  payIdField: 'customer_id',
  addIcon: 'userPlus',
  api: {
    list: 'customers.list',
    save: 'customers.save',
    archive: 'customers.archive',
    restore: 'customers.restore',
    ledger: 'customers.ledger',
    pay: 'customers.receivePayment',
  },
  pageTitle: ['Customers', 'গ্রাহক'],
  pageSubtitle: ['Track credit customers, their dues and payment history.', 'বাকিতে কেনা গ্রাহক, তাদের বকেয়া ও পেমেন্টের হিসাব।'],
  addLabel: ['Add Customer', 'নতুন গ্রাহক'],
  addModalTitle: ['Add Customer', 'নতুন গ্রাহক'],
  editModalTitle: ['Edit Customer', 'গ্রাহক সম্পাদনা'],
  addModalSub: ['Name, phone and any balance carried over from before.', 'নাম, ফোন ও আগের দিনের বকেয়া লিখুন।'],
  editModalSub: ['Update contact details. Dues change only through sales and payments.', 'যোগাযোগের তথ্য হালনাগাদ করুন। বিক্রয় ও পেমেন্টেই বকেয়া বদলায়।'],
  saveNew: ['Add Customer', 'গ্রাহক যোগ করুন'],
  saveEdit: ['Save changes', 'পরিবর্তন সংরক্ষণ'],
  addedToast: ['Customer added', 'গ্রাহক যোগ হয়েছে'],
  updatedToast: ['Customer updated', 'গ্রাহক হালনাগাদ হয়েছে'],
  archivedToast: ['Customer archived', 'গ্রাহক আর্কাইভ হয়েছে'],
  restoredToast: ['Customer restored', 'গ্রাহক ফিরিয়ে আনা হয়েছে'],
  w1: ['customer', 'গ্রাহক'],
  wn: ['customers', 'গ্রাহক'],
  W1: ['Customer', 'গ্রাহক'],
  WN: ['Customers', 'গ্রাহক'],
  partyColLabel: ['Customer', 'গ্রাহক'],
  totalColLabel: ['Total spent', 'মোট কেনা'],
  dueShort: ['Due', 'বকেয়া'],
  advanceWord: ['Advance', 'অগ্রিম'],
  payAction: ['Receive Due', 'পেমেন্ট নিন'],
  payModalTitle: ['Receive Due', 'পেমেন্ট নিন'],
  payModalSub: ['Record money received from this customer.', 'এই গ্রাহকের কাছ থেকে পাওয়া টাকা লিখুন।'],
  currentDueLabel: ['Current due', 'বর্তমান বকেয়া'],
  payAmountLabel: ['Amount received', 'গৃহীত টাকা'],
  payDateLabel: ['Payment date', 'পেমেন্টের তারিখ'],
  payNoteLabel: ['Note', 'নোট'],
  payNoteOpt: ['optional', 'ঐচ্ছিক'],
  payNotePh: ['e.g. Received at counter', 'যেমন: কাউন্টারে নগদ নেওয়া হয়েছে'],
  payPreviewLead: ['Remaining due after payment', 'পেমেন্টের পর বাকি থাকবে'],
  payPreviewCleared: ['This clears the full due', 'পুরো বকেয়া পরিশোধ হয়ে যাবে'],
  payPreviewHint: ['Enter a valid amount to see the remaining balance', 'বাকি হিসাব দেখতে সঠিক টাকা লিখুন'],
  paySuccess: (dueLeft) => (dueLeft > 0.005
    ? `Payment received. Remaining due ${formatMoney(dueLeft)}`
    : 'Payment received. Due cleared'),
  paySuccessBn: (dueLeft) => (dueLeft > 0.005
    ? `পেমেন্ট গৃহীত হয়েছে। বাকি বকেয়া ${formatMoney(dueLeft)}`
    : 'পেমেন্ট গৃহীত হয়েছে। বকেয়া পরিশোধিত'),
  // KPIs
  kpiTotalLabel: ['Total customers', 'মোট গ্রাহক'],
  kpiTotalMeta: ['Active accounts', 'সক্রিয় হিসাব'],
  kpiDueLabel: ['Outstanding due', 'মোট বকেয়া'],
  kpiDuePositiveMeta: ['Still to collect', 'আদায় করতে হবে'],
  kpiDueZeroMeta: ['Everything collected', 'সব টাকা আদায় হয়েছে'],
  kpiWithDueLabel: ['With due', 'বকেয়া আছে'],
  kpiWithDueNone: ['No customers yet', 'এখনো কোনো গ্রাহক নেই'],
  kpiNewLabel: ['New this month', 'এ মাসে নতুন'],
  kpiNewMeta: ['Added this month', 'এ মাসে যোগ হয়েছে'],
  dueKpiIcon: 'banknote',
  totalKpiIcon: 'users',
  // Filters
  filters: {
    all: ['All', 'সব'],
    due: ['With due', 'বকেয়া'],
    clear: ['Clear', 'পরিশোধিত'],
    archived: ['Archived', 'আর্কাইভ'],
  },
  filterAria: ['Filter customers', 'গ্রাহক ফিল্টার'],
  viewTitles: {
    all: ['All customers', 'সব গ্রাহক'],
    due: ['Customers with due', 'বকেয়া আছে যাদের'],
    clear: ['Clear accounts', 'পরিশোধিত হিসাব'],
    archived: ['Archived customers', 'আর্কাইভ করা গ্রাহক'],
  },
  // Empty states
  emptyAllTitle: ['No customers yet', 'এখনো কোনো গ্রাহক নেই'],
  emptyAllText: ['Add your first customer to start tracking credit sales, dues and payments.', 'বাকিতে বিক্রয়, বকেয়া ও পেমেন্টের হিসাব রাখতে প্রথম গ্রাহক যোগ করুন।'],
  emptyArchivedTitle: ['No archived customers', 'আর্কাইভ করা গ্রাহক নেই'],
  emptyArchivedText: ['Customers you archive will appear here. You can restore them anytime.', 'আর্কাইভ করা গ্রাহক এখানে দেখা যাবে; যেকোনো সময় ফিরিয়ে আনতে পারবেন।'],
  emptyDueTitle: ['No dues to collect', 'আদায়ের মতো বকেয়া নেই'],
  emptyDueText: ['Every customer is settled up — no dues right now.', 'সব গ্রাহকের হিসাব পরিশোধিত — এখন কোনো বকেয়া নেই।'],
  emptyClearTitle: ['No clear accounts yet', 'এখনো পরিশোধিত হিসাব নেই'],
  emptyClearText: ['Customers with no due will appear here.', 'যাদের কোনো বকেয়া নেই তারা এখানে দেখা যাবে।'],
  emptySearchTitle: ['No matches found', 'কিছু পাওয়া যায়নি'],
  emptySearchText: (q) => `No customers match “${q}”. Try a different name or phone, or clear the filters.`,
  emptySearchTextBn: (q) => `“${q}” এর সাথে মেলে এমন গ্রাহক পাওয়া যায়নি। অন্য নাম বা ফোন দিয়ে খুঁজুন, অথবা ফিল্টার মুছুন।`,
  emptyFilteredText: ['Nothing matches your search in this filter.', 'এই ফিল্টারে আপনার খোঁজার সাথে কিছু মেলেনি।'],
  // Errors / loading
  loadErrorTitle: ['Couldn’t load customers', 'গ্রাহক তালিকা লোড হয়নি'],
  loadErrorText: ['Something went wrong while reading customers. Try again.', 'গ্রাহক পড়তে গিয়ে সমস্যা হয়েছে। আবার চেষ্টা করুন।'],
  // Form
  nameLabel: ['Name', 'নাম'],
  namePh: ['e.g. Rahim Uddin', 'যেমন: রহিম উদ্দিন'],
  phoneLabel: ['Phone', 'ফোন'],
  phonePh: ['01XXXXXXXXX', '০১XXXXXXXXX'],
  addressLabel: ['Address', 'ঠিকানা'],
  addressPh: ['Shop or area, city (optional)', 'দোকান বা এলাকা, শহর (ঐচ্ছিক)'],
  openingLabel: ['Opening due', 'পূর্বের বকেয়া'],
  openingHint: ['Previous balance owed to you', 'আগের দিনের যে টাকা গ্রাহকের কাছে বাকি ছিল'],
  openingNote: ['Opening due is set once when the customer is created and can’t be changed here. It changes only through sales and payments.', 'পূর্বের বকেয়া শুধু গ্রাহক তৈরির সময় দেওয়া যায়; এখান থেকে বদলানো যায় না। বিক্রয় ও পেমেন্টের মাধ্যমে হিসাব আপডেট হয়।'],
  optionalWord: ['optional', 'ঐচ্ছিক'],
  errName: ['Enter a name', 'নাম লিখুন'],
  errPhone: ['Enter a valid phone number', 'সঠিক ফোন নম্বর লিখুন'],
  errOpeningInvalid: ['Enter a valid amount', 'সঠিক টাকা লিখুন'],
  errOpeningNeg: ['Amount can’t be negative', 'টাকা ঋণাত্মক হতে পারে না'],
  errAmountEmpty: ['Enter an amount', 'টাকার পরিমাণ লিখুন'],
  errAmountPos: ['Amount must be more than ৳0', 'টাকা ৳০ এর বেশি হতে হবে'],
  errAmountMax: (due) => `Amount can’t be more than ${formatMoney(due)}`,
  errAmountMaxBn: (due) => `${formatMoney(due)} এর বেশি হতে পারে না`,
  // Archive / restore dialogs
  archiveTitle: ['Archive customer?', 'গ্রাহক আর্কাইভ করবেন?'],
  archiveConfirm: ['Archive', 'আর্কাইভ করুন'],
  archiveBody: (party) => {
    const base = `Archive <b>${esc(party.name)}</b>? Their ledger and payment history stay saved, but the customer is hidden from lists and new bills. You can restore them anytime from the Archived filter.`;
    if (hasDue(party.due)) {
      return `${base}<br><br><span class="party-confirm-warn">This customer still has ${formatMoney(party.due)} due. Clear the due first — HISAB won’t archive an account with an outstanding balance.</span>`;
    }
    return base;
  },
  archiveBodyBn: (party) => {
    const base = `<b>${esc(party.name)}</b> কে আর্কাইভ করবেন? খতিয়ান ও পেমেন্টের ইতিহাস সংরক্ষিত থাকবে, তবে তালিকা ও নতুন বিলে দেখা যাবে না। আর্কাইভ ফিল্টার থেকে যেকোনো সময় ফিরিয়ে আনতে পারবেন।`;
    if (hasDue(party.due)) {
      return `${base}<br><br><span class="party-confirm-warn">এই গ্রাহকের কাছে এখনো ${formatMoney(party.due)} বকেয়া আছে। আগে টাকা আদায় করুন — বকেয়া থাকলে HISAB হিসাব আর্কাইভ করে না।</span>`;
    }
    return base;
  },
  restoreTitle: ['Restore customer?', 'গ্রাহক ফিরিয়ে আনবেন?'],
  restoreConfirm: ['Restore', 'ফিরিয়ে আনুন'],
  restoreBody: (party) => `<b>${esc(party.name)}</b> will be active again and show up in lists and new bills.`,
  restoreBodyBn: (party) => `<b>${esc(party.name)}</b> কে আবার সক্রিয় করা হবে; তালিকা ও নতুন বিলে দেখা যাবে।`,
  // Ledger
  ledgerWord: ['Ledger', 'খতিয়ান'],
  memberSince: ['Customer since', 'গ্রাহক হয়েছেন'],
  ledgerTotalDue: ['Total due', 'মোট বকেয়া'],
  ledgerClear: ['All clear', 'সব পরিশোধিত'],
  ledgerOpening: ['Opening due', 'পূর্বের বকেয়া'],
  ledgerTotalSpent: ['Total spent', 'মোট কেনা'],
  ledgerOrders: ['Orders', 'অর্ডার'],
  ledgerHistory: ['Ledger history', 'লেনদেনের ইতিহাস'],
  ledgerColDate: ['Date', 'তারিখ'],
  ledgerColType: ['Type', 'ধরন'],
  ledgerColDetails: ['Details', 'বিবরণ'],
  ledgerColDebit: ['Debit', 'ডেবিট'],
  ledgerColCredit: ['Credit', 'ক্রেডিট'],
  ledgerColBalance: ['Balance', 'ব্যালেন্স'],
  kindLabels: {
    sale: ['Sale', 'বিক্রয়'],
    payment: ['Payment', 'পেমেন্ট'],
    opening: ['Opening', 'প্রারম্ভিক'],
  },
  kindTones: { sale: 'blue', payment: 'success', opening: 'muted' },
  billWord: ['Bill', 'বিল'],
  paidWord: ['Paid', 'জমা'],
  voidWord: ['Void', 'বাতিল'],
  ledgerNote: ['Debit adds to the due (credit sales). Credit reduces it (payments received). Balance is the due after each entry. Voided bills are not included.', 'ডেবিট বকেয়া বাড়ায় (বাকিতে বিক্রয়), ক্রেডিট কমায় (গৃহীত পেমেন্ট)। ব্যালেন্স হলো প্রতিটি লেনদেনের পরের বকেয়া। বাতিল করা বিল এখানে আসে না।'],
  ledgerEmptyTitle: ['No ledger entries yet', 'এখনো কোনো লেনদেন নেই'],
  ledgerEmptyText: ['Credit sales and payments for this customer will appear here.', 'এই গ্রাহকের বাকি বিক্রয় ও পেমেন্ট এখানে দেখা যাবে।'],
  closeLabel: ['Close', 'বন্ধ করুন'],
};

const SUPPLIER_CONFIG = {
  kind: 'suppliers',
  exportType: 'suppliers',
  partyKey: 'supplier',
  payIdField: 'supplier_id',
  addIcon: 'plus',
  api: {
    list: 'suppliers.list',
    save: 'suppliers.save',
    archive: 'suppliers.archive',
    restore: 'suppliers.restore',
    ledger: 'suppliers.ledger',
    pay: 'suppliers.pay',
  },
  pageTitle: ['Suppliers', 'সরবরাহকারী'],
  pageSubtitle: ['Track suppliers, payables and payments made to them.', 'সরবরাহকারী, প্রদেয় টাকা ও পরিশোধের হিসাব।'],
  addLabel: ['Add Supplier', 'নতুন সরবরাহকারী'],
  addModalTitle: ['Add Supplier', 'নতুন সরবরাহকারী'],
  editModalTitle: ['Edit Supplier', 'সরবরাহকারী সম্পাদনা'],
  addModalSub: ['Name, phone and any payable carried over from before.', 'নাম, ফোন ও আগের দিনের প্রদেয় টাকা লিখুন।'],
  editModalSub: ['Update contact details. Payables change only through purchases and payments.', 'যোগাযোগের তথ্য হালনাগাদ করুন। ক্রয় ও পরিশোধেই প্রদেয় বদলায়।'],
  saveNew: ['Add Supplier', 'সরবরাহকারী যোগ করুন'],
  saveEdit: ['Save changes', 'পরিবর্তন সংরক্ষণ'],
  addedToast: ['Supplier added', 'সরবরাহকারী যোগ হয়েছে'],
  updatedToast: ['Supplier updated', 'সরবরাহকারী হালনাগাদ হয়েছে'],
  archivedToast: ['Supplier archived', 'সরবরাহকারী আর্কাইভ হয়েছে'],
  restoredToast: ['Supplier restored', 'সরবরাহকারী ফিরিয়ে আনা হয়েছে'],
  w1: ['supplier', 'সরবরাহকারী'],
  wn: ['suppliers', 'সরবরাহকারী'],
  W1: ['Supplier', 'সরবরাহকারী'],
  WN: ['Suppliers', 'সরবরাহকারী'],
  partyColLabel: ['Supplier', 'সরবরাহকারী'],
  totalColLabel: ['Total purchases', 'মোট ক্রয়'],
  dueShort: ['Payable', 'প্রদেয়'],
  advanceWord: ['Advance', 'অগ্রিম'],
  payAction: ['Pay Supplier', 'পরিশোধ করুন'],
  payModalTitle: ['Pay Supplier', 'পরিশোধ করুন'],
  payModalSub: ['Record money paid to this supplier.', 'এই সরবরাহকারীকে দেওয়া টাকা লিখুন।'],
  currentDueLabel: ['Current payable', 'বর্তমান প্রদেয়'],
  payAmountLabel: ['Amount paid', 'পরিশোধিত টাকা'],
  payDateLabel: ['Payment date', 'পরিশোধের তারিখ'],
  payNoteLabel: ['Note', 'নোট'],
  payNoteOpt: ['optional', 'ঐচ্ছিক'],
  payNotePh: ['e.g. Paid by bKash', 'যেমন: বিকাশে পরিশোধ'],
  payPreviewLead: ['Remaining payable after payment', 'পরিশোধের পর প্রদেয় থাকবে'],
  payPreviewCleared: ['This clears the full payable', 'পুরো প্রদেয় পরিশোধ হয়ে যাবে'],
  payPreviewHint: ['Enter a valid amount to see the remaining balance', 'বাকি হিসাব দেখতে সঠিক টাকা লিখুন'],
  paySuccess: (dueLeft) => (dueLeft > 0.005
    ? `Payment recorded. Remaining payable ${formatMoney(dueLeft)}`
    : 'Payment recorded. Payable cleared'),
  paySuccessBn: (dueLeft) => (dueLeft > 0.005
    ? `পরিশোধ সম্পন্ন হয়েছে। বাকি প্রদেয় ${formatMoney(dueLeft)}`
    : 'পরিশোধ সম্পন্ন হয়েছে। প্রদেয় পরিশোধিত'),
  kpiTotalLabel: ['Total suppliers', 'মোট সরবরাহকারী'],
  kpiTotalMeta: ['Active accounts', 'সক্রিয় হিসাব'],
  kpiDueLabel: ['Total payable', 'মোট প্রদেয়'],
  kpiDuePositiveMeta: ['Bills to settle', 'পরিশোধ করতে হবে'],
  kpiDueZeroMeta: ['All settled up', 'সব হিসাব পরিশোধিত'],
  kpiWithDueLabel: ['With payable', 'প্রদেয় আছে'],
  kpiWithDueNone: ['No suppliers yet', 'এখনো কোনো সরবরাহকারী নেই'],
  kpiNewLabel: ['New this month', 'এ মাসে নতুন'],
  kpiNewMeta: ['Added this month', 'এ মাসে যোগ হয়েছে'],
  dueKpiIcon: 'receipt',
  totalKpiIcon: 'supplier',
  filters: {
    all: ['All', 'সব'],
    due: ['With payable', 'প্রদেয়'],
    clear: ['Clear', 'পরিশোধিত'],
    archived: ['Archived', 'আর্কাইভ'],
  },
  filterAria: ['Filter suppliers', 'সরবরাহকারী ফিল্টার'],
  viewTitles: {
    all: ['All suppliers', 'সব সরবরাহকারী'],
    due: ['Suppliers with payable', 'প্রদেয় আছে যাদের'],
    clear: ['Clear accounts', 'পরিশোধিত হিসাব'],
    archived: ['Archived suppliers', 'আর্কাইভ করা সরবরাহকারী'],
  },
  emptyAllTitle: ['No suppliers yet', 'এখনো কোনো সরবরাহকারী নেই'],
  emptyAllText: ['Add your first supplier to track purchases, payables and payments.', 'ক্রয়, প্রদেয় ও পরিশোধের হিসাব রাখতে প্রথম সরবরাহকারী যোগ করুন।'],
  emptyArchivedTitle: ['No archived suppliers', 'আর্কাইভ করা সরবরাহকারী নেই'],
  emptyArchivedText: ['Suppliers you archive will appear here. You can restore them anytime.', 'আর্কাইভ করা সরবরাহকারী এখানে দেখা যাবে; যেকোনো সময় ফিরিয়ে আনতে পারবেন।'],
  emptyDueTitle: ['No payables to settle', 'পরিশোধের মতো প্রদেয় নেই'],
  emptyDueText: ['No payables right now — every supplier is settled.', 'এখন কোনো প্রদেয় নেই — সব সরবরাহকারীর হিসাব পরিশোধিত।'],
  emptyClearTitle: ['No clear suppliers yet', 'এখনো পরিশোধিত সরবরাহকারী নেই'],
  emptyClearText: ['Suppliers with no payable will appear here.', 'যাদের কোনো প্রদেয় নেই তারা এখানে দেখা যাবে।'],
  emptySearchTitle: ['No matches found', 'কিছু পাওয়া যায়নি'],
  emptySearchText: (q) => `No suppliers match “${q}”. Try a different name or phone, or clear the filters.`,
  emptySearchTextBn: (q) => `“${q}” এর সাথে মেলে এমন সরবরাহকারী পাওয়া যায়নি। অন্য নাম বা ফোন দিয়ে খুঁজুন, অথবা ফিল্টার মুছুন।`,
  emptyFilteredText: ['Nothing matches your search in this filter.', 'এই ফিল্টারে আপনার খোঁজার সাথে কিছু মেলেনি।'],
  loadErrorTitle: ['Couldn’t load suppliers', 'সরবরাহকারী তালিকা লোড হয়নি'],
  loadErrorText: ['Something went wrong while reading suppliers. Try again.', 'সরবরাহকারী পড়তে গিয়ে সমস্যা হয়েছে। আবার চেষ্টা করুন।'],
  nameLabel: ['Name', 'নাম'],
  namePh: ['e.g. Karim Traders', 'যেমন: করিম ট্রেডার্স'],
  phoneLabel: ['Phone', 'ফোন'],
  phonePh: ['01XXXXXXXXX', '০১XXXXXXXXX'],
  addressLabel: ['Address', 'ঠিকানা'],
  addressPh: ['Shop or area, city (optional)', 'দোকান বা এলাকা, শহর (ঐচ্ছিক)'],
  openingLabel: ['Opening payable', 'পূর্বের প্রদেয়'],
  openingHint: ['Previous balance you owe', 'আগের দিনের যে টাকা আপনি সরবরাহকারীকে দিতে বাকি'],
  openingNote: ['Opening payable is set once when the supplier is created and can’t be changed here. It changes only through purchases and payments.', 'পূর্বের প্রদেয় শুধু সরবরাহকারী তৈরির সময় দেওয়া যায়; এখান থেকে বদলানো যায় না। ক্রয় ও পরিশোধের মাধ্যমে হিসাব আপডেট হয়।'],
  optionalWord: ['optional', 'ঐচ্ছিক'],
  errName: ['Enter a name', 'নাম লিখুন'],
  errPhone: ['Enter a valid phone number', 'সঠিক ফোন নম্বর লিখুন'],
  errOpeningInvalid: ['Enter a valid amount', 'সঠিক টাকা লিখুন'],
  errOpeningNeg: ['Amount can’t be negative', 'টাকা ঋণাত্মক হতে পারে না'],
  errAmountEmpty: ['Enter an amount', 'টাকার পরিমাণ লিখুন'],
  errAmountPos: ['Amount must be more than ৳0', 'টাকা ৳০ এর বেশি হতে হবে'],
  errAmountMax: (due) => `Amount can’t be more than ${formatMoney(due)}`,
  errAmountMaxBn: (due) => `${formatMoney(due)} এর বেশি হতে পারে না`,
  archiveTitle: ['Archive supplier?', 'সরবরাহকারী আর্কাইভ করবেন?'],
  archiveConfirm: ['Archive', 'আর্কাইভ করুন'],
  archiveBody: (party) => {
    const base = `Archive <b>${esc(party.name)}</b>? Their ledger and payment history stay saved, but the supplier is hidden from lists and new purchases. You can restore them anytime from the Archived filter.`;
    if (hasDue(party.due)) {
      return `${base}<br><br><span class="party-confirm-warn">You still have ${formatMoney(party.due)} payable to this supplier. Settle it first — HISAB won’t archive a supplier with an outstanding payable.</span>`;
    }
    return base;
  },
  archiveBodyBn: (party) => {
    const base = `<b>${esc(party.name)}</b> কে আর্কাইভ করবেন? খতিয়ান ও পেমেন্টের ইতিহাস সংরক্ষিত থাকবে, তবে তালিকা ও নতুন ক্রয়ে দেখা যাবে না। আর্কাইভ ফিল্টার থেকে যেকোনো সময় ফিরিয়ে আনতে পারবেন।`;
    if (hasDue(party.due)) {
      return `${base}<br><br><span class="party-confirm-warn">এই সরবরাহকারীকে এখনো ${formatMoney(party.due)} প্রদেয় আছে। আগে পরিশোধ করুন — প্রদেয় থাকলে HISAB সরবরাহকারী আর্কাইভ করে না।</span>`;
    }
    return base;
  },
  restoreTitle: ['Restore supplier?', 'সরবরাহকারী ফিরিয়ে আনবেন?'],
  restoreConfirm: ['Restore', 'ফিরিয়ে আনুন'],
  restoreBody: (party) => `<b>${esc(party.name)}</b> will be active again and show up in lists and new purchases.`,
  restoreBodyBn: (party) => `<b>${esc(party.name)}</b> কে আবার সক্রিয় করা হবে; তালিকা ও নতুন ক্রয়ে দেখা যাবে।`,
  ledgerWord: ['Ledger', 'খতিয়ান'],
  memberSince: ['Supplier since', 'সরবরাহকারী হয়েছেন'],
  ledgerTotalDue: ['Total payable', 'মোট প্রদেয়'],
  ledgerClear: ['All clear', 'সব পরিশোধিত'],
  ledgerOpening: ['Opening payable', 'পূর্বের প্রদেয়'],
  ledgerTotalSpent: ['Total purchases', 'মোট ক্রয়'],
  ledgerOrders: ['Orders', 'অর্ডার'],
  ledgerHistory: ['Ledger history', 'লেনদেনের ইতিহাস'],
  ledgerColDate: ['Date', 'তারিখ'],
  ledgerColType: ['Type', 'ধরন'],
  ledgerColDetails: ['Details', 'বিবরণ'],
  ledgerColDebit: ['Debit', 'ডেবিট'],
  ledgerColCredit: ['Credit', 'ক্রেডিট'],
  ledgerColBalance: ['Balance', 'ব্যালেন্স'],
  kindLabels: {
    purchase: ['Purchase', 'ক্রয়'],
    payment: ['Payment', 'পরিশোধ'],
    opening: ['Opening', 'প্রারম্ভিক'],
  },
  kindTones: { purchase: 'dark', payment: 'success', opening: 'muted' },
  billWord: ['Bill', 'বিল'],
  paidWord: ['Paid', 'জমা'],
  voidWord: ['Void', 'বাতিল'],
  ledgerNote: ['Debit adds to the payable (credit purchases). Credit reduces it (payments made). Balance is the payable after each entry. Voided bills are not included.', 'ডেবিট প্রদেয় বাড়ায় (বাকিতে ক্রয়), ক্রেডিট কমায় (করা পরিশোধ)। ব্যালেন্স হলো প্রতিটি লেনদেনের পরের প্রদেয়। বাতিল করা বিল এখানে আসে না।'],
  ledgerEmptyTitle: ['No ledger entries yet', 'এখনো কোনো লেনদেন নেই'],
  ledgerEmptyText: ['Credit purchases and payments for this supplier will appear here.', 'এই সরবরাহকারীর বাকি ক্রয় ও পরিশোধ এখানে দেখা যাবে।'],
  closeLabel: ['Close', 'বন্ধ করুন'],
};

/* ------------------------------------------------------------------ */
/* Pure HTML builders                                                  */
/* ------------------------------------------------------------------ */

function computeSummary(items) {
  const list = Array.isArray(items) ? items : [];
  const active = list.filter((p) => !isArchived(p));
  const now = new Date();
  const ym = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
  const withDueCount = active.filter((p) => hasDue(p.due)).length;
  return {
    total_active: active.length,
    total_due: active.reduce((s, p) => s + (hasDue(p.due) ? num(p.due) : 0), 0),
    with_due: withDueCount,
    clear: active.length - withDueCount,
    new_this_month: active.filter((p) => String(p.created_at || '').slice(0, 7) === ym).length,
    total_archived: list.filter(isArchived).length,
  };
}

function normalizeSummary(raw, items) {
  const fallback = computeSummary(items);
  const s = raw && typeof raw === 'object' ? raw : {};
  const pick = (key) => (Number.isFinite(Number(s[key])) && s[key] !== null && s[key] !== '' ? Number(s[key]) : fallback[key]);
  return {
    total_active: pick('total_active'),
    total_due: pick('total_due'),
    with_due: pick('with_due'),
    clear: pick('clear'),
    new_this_month: pick('new_this_month'),
  };
}

function dueHtml(value) {
  const n = num(value);
  if (n > 0.005) return `<span class="due-strong">${formatMoney(n)}</span>`;
  if (n < -0.005) return `<span class="due-advance"><span class="due-advance-word">${esc(L('Advance', 'অগ্রিম'))}</span> ${formatMoney(Math.abs(n))}</span>`;
  return `<span class="due-zero">${formatMoney(0)}</span>`;
}

function kpiSkeletonHtml(cfg) {
  const card = (label, iconName, tone, ind) => `
    <article class="stat-card party-stat party-skel-card" style="--i:${ind}">
      <div class="party-stat-head">
        <span class="stat-label">${label}</span>
        <span class="party-stat-icon tone-${tone}">${icon(iconName, 18)}</span>
      </div>
      <div class="stat-value party-stat-value"><span class="party-skel skel-value"></span></div>
      <div class="stat-meta party-stat-meta"><span class="party-skel skel-meta"></span></div>
    </article>`;
  return card(esc(t(cfg.kpiTotalLabel)), cfg.totalKpiIcon, 'sky', 0)
    + card(esc(t(cfg.kpiDueLabel)), cfg.dueKpiIcon, 'amber', 1)
    + card(esc(t(cfg.kpiWithDueLabel)), 'clock', 'amber', 2)
    + card(esc(t(cfg.kpiNewLabel)), 'userPlus', 'green', 3);
}

function kpiHtml(cfg, s) {
  const total = num(s.total_active);
  const withDue = num(s.with_due);
  const dueAmount = num(s.total_due);
  const dueActive = hasDue(dueAmount);
  const pctExact = total > 0 ? (withDue / total) * 100 : 0;
  const pct = clamp(Math.round(pctExact), 0, 100);
  const newMonth = num(s.new_this_month);

  const totalCard = `
    <article class="stat-card party-stat party-kpi-enter" style="--i:0">
      <div class="party-stat-head">
        <span class="stat-label">${esc(t(cfg.kpiTotalLabel))}</span>
        <span class="party-stat-icon tone-sky">${icon(cfg.totalKpiIcon, 18)}</span>
      </div>
      <div class="stat-value party-stat-value">${formatNumber(total, 0)}</div>
      <div class="stat-meta party-stat-meta"><span class="party-meta-dot is-sky" aria-hidden="true"></span>${esc(t(cfg.kpiTotalMeta))}${total > 0 ? ` · ${formatNumber(num(s.clear), 0)} ${esc(L('clear', 'পরিশোধিত'))}` : ''}</div>
    </article>`;

  const dueCard = dueActive
    ? `
    <article class="stat-card party-stat party-stat-due has-due party-kpi-enter" style="--i:1">
      <div class="party-due-glow" aria-hidden="true"></div>
      <div class="party-stat-head">
        <span class="stat-label">${esc(t(cfg.kpiDueLabel))}</span>
        <span class="party-stat-icon tone-dark-amber">${icon(cfg.dueKpiIcon, 18)}</span>
      </div>
      <div class="stat-value party-stat-value">${formatMoney(dueAmount)}</div>
      <div class="stat-meta party-stat-meta"><span class="party-pulse" aria-hidden="true"></span>${esc(t(cfg.kpiDuePositiveMeta))}</div>
    </article>`
    : `
    <article class="stat-card party-stat party-stat-due is-settled party-kpi-enter" style="--i:1">
      <div class="party-stat-head">
        <span class="stat-label">${esc(t(cfg.kpiDueLabel))}</span>
        <span class="party-stat-icon tone-green">${icon('checkCircle', 18)}</span>
      </div>
      <div class="stat-value party-stat-value">${formatMoney(0)}</div>
      <div class="stat-meta party-stat-meta is-good"><span class="party-meta-dot is-green" aria-hidden="true"></span>${esc(t(cfg.kpiDueZeroMeta))}</div>
    </article>`;

  const withDueCard = `
    <article class="stat-card party-stat party-stat-withdue${withDue > 0 ? ' has-warn' : ''} party-kpi-enter" style="--i:2">
      <div class="party-stat-head">
        <span class="stat-label">${esc(t(cfg.kpiWithDueLabel))}</span>
        <span class="party-stat-icon ${withDue > 0 ? 'tone-amber' : 'tone-green'}">${icon(withDue > 0 ? 'clock' : 'check', 18)}</span>
      </div>
      <div class="stat-value party-stat-value">${formatNumber(withDue, 0)}</div>
      ${withDue > 0 && total > 0
    ? `<div class="stat-meta party-stat-meta is-warn"><span class="party-mini-track" aria-hidden="true"><i style="width:${pct}%"></i></span><span>${esc(L('of active accounts', 'সক্রিয় হিসাবের'))} · ${formatNumber(pct, 0)}%</span></div>`
    : `<div class="stat-meta party-stat-meta ${withDue > 0 ? 'is-warn' : 'is-good'}"><span class="party-meta-dot ${withDue > 0 ? 'is-amber' : 'is-green'}" aria-hidden="true"></span>${esc(t(cfg.kpiWithDueNone))}</div>`}
    </article>`;

  const newCard = `
    <article class="stat-card party-stat party-stat-new party-kpi-enter" style="--i:3">
      <div class="party-stat-head">
        <span class="stat-label">${esc(t(cfg.kpiNewLabel))}</span>
        <span class="party-stat-icon tone-green">${icon('userPlus', 18)}</span>
      </div>
      <div class="stat-value party-stat-value">${formatNumber(newMonth, 0)}</div>
      <div class="stat-meta party-stat-meta"><span class="party-meta-dot is-green" aria-hidden="true"></span>${esc(t(cfg.kpiNewMeta))}</div>
    </article>`;

  return totalCard + dueCard + withDueCard + newCard;
}

function segBtnHtml(cfg, filter, active) {
  let lead = '';
  if (filter === 'due') lead = '<i class="party-seg-dot is-warn" aria-hidden="true"></i>';
  else if (filter === 'clear') lead = '<i class="party-seg-dot is-ok" aria-hidden="true"></i>';
  else if (filter === 'archived') lead = icon('archive', 14);
  return `<button type="button" class="seg-btn${active ? ' active' : ''}" data-filter="${filter}" aria-pressed="${active ? 'true' : 'false'}">${lead}<span>${esc(t(cfg.filters[filter]))}</span></button>`;
}

function kpiStripHtml(cfg, filter) {
  return FILTERS.map((f) => segBtnHtml(cfg, f, f === filter)).join('');
}

function rowHtml(cfg, p) {
  const id = esc(String(p.id));
  const name = esc(p.name || '');
  const archived = isArchived(p);
  const due = num(p.due);
  const canPay = !archived && due > 0.005;
  const viewLedger = esc(L('View ledger', 'খতিয়ান দেখুন'));
  const editLbl = esc(L('Edit', 'সম্পাদনা'));
  const archiveLbl = esc(L('Archive', 'আর্কাইভ'));
  const restoreLbl = esc(L('Restore', 'ফিরিয়ে আনুন'));
  const payLbl = esc(t(cfg.payAction));
  const phone = p.phone ? esc(p.phone) : '<span class="party-dash">—</span>';
  const address = p.address ? esc(p.address) : '<span class="party-dash">—</span>';

  const actions = [
    canPay ? `<button type="button" class="btn btn-soft btn-sm party-pay-btn" data-action="pay" data-id="${id}" title="${payLbl}">${icon('banknote', 15)}<span>${payLbl}</span></button>` : '',
    `<button type="button" class="icon-btn party-icon-btn" data-action="ledger" data-id="${id}" title="${viewLedger}" aria-label="${viewLedger} — ${name}">${icon('eye', 18)}</button>`,
    archived
      ? `<button type="button" class="btn btn-soft btn-sm party-restore-btn" data-action="restore" data-id="${id}" title="${restoreLbl}">${icon('restore', 15)}<span>${restoreLbl}</span></button>`
      : `<button type="button" class="icon-btn party-icon-btn" data-action="edit" data-id="${id}" title="${editLbl}" aria-label="${editLbl} — ${name}">${icon('edit', 17)}</button>
         <button type="button" class="icon-btn party-icon-btn is-danger" data-action="archive" data-id="${id}" title="${archiveLbl}" aria-label="${archiveLbl} — ${name}">${icon('archive', 17)}</button>`,
  ].join('');

  return `<tr class="party-row${archived ? ' is-archived' : ''}" data-id="${id}">
    <td class="col-party">
      <div class="cell-item party-cell">
        <span class="party-avatar" aria-hidden="true">${esc(initials(p.name || '?'))}</span>
        <div class="party-id">
          <div class="party-name">${name}${archived ? ` ${badge(L('Archived', 'আর্কাইভ'), 'muted')}` : ''}</div>
          <div class="party-phone">${phone}</div>
        </div>
      </div>
    </td>
    <td class="col-address"><div class="party-address${p.address ? '' : ' is-empty'}" title="${p.address ? esc(p.address) : ''}">${address}</div></td>
    <td class="col-orders num mono-num">${formatNumber(num(p.orders_count), 0)}</td>
    <td class="col-total num mono-num party-total">${formatMoney(Math.max(0, num(p.total_spent)))}</td>
    <td class="col-due num">${dueHtml(due)}</td>
    <td class="col-actions"><div class="row-actions party-actions">${actions}</div></td>
  </tr>`;
}

function tableHtml(cfg, items) {
  return `<div class="table-wrap party-table-wrap">
    <table class="table party-table">
      <thead>
        <tr>
          <th class="col-party">${esc(t(cfg.partyColLabel))}</th>
          <th class="col-address">${esc(L('Address', 'ঠিকানা'))}</th>
          <th class="col-orders num">${esc(L('Orders', 'অর্ডার'))}</th>
          <th class="col-total num">${esc(t(cfg.totalColLabel))}</th>
          <th class="col-due num">${esc(t(cfg.dueShort))}</th>
          <th class="col-actions">${esc(L('Actions', 'অ্যাকশন'))}</th>
        </tr>
      </thead>
      <tbody>${items.map((p) => rowHtml(cfg, p)).join('')}</tbody>
    </table>
  </div>`;
}

function emptyHtml(cfg, search, filter) {
  const q = search.trim();
  let iconName = cfg.kind === 'customers' ? 'users' : 'supplier';
  let title = '';
  let text = '';
  let action = '';

  if (q) {
    iconName = 'search';
    title = t(cfg.emptySearchTitle);
    // emptyState() escapes title/text itself, so pass the raw query here.
    text = L(cfg.emptySearchText(q), cfg.emptySearchTextBn(q));
  } else if (filter === 'all') {
    title = t(cfg.emptyAllTitle);
    text = t(cfg.emptyAllText);
    action = `<button type="button" class="btn btn-primary" data-action="add">${icon(cfg.addIcon, 18)}<span>${esc(t(cfg.addLabel))}</span></button>`;
  } else if (filter === 'archived') {
    iconName = 'archive';
    title = t(cfg.emptyArchivedTitle);
    text = t(cfg.emptyArchivedText);
  } else if (filter === 'due') {
    iconName = 'checkCircle';
    title = t(cfg.emptyDueTitle);
    text = t(cfg.emptyDueText);
  } else {
    iconName = 'clock';
    title = t(cfg.emptyClearTitle);
    text = t(cfg.emptyClearText);
  }

  if (!action) {
    action = `<button type="button" class="btn btn-outline" data-action="clear-filters">${icon('refresh', 16)}<span>${esc(L('Clear filters', 'ফিল্টার মুছুন'))}</span></button>`;
  }
  return `<div class="party-empty">${emptyState({ icon: iconName, title, text, action })}</div>`;
}

function errorHtml(cfg, err) {
  const msg = err && err.message ? String(err.message) : '';
  return `<div class="party-error" role="alert">
    <div class="party-error-icon">${icon('alert', 26)}</div>
    <h3 class="party-error-title">${esc(t(cfg.loadErrorTitle))}</h3>
    <p class="party-error-text">${esc(t(cfg.loadErrorText))}</p>
    ${msg ? `<p class="party-error-detail">${esc(msg)}</p>` : ''}
    <button type="button" class="btn btn-outline" data-action="retry">${icon('refresh', 16)}<span>${esc(L('Try again', 'আবার চেষ্টা করুন'))}</span></button>
  </div>`;
}

function shellHtml(cfg, state) {
  const searchLabel = esc(L('Search by name or phone', 'নাম বা ফোন দিয়ে খুঁজুন'));
  return `<div class="page parties-page" data-party-kind="${cfg.kind}">
    ${pageHeader({
    title: t(cfg.pageTitle),
    subtitle: t(cfg.pageSubtitle),
    actions: `<button type="button" class="btn btn-outline party-export-btn" data-action="export">${icon('download', 18)}<span>${esc(L('Export CSV', 'CSV এক্সপোর্ট'))}</span></button>
      <button type="button" class="btn btn-primary party-add-btn" data-action="add">${icon(cfg.addIcon, 18)}<span>${esc(t(cfg.addLabel))}</span></button>`,
  })}
    <section class="party-kpis" data-slot="kpis" aria-label="${esc(L('Summary', 'সারসংক্ষেপ'))}">${kpiSkeletonHtml(cfg)}</section>
    <section class="card card-flush party-card">
      <div class="party-toolbar">
        <div class="search-box party-search">
          ${icon('search', 18)}
          <input type="search" class="party-search-input" data-slot="search" placeholder="${searchLabel}" aria-label="${searchLabel}" autocomplete="off" spellcheck="false" value="${esc(state.search)}">
          <button type="button" class="party-search-clear" data-action="clear-search" aria-label="${esc(L('Clear search', 'খোঁজা মুছুন'))}" title="${esc(L('Clear search', 'খোঁজা মুছুন'))}"${state.search ? '' : ' hidden'}>${icon('close', 15)}</button>
        </div>
        <div class="segmented party-seg" role="group" aria-label="${esc(t(cfg.filterAria))}">${kpiStripHtml(cfg, state.filter)}</div>
        <div class="party-toolbar-meta" data-slot="count" aria-live="polite"></div>
      </div>
      <div class="party-list" data-slot="list">
        <div class="party-loading">${spinner(L('Loading…', 'লোড হচ্ছে…'))}</div>
      </div>
    </section>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Ledger modal body                                                   */
/* ------------------------------------------------------------------ */

function ledgerBodyHtml(cfg, party, entries) {
  const customer = cfg.kind === 'customers';
  const due = num(party.due);
  const advance = isAdvance(due);
  const owed = hasDue(due);
  const opening = num(party.opening_due);
  const totalSpent = num(party.total_spent);
  const orders = num(party.orders_count);

  // Backend promises due_amount on every entry; compute a safe fallback if missing.
  const balances = entries.map((e) => {
    const v = e ? e.due_amount : null;
    return v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null;
  });
  for (let i = 0; i < entries.length; i++) {
    if (balances[i] !== null) continue;
    if (i === 0) {
      balances[i] = due;
    } else {
      const newer = entries[i - 1] || {};
      const net = num(newer.debit) - num(newer.credit);
      balances[i] = round2(num(balances[i - 1], due) - net);
    }
  }

  const balanceLabel = advance ? t(cfg.advanceWord) : t(cfg.ledgerTotalDue);
  const balanceValue = advance ? formatMoney(Math.abs(due)) : formatMoney(Math.max(0, due));
  let balanceMeta;
  if (advance) {
    balanceMeta = customer
      ? L('Advance held for this customer', 'গ্রাহকের অগ্রিম জমা আছে')
      : L('Advance paid to this supplier', 'সরবরাহকারীকে অগ্রিম দেওয়া হয়েছে');
  } else if (owed) {
    balanceMeta = customer
      ? L('Outstanding — to collect', 'আদায় বাকি')
      : L('Outstanding — to pay', 'পরিশোধ বাকি');
  } else {
    balanceMeta = L('No balance outstanding', 'কোনো বকেয়া নেই');
  }
  const balanceTone = advance ? 'is-advance' : owed ? 'is-due' : 'is-clear';

  const summary = `<div class="ledger-summary">
    <div class="ledger-stat ledger-stat-balance ${balanceTone}">
      <div class="ledger-stat-label">${esc(balanceLabel)}</div>
      <div class="ledger-stat-value">${balanceValue}</div>
      <div class="ledger-stat-meta">${owed || advance ? '' : `${icon('checkCircle', 13)} `}${esc(balanceMeta)}</div>
    </div>
    <div class="ledger-stat">
      <div class="ledger-stat-label">${esc(t(cfg.ledgerTotalSpent))}</div>
      <div class="ledger-stat-value">${formatMoney(totalSpent)}</div>
      <div class="ledger-stat-meta">${esc(L('Lifetime', 'সর্বমোট'))}</div>
    </div>
    <div class="ledger-stat">
      <div class="ledger-stat-label">${esc(t(cfg.ledgerOrders))}</div>
      <div class="ledger-stat-value">${formatNumber(orders, 0)}</div>
      <div class="ledger-stat-meta">${esc(customer ? L('Completed bills', 'সম্পন্ন বিল') : L('Completed purchases', 'সম্পন্ন ক্রয়'))}</div>
    </div>
    <div class="ledger-stat">
      <div class="ledger-stat-label">${esc(t(cfg.ledgerOpening))}</div>
      <div class="ledger-stat-value">${formatMoney(opening)}</div>
      <div class="ledger-stat-meta">${esc(L('Balance carried over', 'আগের দিনের হিসাব'))}</div>
    </div>
  </div>`;

  let historyBody;
  if (!entries.length) {
    historyBody = `<div class="ledger-empty">
      <div class="ledger-empty-icon">${icon('fileText', 24)}</div>
      <div class="ledger-empty-title">${esc(t(cfg.ledgerEmptyTitle))}</div>
      <div class="ledger-empty-text">${esc(t(cfg.ledgerEmptyText))}</div>
    </div>`;
  } else {
    const rows = entries.map((e, i) => ledgerRowHtml(cfg, e || {}, balances[i])).join('');
    historyBody = `<div class="table-wrap ledger-table-wrap">
      <table class="table ledger-table">
        <thead>
          <tr>
            <th class="lg-date">${esc(t(cfg.ledgerColDate))}</th>
            <th class="lg-type">${esc(t(cfg.ledgerColType))}</th>
            <th class="lg-details">${esc(t(cfg.ledgerColDetails))}</th>
            <th class="lg-money num">${esc(t(cfg.ledgerColDebit))}</th>
            <th class="lg-money num">${esc(t(cfg.ledgerColCredit))}</th>
            <th class="lg-balance num">${esc(t(cfg.ledgerColBalance))}</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  return `${summary}
    <div class="ledger-history">
      <div class="ledger-history-head">
        <h4 class="ledger-history-title">${esc(t(cfg.ledgerHistory))}</h4>
        <span class="party-count-pill">${formatNumber(entries.length, 0)}</span>
        ${entries.length > 1 ? `<span class="ledger-history-hint">${esc(L('Newest first', 'নতুন আগে'))}</span>` : ''}
      </div>
      ${historyBody}
    </div>
    <div class="party-note ledger-note">${icon('info', 16)}<span>${esc(t(cfg.ledgerNote))}</span></div>`;
}

function ledgerRowHtml(cfg, e, balance) {
  const kind = String(e.kind || '').toLowerCase();
  const labels = cfg.kindLabels[kind];
  const tone = cfg.kindTones[kind] || 'muted';
  const typeLabel = labels ? t(labels) : (kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : L('Entry', 'এন্ট্রি'));
  let desc = e.description ? String(e.description) : (e.ref ? String(e.ref) : typeLabel);
  // Backend ledger descriptions are English; localize the known ones for Bangla.
  if (L('en', 'bn') === 'bn') {
    if (kind === 'opening') desc = t(cfg.ledgerOpening);
    else if (kind === 'payment') desc = cfg.kind === 'customers' ? 'পেমেন্ট গৃহীত হয়েছে' : 'পরিশোধ করা হয়েছে';
    else {
      const m = desc.match(/^(?:Sale|Purchase)\s*—\s*(\d+)\s+items?$/i);
      if (m) desc = `${typeLabel} — ${formatNumber(Number(m[1]), 0)} টি পণ্য`;
    }
  }
  const isVoid = String(e.status || '').toLowerCase() === 'void';
  const subParts = [];
  if (e.ref && !desc.includes(String(e.ref))) subParts.push(String(e.ref));
  if (kind !== 'opening' && e.method) subParts.push(methodLabel(e.method));
  if ((kind === 'sale' || kind === 'purchase') && e.total !== null && e.total !== undefined && Number.isFinite(Number(e.total))) {
    subParts.push(`${t(cfg.billWord)} ${formatMoney(num(e.total))}`);
    if (e.paid !== null && e.paid !== undefined && Number.isFinite(Number(e.paid))) {
      subParts.push(`${t(cfg.paidWord)} ${formatMoney(num(e.paid))}`);
    }
  }
  if (e.note) subParts.push(String(e.note));

  let debit = num(e.debit);
  const credit = num(e.credit);
  if (debit <= 0 && credit <= 0 && kind === 'opening' && num(e.amount) > 0) debit = num(e.amount);

  return `<tr class="ledger-row ledger-row-${esc(kind || 'other')}">
    <td class="lg-date"><span class="ledger-date-text">${esc(formatDate(e.date))}</span></td>
    <td class="lg-type"><div class="ledger-type-cell">${badge(typeLabel, tone)}${isVoid ? badge(t(cfg.voidWord), 'danger') : ''}</div></td>
    <td class="lg-details">
      <div class="ledger-desc">${esc(desc)}</div>
      ${subParts.length ? `<div class="ledger-sub">${esc(subParts.join(' · '))}</div>` : ''}
    </td>
    <td class="lg-money num ledger-debit">${debit > 0.005 ? formatMoney(debit) : '<span class="party-dash">—</span>'}</td>
    <td class="lg-money num ledger-credit">${credit > 0.005 ? `<span class="ledger-credit-val">${formatMoney(credit)}</span>` : '<span class="party-dash">—</span>'}</td>
    <td class="lg-balance num ledger-balance">${dueHtml(balance)}</td>
  </tr>`;
}

/* ------------------------------------------------------------------ */
/* Helpers for inputs                                                  */
/* ------------------------------------------------------------------ */

function normalizeDigits(s) {
  return String(s == null ? '' : s).replace(/[\u09E6-\u09EF]/g, (ch) => String(ch.charCodeAt(0) - 0x09e6));
}

/* ------------------------------------------------------------------ */
/* Page renderer                                                       */
/* ------------------------------------------------------------------ */

export async function renderPartyPage(root, ctx, cfg) {
  const params = ctx.params || (ctx.params = {});
  const state = {
    search: typeof params.search === 'string' ? params.search : '',
    filter: FILTERS.includes(params.filter) ? params.filter : 'all',
    items: [],
    summary: null,
    loaded: false,
    loading: false,
    error: null,
    seq: 0,
  };
  // Consume openLedger immediately so later rerenders never reopen it.
  const openLedgerId = params.openLedger !== null && params.openLedger !== undefined && params.openLedger !== '' ? params.openLedger : null;
  if (openLedgerId !== null) params.openLedger = null;

  root.innerHTML = shellHtml(cfg, state);
  const page = root.querySelector('.parties-page');
  if (!page) return;

  const kpiSlot = page.querySelector('[data-slot="kpis"]');
  const listSlot = page.querySelector('[data-slot="list"]');
  const countSlot = page.querySelector('[data-slot="count"]');
  const searchInput = page.querySelector('[data-slot="search"]');
  const clearSearchBtn = page.querySelector('.party-search-clear');

  let searchTimer = null;
  let actionBusy = false;
  const isConnected = () => page.isConnected && page === root.querySelector('.parties-page');

  /* ---------------- params + painting ---------------- */

  function syncParams() {
    const q = state.search.trim();
    if (q) params.search = q;
    else delete params.search;
    if (state.filter !== 'all') params.filter = state.filter;
    else delete params.filter;
  }

  function paintKpis() {
    if (!kpiSlot) return;
    kpiSlot.innerHTML = state.summary ? kpiHtml(cfg, state.summary) : kpiSkeletonHtml(cfg);
  }

  function paintCount() {
    if (!countSlot) return;
    if (!state.loaded) {
      countSlot.textContent = '';
      return;
    }
    const n = state.items.length;
    const word = L(n === 1 ? cfg.w1[0] : cfg.wn[0], cfg.wn[1]);
    countSlot.innerHTML = `<span class="party-count-dot" aria-hidden="true"></span><span>${esc(`${formatNumber(n, 0)} ${word}`)}</span>`;
  }

  function paintSeg() {
    page.querySelectorAll('.party-seg [data-filter]').forEach((b) => {
      const on = b.dataset.filter === state.filter;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function paintList() {
    listSlot.classList.remove('is-refreshing');
    if (state.error) {
      listSlot.innerHTML = errorHtml(cfg, state.error);
      if (countSlot) countSlot.textContent = '';
      return;
    }
    paintCount();
    if (!state.loaded) return;
    if (!state.items.length) {
      listSlot.innerHTML = emptyHtml(cfg, state.search, state.filter);
      return;
    }
    listSlot.innerHTML = tableHtml(cfg, state.items);
  }

  function updateClearSearch() {
    if (clearSearchBtn) clearSearchBtn.hidden = !state.search;
  }

  /* ---------------- data loading ---------------- */

  async function loadList() {
    const seq = ++state.seq;
    const payload = { filter: state.filter };
    const q = state.search.trim();
    if (q) payload.search = q;
    state.loading = true;

    if (state.loaded) {
      listSlot.classList.add('is-refreshing');
      if (countSlot) {
        countSlot.innerHTML = `<span class="party-spin" aria-hidden="true"></span><span>${esc(L('Updating…', 'হালনাগাদ হচ্ছে…'))}</span>`;
      }
    }

    try {
      const data = await api(cfg.api.list, payload);
      if (seq !== state.seq || !isConnected()) return;
      state.items = data && Array.isArray(data.items) ? data.items : [];
      state.summary = normalizeSummary(data && data.summary, state.items);
      state.loaded = true;
      state.error = null;
      state.loading = false;
      paintKpis();
      paintList();
    } catch (err) {
      if (seq !== state.seq || !isConnected()) return;
      state.loading = false;
      state.error = err instanceof Error ? err : new Error(String((err && err.message) || err || 'Something went wrong'));
      if (!state.summary) {
        state.summary = normalizeSummary(null, state.items);
        paintKpis();
      }
      paintList();
      toast(state.error.message || 'Something went wrong', 'error');
    }
  }

  async function refreshPage() {
    if (typeof ctx.rerender === 'function') await ctx.rerender();
    else await loadList();
  }

  function findParty(id) {
    return state.items.find((p) => String(p.id) === String(id)) || null;
  }

  function partySummary(p) {
    return { id: p.id, name: String(p.name || ''), phone: String(p.phone || ''), due: num(p.due) };
  }

  /* ---------------- filters + search ---------------- */

  function setFilter(next) {
    if (!FILTERS.includes(next) || next === state.filter) return;
    state.filter = next;
    syncParams();
    paintSeg();
    loadList();
  }

  function clearFilters() {
    clearTimeout(searchTimer);
    const hadFilter = state.filter !== 'all';
    state.search = '';
    state.filter = 'all';
    if (searchInput) searchInput.value = '';
    updateClearSearch();
    syncParams();
    if (hadFilter) paintSeg();
    loadList();
    if (searchInput) {
      try {
        searchInput.focus({ preventScroll: true });
      } catch { /* older engines */ }
    }
  }

  function clearSearchOnly() {
    clearTimeout(searchTimer);
    state.search = '';
    if (searchInput) {
      searchInput.value = '';
      try {
        searchInput.focus({ preventScroll: true });
      } catch { /* noop */ }
    }
    updateClearSearch();
    syncParams();
    loadList();
  }

  /* ---------------- export ---------------- */

  async function handleExport(btn) {
    if (!btn || btn.disabled) return;
    const prev = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('is-busy');
    try {
      const filters = { filter: state.filter };
      const q = state.search.trim();
      if (q) filters.search = q;
      const res = await api('exports.csv', { type: cfg.exportType, filters });
      if (res && res.canceled) return;
      if (res && res.path) toast(L(`CSV saved to ${res.path}`, `CSV সংরক্ষিত হয়েছে: ${res.path}`), 'success');
      else toast(L('CSV exported', 'CSV এক্সপোর্ট হয়েছে'), 'success');
    } catch (err) {
      toast((err && err.message) || 'Something went wrong', 'error');
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.classList.remove('is-busy');
        btn.innerHTML = prev;
      }
    }
  }

  /* ---------------- archive / restore ---------------- */

  async function handleArchive(party) {
    if (actionBusy) return;
    const ok = await confirmDialog({
      title: t(cfg.archiveTitle),
      message: L(cfg.archiveBody(party), cfg.archiveBodyBn(party)),
      confirmText: t(cfg.archiveConfirm),
      tone: 'danger',
    });
    if (!ok || !isConnected()) return;
    actionBusy = true;
    try {
      await api(cfg.api.archive, { id: party.id });
      toast(t(cfg.archivedToast), 'success');
      await refreshPage();
    } catch (err) {
      toast((err && err.message) || 'Something went wrong', 'error');
    } finally {
      actionBusy = false;
    }
  }

  async function handleRestore(party) {
    if (actionBusy) return;
    const ok = await confirmDialog({
      title: t(cfg.restoreTitle),
      message: L(cfg.restoreBody(party), cfg.restoreBodyBn(party)),
      confirmText: t(cfg.restoreConfirm),
      tone: 'primary',
    });
    if (!ok || !isConnected()) return;
    actionBusy = true;
    try {
      await api(cfg.api.restore, { id: party.id });
      toast(t(cfg.restoredToast), 'success');
      await refreshPage();
    } catch (err) {
      toast((err && err.message) || 'Something went wrong', 'error');
    } finally {
      actionBusy = false;
    }
  }

  /* ---------------- add / edit modal ---------------- */

  function openPartyForm(party) {
    const isEdit = !!(party && party.id !== null && party.id !== undefined);
    const origName = isEdit ? String(party.name || '') : '';
    const origPhone = isEdit ? String(party.phone || '') : '';
    const origAddress = isEdit ? String(party.address || '') : '';
    const opt = t(cfg.optionalWord);

    const openingBlock = isEdit
      ? `<div class="field span-2">
          <div class="party-readonly">
            <div class="party-readonly-text">
              <div class="party-readonly-label">${esc(t(cfg.openingLabel))}</div>
              <div class="party-readonly-hint">${esc(L('Fixed at creation — not editable here', 'তৈরির সময় নির্ধারিত — এখানে বদলানো যায় না'))}</div>
            </div>
            <div class="party-readonly-value">${formatMoney(num(party.opening_due))}</div>
          </div>
        </div>
        <div class="field span-2"><div class="party-note party-note-soft">${icon('info', 16)}<span>${esc(t(cfg.openingNote))}</span></div></div>`
      : `<div class="field">
          <label class="label" for="pf-opening">${esc(t(cfg.openingLabel))} <span class="party-opt">(${esc(opt)})</span></label>
          <div class="party-money-input">
            <span class="party-money-prefix" aria-hidden="true">৳</span>
            <input class="input" id="pf-opening" name="opening_due" type="text" inputmode="decimal" autocomplete="off" value="0" aria-describedby="pf-opening-hint pf-opening-err">
          </div>
          <div class="hint" id="pf-opening-hint">${esc(t(cfg.openingHint))}</div>
          <div class="form-error" id="pf-opening-err" data-error-for="opening_due"></div>
        </div>`;

    const body = `<form id="party-form" class="party-form" novalidate autocomplete="off">
      <div class="form-grid">
        <div class="field span-2">
          <label class="label" for="pf-name">${esc(t(cfg.nameLabel))} <span class="party-req" aria-hidden="true">*</span></label>
          <input class="input" id="pf-name" name="name" type="text" maxlength="120" autocomplete="off" placeholder="${esc(t(cfg.namePh))}" value="${esc(origName)}" required>
          <div class="form-error" data-error-for="name"></div>
        </div>
        <div class="field">
          <label class="label" for="pf-phone">${esc(t(cfg.phoneLabel))} <span class="party-opt">(${esc(opt)})</span></label>
          <input class="input" id="pf-phone" name="phone" type="tel" inputmode="tel" maxlength="40" autocomplete="off" placeholder="${esc(t(cfg.phonePh))}" value="${esc(origPhone)}">
          <div class="form-error" data-error-for="phone"></div>
        </div>
        ${openingBlock}
        <div class="field span-2">
          <label class="label" for="pf-address">${esc(t(cfg.addressLabel))} <span class="party-opt">(${esc(opt)})</span></label>
          <textarea class="textarea" id="pf-address" name="address" rows="2" maxlength="300" placeholder="${esc(t(cfg.addressPh))}">${esc(origAddress)}</textarea>
          <div class="form-error" data-error-for="address"></div>
        </div>
      </div>
    </form>`;

    const footer = `<button type="button" class="btn btn-outline" data-modal-close>${esc(L('Cancel', 'বাতিল'))}</button>
      <button type="submit" form="party-form" class="btn btn-primary" data-slot="submit">${icon(isEdit ? 'save' : cfg.addIcon, 18)}<span>${esc(isEdit ? t(cfg.saveEdit) : t(cfg.saveNew))}</span></button>`;

    const modal = openModal({
      title: isEdit ? t(cfg.editModalTitle) : t(cfg.addModalTitle),
      subtitle: isEdit ? t(cfg.editModalSub) : t(cfg.addModalSub),
      body,
      footer,
      size: 'md',
      className: 'party-modal party-form-modal',
    });

    const form = modal.el.querySelector('#party-form');
    const submitBtn = modal.el.querySelector('[data-slot="submit"]');
    const nameInput = modal.el.querySelector('#pf-name');
    const phoneInput = modal.el.querySelector('#pf-phone');
    const addressInput = modal.el.querySelector('#pf-address');
    const openingInput = modal.el.querySelector('#pf-opening');

    const setError = (field, msg) => {
      const errEl = modal.el.querySelector(`[data-error-for="${field}"]`);
      if (errEl) {
        errEl.textContent = msg || '';
        errEl.classList.toggle('show', !!msg);
      }
      const input = modal.el.querySelector(`[name="${field}"]`);
      if (input) {
        input.classList.toggle('has-error', !!msg);
        input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      }
    };
    const clearErrors = () => ['name', 'phone', 'opening_due', 'address'].forEach((f) => setError(f, ''));
    [nameInput, phoneInput, openingInput].forEach((inp) => {
      if (!inp) return;
      inp.addEventListener('input', () => setError(inp.name, ''));
    });

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitBtn && submitBtn.disabled) return;
        clearErrors();

        const name = (nameInput ? nameInput.value : '').trim();
        const phone = (phoneInput ? phoneInput.value : '').trim();
        const address = (addressInput ? addressInput.value : '').trim();
        let firstBad = null;

        if (!name) {
          setError('name', t(cfg.errName));
          firstBad = firstBad || nameInput;
        }
        if (phone && !/^[0-9\u09E6-\u09EF+\-\s()]{6,20}$/.test(phone)) {
          setError('phone', t(cfg.errPhone));
          firstBad = firstBad || phoneInput;
        }

        let openingDue = 0;
        if (!isEdit && openingInput) {
          const raw0 = openingInput.value.trim();
          const raw = normalizeDigits(raw0).replace(/[,\s]/g, '');
          if (raw !== '') {
            if (raw.startsWith('-')) {
              setError('opening_due', t(cfg.errOpeningNeg));
              firstBad = firstBad || openingInput;
            } else if (!/^(?:\d+\.?\d*|\.\d+)$/.test(raw) || !Number.isFinite(Number(raw))) {
              setError('opening_due', t(cfg.errOpeningInvalid));
              firstBad = firstBad || openingInput;
            } else {
              openingDue = round2(Number(raw));
            }
          }
        }
        if (firstBad) {
          try {
            firstBad.focus();
          } catch { /* noop */ }
          return;
        }

        const payload = { name, phone, address };
        if (isEdit) payload.id = normalizeId(party.id);
        else payload.opening_due = openingDue;

        const prevHtml = submitBtn ? submitBtn.innerHTML : '';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = `<span class="party-btn-spin" aria-hidden="true"></span><span>${esc(L('Saving…', 'সংরক্ষণ হচ্ছে…'))}</span>`;
        }
        try {
          await api(cfg.api.save, payload);
          closeModal();
          toast(isEdit ? t(cfg.updatedToast) : t(cfg.addedToast), 'success');
          await refreshPage();
        } catch (err) {
          toast((err && err.message) || 'Something went wrong', 'error');
          if (submitBtn && submitBtn.isConnected) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = prevHtml;
          }
        }
      });
    }

    if (nameInput) {
      // Runs after ui.js's own initial-focus timer (30ms).
      setTimeout(() => {
        if (!modal.el.isConnected) return;
        try {
          nameInput.focus();
        } catch { /* noop */ }
      }, 50);
    }
  }

  /* ---------------- payment modal ---------------- */

  function openPaymentModal(party, opts) {
    opts = opts || {};
    const due = Math.max(0, round2(num(party.due)));
    const opt = t(cfg.payNoteOpt);

    const methodsHtml = PAY_METHODS.map((m, idx) => `<label class="method-pill">
        <input type="radio" name="pay-method" value="${m.value}"${idx === 0 ? ' checked' : ''}>
        <span class="method-pill-face">${icon(m.icon, 16)}<span>${esc(t(m.label))}</span></span>
      </label>`).join('');

    const body = `<form id="pay-form" class="party-form pay-form" novalidate autocomplete="off">
      <div class="pay-hero">
        <div class="pay-party">
          <span class="party-avatar party-avatar-sm" aria-hidden="true">${esc(initials(party.name || '?'))}</span>
          <div class="pay-party-text">
            <div class="pay-party-name">${esc(party.name || '')}</div>
            ${party.phone ? `<div class="pay-party-phone">${icon('phone', 13)}<span>${esc(party.phone)}</span></div>` : ''}
          </div>
        </div>
        <div class="pay-due">
          <div class="pay-due-label">${esc(t(cfg.currentDueLabel))}</div>
          <div class="pay-due-val">${formatMoney(due)}</div>
        </div>
      </div>

      <div class="field pay-amount-field">
        <label class="label" for="pay-amount">${esc(t(cfg.payAmountLabel))} <span class="party-req" aria-hidden="true">*</span></label>
        <div class="party-money-input pay-money-input">
          <span class="party-money-prefix" aria-hidden="true">৳</span>
          <input class="input pay-amount-input" id="pay-amount" name="amount" type="text" inputmode="decimal" autocomplete="off" value="${esc(due.toFixed(2))}" aria-describedby="pay-preview pay-amount-err" required>
          <button type="button" class="pay-full-btn" data-action="pay-full" tabindex="-1">${esc(L('Full', 'সম্পূর্ণ'))}</button>
        </div>
        <div class="form-error" id="pay-amount-err" data-error-for="amount"></div>
        <div class="pay-preview" id="pay-preview" aria-live="polite"></div>
      </div>

      <div class="field">
        <span class="label" id="pay-method-label">${esc(L('Payment method', 'পেমেন্ট মাধ্যম'))}</span>
        <div class="pay-methods" role="radiogroup" aria-labelledby="pay-method-label">${methodsHtml}</div>
      </div>

      <div class="form-grid pay-meta-grid">
        <div class="field">
          <label class="label" for="pay-date">${esc(t(cfg.payDateLabel))} <span class="party-opt">(${esc(opt)})</span></label>
          <input class="input" id="pay-date" name="paid_at" type="date" value="${todayLocal()}" max="${todayLocal()}">
        </div>
        <div class="field">
          <label class="label" for="pay-note">${esc(t(cfg.payNoteLabel))} <span class="party-opt">(${esc(opt)})</span></label>
          <input class="input" id="pay-note" name="note" type="text" maxlength="160" autocomplete="off" placeholder="${esc(t(cfg.payNotePh))}">
        </div>
      </div>
    </form>`;

    const cancelBtn = opts.fromLedger
      ? `<button type="button" class="btn btn-outline" data-action="pay-back">${icon('arrowLeft', 16)}<span>${esc(L('Back to ledger', 'খতিয়ানে ফিরুন'))}</span></button>`
      : `<button type="button" class="btn btn-outline" data-modal-close>${esc(L('Cancel', 'বাতিল'))}</button>`;
    const footer = `${cancelBtn}<button type="submit" form="pay-form" class="btn btn-primary" data-slot="submit">${icon('banknote', 17)}<span>${esc(t(cfg.payAction))}</span></button>`;

    const modal = openModal({
      title: t(cfg.payModalTitle),
      subtitle: t(cfg.payModalSub),
      body,
      footer,
      size: 'sm',
      className: 'party-modal party-pay-modal',
    });

    const form = modal.el.querySelector('#pay-form');
    const amountInput = modal.el.querySelector('#pay-amount');
    const errEl = modal.el.querySelector('#pay-amount-err');
    const previewEl = modal.el.querySelector('#pay-preview');
    const submitBtn = modal.el.querySelector('[data-slot="submit"]');

    function parseAmount() {
      const raw0 = amountInput ? String(amountInput.value || '') : '';
      if (raw0.trim() === '') return { ok: false, amount: 0, msg: t(cfg.errAmountEmpty) };
      const raw = normalizeDigits(raw0).replace(/[,\s]/g, '');
      if (raw.startsWith('-')) return { ok: false, amount: 0, msg: t(cfg.errAmountPos) };
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(raw)) return { ok: false, amount: 0, msg: t(cfg.errOpeningInvalid) };
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) return { ok: false, amount: 0, msg: t(cfg.errOpeningInvalid) };
      const amt = round2(parsed);
      if (!(amt > 0)) return { ok: false, amount: 0, msg: t(cfg.errAmountPos) };
      if (amt > due + 0.0001) return { ok: false, amount: amt, msg: L(cfg.errAmountMax(due), cfg.errAmountMaxBn(due)) };
      return { ok: true, amount: amt, msg: '' };
    }

    function setAmountError(msg) {
      if (errEl) {
        errEl.textContent = msg || '';
        errEl.classList.toggle('show', !!msg);
      }
      if (amountInput) {
        amountInput.classList.toggle('has-error', !!msg);
        amountInput.setAttribute('aria-invalid', msg ? 'true' : 'false');
      }
    }

    function updatePreview() {
      if (!previewEl) return;
      const res = parseAmount();
      if (res.ok) {
        const left = Math.max(0, round2(due - res.amount));
        previewEl.classList.remove('is-muted');
        previewEl.classList.toggle('is-clear', left <= 0.005);
        previewEl.innerHTML = left > 0.005
          ? `${icon('info', 14)}<span>${esc(t(cfg.payPreviewLead))}: <b>${formatMoney(left)}</b></span>`
          : `${icon('checkCircle', 14)}<span>${esc(t(cfg.payPreviewCleared))}</span>`;
      } else {
        previewEl.classList.add('is-muted');
        previewEl.classList.remove('is-clear');
        previewEl.innerHTML = `${icon('info', 14)}<span>${esc(t(cfg.payPreviewHint))}</span>`;
      }
    }

    if (amountInput) {
      amountInput.addEventListener('input', () => {
        if (amountInput.getAttribute('aria-invalid') === 'true') {
          const r = parseAmount();
          setAmountError(r.ok ? '' : r.msg);
        }
        updatePreview();
      });
      amountInput.addEventListener('blur', () => {
        if (String(amountInput.value || '').trim() !== '') {
          const r = parseAmount();
          setAmountError(r.ok ? '' : r.msg);
        }
        updatePreview();
      });
      amountInput.addEventListener('wheel', () => amountInput.blur(), { passive: true });
      amountInput.addEventListener('focus', () => {
        try {
          amountInput.select();
        } catch { /* noop */ }
      });
    }
    updatePreview();

    modal.el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn || !modal.el.contains(btn)) return;
      if (btn.dataset.action === 'pay-full') {
        if (amountInput) {
          amountInput.value = due.toFixed(2);
          setAmountError('');
          updatePreview();
          try {
            amountInput.focus();
            amountInput.select();
          } catch { /* noop */ }
        }
      } else if (btn.dataset.action === 'pay-back') {
        closeModal();
        openLedger(party.id);
      }
    });

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitBtn && submitBtn.disabled) return;
        const res = parseAmount();
        if (!res.ok) {
          setAmountError(res.msg);
          if (amountInput) {
            try {
              amountInput.focus();
            } catch { /* noop */ }
          }
          return;
        }
        setAmountError('');

        const methodInput = modal.el.querySelector('input[name="pay-method"]:checked');
        const method = methodInput ? methodInput.value : 'Cash';
        const noteEl = modal.el.querySelector('#pay-note');
        const dateEl = modal.el.querySelector('#pay-date');
        const note = noteEl ? String(noteEl.value || '').trim() : '';
        const dateVal = dateEl ? String(dateEl.value || '').trim() : '';
        if (dateVal && !isValidDateStr(dateVal)) {
          toast(L('Enter a valid date', 'সঠিক তারিখ দিন'), 'error');
          if (dateEl) dateEl.focus();
          return;
        }

        const payload = { [cfg.payIdField]: normalizeId(party.id), amount: res.amount, method, note };
        if (dateVal) payload.paid_at = dateVal;

        const prevHtml = submitBtn ? submitBtn.innerHTML : '';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = `<span class="party-btn-spin" aria-hidden="true"></span><span>${esc(L('Saving…', 'সংরক্ষণ হচ্ছে…'))}</span>`;
        }
        try {
          const out = await api(cfg.api.pay, payload);
          const dueLeft = out && Number.isFinite(Number(out.due)) ? Number(out.due) : Math.max(0, round2(due - res.amount));
          closeModal();
          toast(L(cfg.paySuccess(dueLeft), cfg.paySuccessBn(dueLeft)), 'success');
          if (opts.fromLedger) params.openLedger = party.id;
          await refreshPage();
        } catch (err) {
          toast((err && err.message) || 'Something went wrong', 'error');
          if (submitBtn && submitBtn.isConnected) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = prevHtml;
          }
        }
      });
    }

    if (amountInput) {
      // Runs after ui.js's own initial-focus timer (30ms) so the full due is selected.
      setTimeout(() => {
        if (!modal.el.isConnected) return;
        try {
          amountInput.focus();
          amountInput.select();
        } catch { /* noop */ }
      }, 50);
    }
  }

  /* ---------------- ledger modal ---------------- */

  async function openLedger(partyId) {
    if (partyId === null || partyId === undefined || partyId === '') return;
    try {
      const data = await api(cfg.api.ledger, { id: normalizeId(partyId) });
      if (!isConnected()) return;
      showLedgerModal(data || {});
    } catch (err) {
      toast((err && err.message) || 'Something went wrong', 'error');
    }
  }

  function showLedgerModal(data) {
    const party = (data && data[cfg.partyKey]) || { id: null, name: '', due: 0, opening_due: 0, total_spent: 0, orders_count: 0 };
    const entries = data && Array.isArray(data.entries) ? data.entries : [];
    const due = num(party.due);

    const subParts = [];
    if (party.phone) subParts.push(String(party.phone));
    if (party.address) subParts.push(String(party.address));
    if (!subParts.length && party.created_at) subParts.push(`${t(cfg.memberSince)} ${formatDate(party.created_at)}`);

    const canPay = due > 0.005 && !isArchived(party) && party.id !== null && party.id !== undefined;
    const body = ledgerBodyHtml(cfg, party, entries);
    const footer = `<button type="button" class="btn btn-outline" data-modal-close>${esc(t(cfg.closeLabel))}</button>${canPay
      ? `<button type="button" class="btn btn-primary ledger-pay-btn" data-action="ledger-pay">${icon('banknote', 17)}<span>${esc(t(cfg.payAction))}</span></button>`
      : ''}`;

    const modal = openModal({
      title: `${party.name || t(cfg.W1)} — ${t(cfg.ledgerWord)}`,
      subtitle: subParts.join(' · '),
      body,
      footer,
      size: 'lg',
      className: 'party-modal party-ledger-modal',
    });

    modal.el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="ledger-pay"]');
      if (!btn || !modal.el.contains(btn)) return;
      openPaymentModal(
        { id: party.id, name: String(party.name || ''), phone: String(party.phone || ''), due },
        { fromLedger: true },
      );
    });
  }

  /* ---------------- page events ---------------- */

  page.addEventListener('click', (e) => {
    const filterBtn = e.target.closest('[data-filter]');
    if (filterBtn && page.contains(filterBtn)) {
      setFilter(filterBtn.dataset.filter);
      return;
    }
    const actEl = e.target.closest('[data-action]');
    if (!actEl || !page.contains(actEl)) return;
    const action = actEl.dataset.action;

    if (action === 'add') {
      openPartyForm(null);
      return;
    }
    if (action === 'export') {
      handleExport(actEl);
      return;
    }
    if (action === 'clear-search') {
      clearSearchOnly();
      return;
    }
    if (action === 'clear-filters') {
      clearFilters();
      return;
    }
    if (action === 'retry') {
      loadList();
      return;
    }

    const id = actEl.dataset.id;
    const party = id !== undefined ? findParty(id) : null;
    if (action === 'pay' && party) {
      openPaymentModal(partySummary(party), { fromLedger: false });
      return;
    }
    if (action === 'ledger' && id !== undefined && id !== '') {
      openLedger(id);
      return;
    }
    if (action === 'edit' && party) {
      openPartyForm(party);
      return;
    }
    if (action === 'archive' && party) {
      handleArchive(party);
      return;
    }
    if (action === 'restore' && party) {
      handleRestore(party);
    }
  });

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      state.search = searchInput.value;
      updateClearSearch();
      syncParams();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        loadList();
      }, 240);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(searchTimer);
        state.search = searchInput.value;
        syncParams();
        loadList();
      } else if (e.key === 'Escape' && searchInput.value) {
        e.preventDefault();
        e.stopPropagation();
        clearSearchOnly();
      }
    });
  }

  /* ---------------- boot ---------------- */

  updateClearSearch();
  await loadList();
  if (openLedgerId !== null && isConnected()) {
    await openLedger(openLedgerId);
  }
}
