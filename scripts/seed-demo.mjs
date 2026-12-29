// Dev-only demo data generator for screenshots/manual QA.
// Usage: npm run seed:demo   (never run this against your real shop database)
// It launches the real app against an isolated HISAB_DATA_DIR, creates records
// through the real IPC API (so every rule & transaction is exercised), then
// backdates invoices and renumbers them so the dashboard looks lived-in.
import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.HISAB_DEMO_DIR || path.join(os.tmpdir(), 'hisab-demo-data');

fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

console.log('Seeding demo shop into', dataDir);
const app = await electron.launch({
  executablePath: require('electron'),
  args: ['.'],
  cwd: projectRoot,
  env: { ...process.env, HISAB_DATA_DIR: dataDir },
});

let seedResult;
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => !!window.hisab && !!document.querySelector('#page-root'), null, { timeout: 30000 });
  seedResult = await page.evaluate(async () => {
    const call = async (method, payload = {}) => {
      const res = await window.hisab.invoke(method, payload);
      if (!res || !res.ok) throw new Error(method + ': ' + (res && res.error));
      return res.data;
    };
    const r2 = (n) => Math.round(n * 100) / 100;
    const pad = (n, l = 2) => String(n).padStart(l, '0');
    const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const addDays = (base, n) => { const d = new Date(base.getFullYear(), base.getMonth(), base.getDate()); d.setDate(d.getDate() + n); return d; };
    const dt = (d, h, m) => `${localDate(d)} ${pad(h)}:${pad(m)}:00`;
    const today = new Date();
    const todayStr = localDate(today);

    function rng(seed) {
      let a = seed >>> 0;
      return () => {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    const rand = rng(20261228);
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    const rint = (min, max) => Math.floor(min + rand() * (max - min + 1));
    const chance = (p) => rand() < p;

    const boot = await call('app.bootstrap');
    await call('settings.update', {
      shop_name: 'Rahim Grocery Store',
      owner_name: 'Md. Rahim Uddin',
      shop_phone: '01711-234567',
      shop_address: 'Shop 12, New Market Road, Mirpur-1, Dhaka 1216',
      invoice_prefix: 'INV',
      low_stock_threshold: '5',
      language: 'en',
    });
    const cats = Object.fromEntries((await call('categories.list')).map((c) => [c.name, c.id]));

    const productDefs = [
      ['Miniket Rice 5 kg', 'GRC-001', 'Grocery', 'packet', 360, 395, 5, 36, 18],
      ['Soybean Oil 1 L', 'GRC-002', 'Grocery', 'bottle', 158, 172, 6, 30, 11],
      ['Sugar 1 kg', 'GRC-003', 'Grocery', 'kg', 122, 132, 5, 32, 6],
      ['Masoor Dal 1 kg', 'GRC-004', 'Grocery', 'kg', 135, 148, 5, 28, 3],
      ['Salt 1 kg', 'GRC-005', 'Grocery', 'packet', 32, 38, 8, 36, 26],
      ['Fresh Milk 1 L', 'DRY-001', 'Dairy', 'litre', 90, 100, 4, 24, 8],
      ['Farm Eggs 12 pcs', 'DRY-002', 'Dairy', 'dozen', 125, 140, 4, 24, 14],
      ['Powder Milk 500 g', 'DRY-003', 'Dairy', 'packet', 395, 430, 3, 18, 2],
      ['Bread 500 g', 'DRY-004', 'Dairy', 'packet', 55, 65, 4, 18, 7],
      ['Tea 400 g', 'BEV-001', 'Beverages', 'packet', 245, 270, 4, 20, 4],
      ['Soft Drink 500 ml', 'BEV-002', 'Beverages', 'bottle', 30, 35, 12, 60, 38],
      ['Mineral Water 1 L', 'BEV-003', 'Beverages', 'bottle', 18, 20, 12, 72, 44],
      ['Biscuits Family Pack', 'SNK-001', 'Snacks', 'packet', 55, 65, 6, 36, 19],
      ['Chanachur 250 g', 'SNK-002', 'Snacks', 'packet', 60, 70, 5, 28, 4],
      ['Detergent Powder 1 kg', 'HHD-001', 'Household', 'packet', 145, 165, 5, 24, 12],
      ['Dishwashing Soap', 'HHD-002', 'Household', 'pcs', 28, 35, 6, 36, 21],
      ['Toilet Soap 100 g', 'PLC-001', 'Personal Care', 'pcs', 48, 55, 8, 36, 27],
      ['Toothpaste 100 g', 'PLC-002', 'Personal Care', 'pcs', 92, 105, 4, 20, 0],
      ['Khata 200 pages', 'STA-001', 'Stationery', 'pcs', 45, 60, 3, 16, 9],
      ['Ball Pen', 'STA-002', 'Stationery', 'pcs', 8, 10, 15, 48, 34],
    ];
    const products = [];
    for (const [name, sku, cat, unit, pp, sp, low, open, target] of productDefs) {
      // Start with a generous buffer so a year of simulated sales never runs dry;
      // the "physical stock count adjustment" below resets every product to `target`.
      const p = await call('products.save', { name, sku, category_id: cats[cat], unit, purchase_price: pp, sale_price: sp, stock: open + 500, low_stock_level: low });
      products.push({ ...p, target });
    }

    const customerDefs = [
      ['Rahim Uddin', '01711-234567', 'House 22, Road 4, Mirpur 10, Dhaka', 0],
      ['Fatema Begum', '01812-345678', 'Shop 8, New Market, Dhaka', 0],
      ['Karim Mia', '01913-456789', 'Block C, Mohammadpur, Dhaka', 0],
      ['Jamal Hossain', '01614-567890', 'Sector 7, Uttara, Dhaka', 0],
      ['Nasrin Akter', '01515-678901', 'Road 12, Dhanmondi, Dhaka', 0],
      ['Abdul Malek', '01316-789012', 'Badda Bazar, Dhaka', 350],
    ];
    const customers = [];
    for (const [name, phone, address, opening_due] of customerDefs) {
      customers.push(await call('customers.save', { name, phone, address, opening_due }));
    }
    const supplierDefs = [
      ['M/s Rahman Traders', '01711-445566', 'Karwan Bazar, Dhaka'],
      ['Al-Amin Distributors', '01822-556677', 'Moulvibazar, Dhaka'],
      ['Dhaka Wholesale Mart', '01933-667788', 'Sadarghat, Dhaka'],
      ['Bismillah Enterprise', '01644-778899', 'Tejgaon, Dhaka'],
    ];
    const suppliers = [];
    for (const [name, phone, address] of supplierDefs) suppliers.push(await call('suppliers.save', { name, phone, address, opening_due: 0 }));

    // ---------- Purchases (24 bills spread over 320 days) ----------
    const purchasePlan = [];
    for (let i = 0; i < 24; i++) {
      const offset = Math.max(2, Math.round(320 - i * 13.4));
      if (i === 23) continue; // keep the latest purchases within 28 days
      const supplier = suppliers[i % suppliers.length];
      const itemCount = rint(4, 6);
      const chosen = [];
      while (chosen.length < itemCount) { const p = pick(products); if (!chosen.includes(p)) chosen.push(p); }
      const items = chosen.map((p) => ({ product_id: p.id, quantity: rint(24, 56), unit_cost: p.purchase_price }));
      const subtotal = r2(items.reduce((s, it) => s + it.quantity * it.unit_cost, 0));
      const recent = offset <= 28;
      const paid = recent ? r2(subtotal * (0.5 + rand() * 0.22)) : subtotal;
      const date = addDays(today, -offset);
      const res = await call('purchases.create', { supplier_id: supplier.id, items, paid, payment_method: pick(['Cash', 'bKash', 'Bank']), note: '' });
      const id = res.purchase?.id ?? res.id;
      purchasePlan.push({ id, when: dt(date, rint(10, 17), rint(0, 59)) });
    }
    // a couple of recent supplier bills with dues
    for (let i = 0; i < 2; i++) {
      const offset = 4 + i * 5;
      const supplier = suppliers[(i + 1) % suppliers.length];
      const chosen = [];
      while (chosen.length < 4) { const p = pick(products); if (!chosen.includes(p)) chosen.push(p); }
      const items = chosen.map((p) => ({ product_id: p.id, quantity: rint(18, 40), unit_cost: p.purchase_price }));
      const subtotal = r2(items.reduce((s, it) => s + it.quantity * it.unit_cost, 0));
      const paid = r2(subtotal * 0.55);
      const res = await call('purchases.create', { supplier_id: supplier.id, items, paid, payment_method: 'bKash', note: '' });
      const id = res.purchase?.id ?? res.id;
      purchasePlan.push({ id, when: dt(addDays(today, -offset), rint(10, 16), rint(0, 59)) });
    }
    // re-read products to pick up any purchase_price updates
    for (const p of products) { const fresh = (await call('products.list', {})).items.find((x) => x.id === p.id); if (fresh) { p.purchase_price = fresh.purchase_price; p.sale_price = fresh.sale_price; } }

    // ---------- Sales (about 320 days of trading) ----------
    const salesPlan = [];
    const creditLog = []; // {customer_id, due, when}
    const customersForCredit = customers; // includes opening-due customer
    for (let offset = 320; offset >= 0; offset--) {
      const date = addDays(today, -offset);
      const dow = date.getDay(); // 0 Sun ... 5 Fri, 6 Sat
      let base = 2;
      if (dow === 5) base = 4; else if (dow === 6) base = 3; else if (dow === 2) base = 1;
      let count = Math.max(1, base + rint(-1, 1));
      if (offset === 0) count = 5;
      for (let k = 0; k < count; k++) {
        const itemCount = rint(1, 4);
        const chosen = [];
        const itemMap = new Map();
        while (chosen.length < itemCount) {
          const p = pick(products);
          if (itemMap.has(p.id)) continue;
          let qty = rint(1, 3);
          if (p.sale_price >= 300) qty = rint(1, 2);
          itemMap.set(p.id, Math.max(1, qty));
          chosen.push(p);
        }
        const items = chosen.map((p) => ({ product_id: p.id, quantity: itemMap.get(p.id) }));
        const subtotal = chosen.reduce((s, p) => s + itemMap.get(p.id) * p.sale_price, 0);
        const discount = chance(0.16) ? rint(1, 4) * 5 : 0;
        const total = r2(subtotal - discount);
        const recent = offset <= 46;
        const credit = recent && chance(0.3);
        let customer = null;
        let paid = total;
        let method = pick(['Cash', 'Cash', 'Cash', 'Cash', 'bKash', 'bKash', 'Nagad', 'Card']);
        if (credit) {
          customer = pick(customersForCredit);
          const payRatio = pick([0, 0, 0.25, 0.4, 0.5, 0.6, 0.7]);
          paid = r2(total * payRatio);
          method = paid === 0 ? 'Due' : pick(['Cash', 'bKash', 'Nagad']);
        } else if (chance(0.55)) {
          customer = pick(customers.slice(0, 5));
        }
        const hour = rint(9, 21), minute = rint(0, 59);
        const res = await call('sales.create', {
          customer_id: customer ? customer.id : null,
          items,
          discount,
          paid,
          payment_method: method,
          note: '',
        });
        const saleId = res.sale?.id ?? res.id;
        const when = dt(date, hour, minute);
        salesPlan.push({ id: saleId, when });
        if (customer && res.sale && res.sale.due_amount > 0) creditLog.push({ customer_id: customer.id, due: res.sale.due_amount, when: date.getTime(), saleId });
      }
    }

    // ---------- Customer payments against older dues (so registers don't look frozen) ----------
    const custList = await call('customers.list', { filter: 'all' });
    const paymentsPlan = [];
    for (const c of custList.items) {
      if (c.due <= 100) continue;
      const olderDue = creditLog.filter((x) => x.customer_id === c.id && x.when <= addDays(today, -3).getTime()).reduce((s, x) => s + x.due, 0);
      if (olderDue <= 50) continue;
      const amount = Math.min(r2(olderDue * (0.3 + rand() * 0.25)), r2(c.due));
      if (amount < 20) continue;
      const payDate = addDays(today, -rint(1, 2));
      const paid_at = dt(payDate, rint(11, 19), rint(0, 59));
      try {
        const r = await call('customers.receivePayment', { customer_id: c.id, amount, method: pick(['Cash', 'bKash', 'Nagad']), note: 'Due collection', paid_at });
        paymentsPlan.push({ customer_id: c.id, paid_at });
      } catch (e) { /* skip if backend rejects a timing edge case */ }
    }
    const supList = await call('suppliers.list', { filter: 'all' });
    for (const s of supList.items) {
      if (s.due <= 500) continue;
      const amount = r2(s.due * (0.35 + rand() * 0.2));
      if (amount < 100) continue;
      const paid_at = dt(addDays(today, -rint(1, 2)), rint(11, 17), rint(0, 59));
      try { await call('suppliers.pay', { supplier_id: s.id, amount, method: pick(['Cash', 'bKash', 'Bank']), note: 'Supplier payment', paid_at }); } catch (e) {}
    }

    // ---------- Expenses ----------
    const expenseSamples = [
      ['Rent', 'Monthly shop rent', 14000, 'Cash'],
      ['Utilities', 'Electricity bill', 2400, 'bKash'],
      ['Utilities', 'Water bill', 450, 'Cash'],
      ['Utilities', 'Internet bill', 800, 'bKash'],
      ['Salary', 'Helper salary', 9000, 'Cash'],
      ['Transport', 'Goods delivery fare', 420, 'Cash'],
      ['Packaging', 'Polythene bags & packets', 650, 'Cash'],
      ['Tea & Food', 'Tea and snacks', 180, 'Cash'],
      ['Maintenance', 'Shop cleaning & repair', 750, 'Cash'],
    ];
    const expensePlan = [];
    for (let m = 1; m <= 10; m++) {
      const monthDate = new Date(today.getFullYear(), today.getMonth() - m, 5);
      if (monthDate.getMonth() > today.getMonth()) continue;
      for (const [category, description, amount, method] of expenseSamples) {
        const day = category === 'Rent' ? 5 : rint(6, 24);
        const d = new Date(monthDate.getFullYear(), monthDate.getMonth(), day);
        if (d > today) continue;
        const amt = category === 'Utilities' || category === 'Transport' || category === 'Tea & Food' ? Math.round((amount * (0.8 + rand() * 0.5)) / 10) * 10 : amount;
        await call('expenses.save', { category, description, amount: amt, method, expense_date: localDate(d) });
      }
    }
    // current month (so "This month" has expenses)
    const cm = today.getMonth(), cy = today.getFullYear();
    const curExpenses = [
      [1, 'Rent', 'Monthly shop rent', 14000, 'Cash'],
      [2, 'Utilities', 'Electricity bill', 2650, 'bKash'],
      [4, 'Utilities', 'Internet bill', 800, 'bKash'],
      [6, 'Salary', 'Helper salary', 9500, 'Cash'],
      [8, 'Transport', 'Goods delivery fare', 380, 'Cash'],
      [10, 'Packaging', 'Polythene bags & packets', 720, 'Cash'],
      [12, 'Tea & Food', 'Tea and snacks', 220, 'Cash'],
      [15, 'Maintenance', 'Freezer servicing', 1200, 'Cash'],
      [18, 'Utilities', 'Gas bill', 1150, 'Cash'],
      [20, 'Transport', 'Van fare to Karwan Bazar', 500, 'Cash'],
      [22, 'Packaging', 'Carry bags', 480, 'Cash'],
      [24, 'Tea & Food', 'Tea for staff', 160, 'Cash'],
      [26, 'Maintenance', 'Signboard repair', 900, 'bKash'],
      [27, 'Utilities', 'Electricity bill (meter)', 620, 'bKash'],
    ];
    for (const [day, category, description, amount, method] of curExpenses) {
      const d = new Date(cy, cm, day);
      while (d.getDay() === 5 && d.getDate() > 1) d.setDate(d.getDate() - 1); // market closed Friday
      if (d > today) continue;
      await call('expenses.save', { category, description, amount, method, expense_date: localDate(d) });
    }
    // today's small expenses
    await call('expenses.save', { category: 'Transport', description: 'Rickshaw fare for stock', amount: 120, method: 'Cash', expense_date: todayStr });
    await call('expenses.save', { category: 'Tea & Food', description: 'Tea & biscuits', amount: 90, method: 'Cash', expense_date: todayStr });

    // ---------- Final stock correction to realistic on-hand levels ----------
    const freshProducts = (await call('products.list', {})).items;
    for (const p of products) {
      const cur = freshProducts.find((x) => x.id === p.id);
      if (!cur) continue;
      const diff = Math.round((p.target - cur.stock) * 1000) / 1000;
      if (Math.abs(diff) > 0.0001) {
        await call('products.adjustStock', { id: p.id, change: diff, note: 'Physical stock count adjustment' });
      }
    }

    const finalDash = await call('dashboard.get', { period: 'month' });
    return { salesPlan, purchasePlan, counts: { sales: salesPlan.length, purchases: purchasePlan.length, products: products.length, customers: customers.length, suppliers: suppliers.length }, revenue: finalDash.revenue, customersSummary: finalDash.customers };
  });
  console.log('Created records via IPC:', seedResult.counts);
  console.log('Month revenue:', seedResult.revenue.total, '| month customers:', JSON.stringify(seedResult.customersSummary));
} finally {
  await app.close();
}

// Backdate & renumber invoices directly in the demo database only.
const dbPath = path.join(dataDir, 'data', 'hisab.db');
await new Promise((resolve) => setTimeout(resolve, 400));
const db = new DatabaseSync(dbPath);
const parts = seedResult.salesPlan[0].when.slice(0, 10).split('-');
const prefix = 'INV';
function renumber(table, plan, prefix, dateCol) {
  const upd = db.prepare(`UPDATE ${table} SET ${dateCol} = ?, invoice_no = ? WHERE id = ?`);
  const byDay = new Map();
  const sorted = [...plan].sort((a, b) => (a.when < b.when ? -1 : a.when > b.when ? 1 : a.id - b.id));
  for (const row of sorted) {
    const day = row.when.slice(0, 10).replaceAll('-', '');
    const seq = (byDay.get(day) || 0) + 1;
    byDay.set(day, seq);
    const inv = `${prefix}-${day}-${String(seq).padStart(4, '0')}`;
    upd.run(row.when, inv, row.id);
  }
}
db.exec('BEGIN IMMEDIATE');
try {
  renumber('sales', seedResult.salesPlan, prefix, 'sold_at');
  renumber('purchases', seedResult.purchasePlan, 'PUR', 'purchased_at');
  db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
db.close();
console.log('Backdated & renumbered. Demo data directory:', dataDir);
