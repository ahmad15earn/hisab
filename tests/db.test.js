'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const {
  HisabDB, localDateStr, localDateTimeStr, addDays, dateObj, monthRange, prevMonthRange, yearRange, round2,
} = require('../src/main/database');

const TODAY = localDateStr();
const COMPACT = TODAY.replace(/-/g, '');

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hisab-test-'));
  const db = new HisabDB({ dataDir: path.join(root, 'app'), documentsDir: path.join(root, 'docs') });
  t.after(() => {
    try { db.close(); } catch (_e) { /* ignore */ }
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (_e) { /* ignore */ }
  });
  return { db, root };
}

let nameSeq = 0;
function addProduct(db, over = {}) {
  nameSeq += 1;
  return db.saveProduct({
    name: `Product ${nameSeq}`, unit: 'pcs', purchase_price: 10, sale_price: 20, stock: 10, low_stock_level: 3, ...over,
  });
}

function addCustomer(db, over = {}) {
  nameSeq += 1;
  return db.saveCustomer({ name: `Customer ${nameSeq}`, phone: '01700000000', ...over });
}

function addSupplier(db, over = {}) {
  nameSeq += 1;
  return db.saveSupplier({ name: `Supplier ${nameSeq}`, phone: '01800000000', ...over });
}

/* ============================ bootstrap / settings / categories ============================ */

test('bootstrap returns default settings, 8 categories and resolved paths', (t) => {
  const { db } = setup(t);
  const b = db.bootstrap({ version: '9.9.9' });
  assert.equal(b.settings.shop_name, 'আমার দোকান');
  assert.equal(b.settings.shop_address, '');
  assert.equal(b.settings.shop_phone, '');
  assert.equal(b.settings.owner_name, '');
  assert.equal(b.settings.invoice_prefix, 'INV');
  assert.equal(b.settings.language, 'en');
  assert.equal(b.settings.low_stock_threshold, '5');
  assert.equal(b.settings.backup_dir, '');
  const names = b.categories.map((c) => c.name).sort();
  assert.deepEqual(names, ['Beverages', 'Dairy', 'Grocery', 'Household', 'Other', 'Personal Care', 'Snacks', 'Stationery']);
  assert.ok(b.categories.every((c) => c.product_count === 0 && typeof c.id === 'number'));
  assert.equal(b.meta.version, '9.9.9');
  assert.equal(b.meta.dbPath, db.dbPath);
  assert.ok(b.meta.dbPath.endsWith(path.join('data', 'hisab.db')));
  assert.equal(b.meta.dataDir, db.dataDir);
  assert.equal(b.meta.backupDir, path.join(db.documentsDir, 'HISAB Backups'));
  assert.equal(b.meta.lastBackupAt, null);
  assert.equal(b.meta.autoBackupDir, path.join(db.dataDir, 'auto-backups'));
  // idempotent: second open keeps data and doesn't duplicate defaults
  db.close();
  const db2 = new HisabDB({ dataDir: db.dataDir, documentsDir: db.documentsDir });
  assert.equal(db2.bootstrap().categories.length, 8);
  db2.close();
});

test('settings.update validates, whitelists and returns the full map', (t) => {
  const { db } = setup(t);
  const out = db.updateSettings({ shop_name: 'Rahim Store', language: 'bn', low_stock_threshold: '8', evil_key: 'x' });
  assert.equal(out.shop_name, 'Rahim Store');
  assert.equal(out.language, 'bn');
  assert.equal(out.low_stock_threshold, '8');
  assert.equal(out.evil_key, undefined);
  assert.equal(out.invoice_prefix, 'INV');
  assert.equal(db.getSettings().evil_key, undefined);
  assert.throws(() => db.updateSettings({ language: 'fr' }), /Language/);
  assert.throws(() => db.updateSettings({ low_stock_threshold: '-1' }), /cannot be negative/);
  assert.throws(() => db.updateSettings({ low_stock_threshold: 'abc' }), /valid number/);
  assert.throws(() => db.updateSettings({ shop_name: '   ' }), /Shop name/);
  assert.throws(() => db.updateSettings({ invoice_prefix: '' }), /Invoice prefix/);
  assert.equal(db.updateSettings({ shop_name: 'Rahim Store' }).shop_name, 'Rahim Store');
});

test('categories.create rejects empty and duplicate names (case-insensitive)', (t) => {
  const { db } = setup(t);
  const cat = db.createCategory({ name: '  Frozen Food ' });
  assert.equal(cat.name, 'Frozen Food');
  assert.throws(() => db.createCategory({ name: 'frozen food' }), /already exists/);
  assert.throws(() => db.createCategory({ name: '  ' }), /required/);
  const sugar = addProduct(db, { name: 'Sugar', category_id: cat.id });
  assert.equal(sugar.category_name, 'Frozen Food');
  assert.equal(db.listCategories().find((c) => c.id === cat.id).product_count, 1);
  db.archiveProduct({ id: sugar.id });
  assert.equal(db.listCategories().find((c) => c.id === cat.id).product_count, 0);
  assert.throws(() => db.saveProduct({ name: 'X', unit: 'pcs', purchase_price: 1, sale_price: 2, stock: 1, low_stock_level: 1, category_id: 9999 }), /category/i);
});

/* ============================ products ============================ */

test('products.save creates with opening stock, validates inputs, and edit never changes stock', (t) => {
  const { db } = setup(t);
  const p = addProduct(db, { name: 'Sugar 1kg', sku: 'SUG-1', purchase_price: 120, sale_price: 135, stock: 25, low_stock_level: 5 });
  assert.equal(p.stock, 25);
  assert.equal(p.sku, 'SUG-1');
  assert.equal(p.is_active, 1);
  assert.equal(p.stock_status, 'ok');
  assert.equal(p.profit_margin, 15);
  assert.equal(p.sold_qty, 0);
  const moves = db.all('SELECT * FROM stock_movements WHERE product_id = ?', p.id);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].type, 'opening');
  assert.equal(moves[0].change, 25);

  // blank sku becomes null, zero stock is allowed
  const p2 = addProduct(db, { name: 'Rice', sku: '  ', stock: undefined, low_stock_level: 0 });
  assert.equal(p2.sku, null);
  assert.equal(p2.stock, 0);
  assert.equal(p2.stock_status, 'out');

  // validation
  assert.throws(() => addProduct(db, { name: '  ' }), /Product name is required/);
  assert.throws(() => addProduct(db, { purchase_price: -1 }), /Purchase price cannot be negative/);
  assert.throws(() => addProduct(db, { sale_price: -0.5 }), /Sale price cannot be negative/);
  assert.throws(() => addProduct(db, { low_stock_level: -1 }), /Low stock level cannot be negative/);
  assert.throws(() => addProduct(db, { stock: -5 }), /Opening stock cannot be negative/);
  assert.throws(() => addProduct(db, { sku: 'sug-1' }), /SKU "sug-1" is already used/);
  assert.throws(() => addProduct(db, { purchase_price: 'abc' }), /valid number/);
  assert.throws(() => addProduct(db, { sale_price: Infinity }), /valid number/);
  assert.throws(() => addProduct(db, { unit: '' }), /Unit is required/);

  // sale price below purchase price is allowed (no forced relation)
  const cheap = addProduct(db, { purchase_price: 50, sale_price: 40 });
  assert.equal(cheap.profit_margin, -10);

  // edit: stock arg is ignored, sku can stay the same on the same product
  const edited = db.saveProduct({ id: p.id, name: 'Sugar Premium', sku: 'SUG-1', unit: 'kg', purchase_price: 125, sale_price: 140, stock: 999, low_stock_level: 4 });
  assert.equal(edited.id, p.id);
  assert.equal(edited.name, 'Sugar Premium');
  assert.equal(edited.stock, 25);
  assert.equal(edited.sale_price, 140);
  assert.equal(edited.unit, 'kg');
  assert.equal(db.saveProduct({ id: p.id, name: 'Sugar Premium', sku: 'SUG-2', unit: 'kg', purchase_price: 125, sale_price: 140, low_stock_level: 4 }).sku, 'SUG-2');
  assert.equal(db.saveProduct({ id: p.id, name: 'Sugar Premium', sku: 'SUG-2', unit: 'kg', purchase_price: 125, sale_price: 140, stock: 0, low_stock_level: 4 }).stock, 25);
  assert.throws(() => db.saveProduct({ id: 99999, name: 'Ghost', unit: 'pcs', purchase_price: 1, sale_price: 2, low_stock_level: 1 }), /Product not found/);
});

test('products list filters, search, status, summary and archive/restore', (t) => {
  const { db } = setup(t);
  const cat = db.listCategories().find((c) => c.name === 'Beverages');
  const a = addProduct(db, { name: 'Tea Powder', sku: 'TEA-01', category_id: cat.id, purchase_price: 100, sale_price: 130, stock: 20, low_stock_level: 5 });
  const b = addProduct(db, { name: 'Coffee', sku: 'COF-01', category_id: cat.id, purchase_price: 300, sale_price: 400, stock: 5, low_stock_level: 5 });
  const c = addProduct(db, { name: 'Juice', sku: 'JUI-01', purchase_price: 30, sale_price: 45, stock: 0, low_stock_level: 5 });
  const d = addProduct(db, { name: 'Old Biscuit', sku: 'BIS-OLD', purchase_price: 20, sale_price: 25, stock: 8, low_stock_level: 2 });

  const all = db.listProducts();
  assert.deepEqual(all.items.map((x) => x.id).sort(), [a.id, b.id, c.id, d.id].sort()); // name asc
  assert.deepEqual(all.items.map((x) => x.name), ['Coffee', 'Juice', 'Old Biscuit', 'Tea Powder']);
  const statusById = Object.fromEntries(all.items.map((x) => [x.id, x.stock_status]));
  assert.equal(statusById[a.id], 'ok');
  assert.equal(statusById[b.id], 'low');
  assert.equal(statusById[c.id], 'out');
  assert.deepEqual(all.summary, {
    total_active: 4, total_archived: 0, low_stock: 1, out_of_stock: 1,
    stock_cost_value: round2(20 * 100 + 5 * 300 + 0 + 8 * 20), stock_retail_value: round2(20 * 130 + 5 * 400 + 8 * 25),
  });
  assert.equal(all.items.find((x) => x.id === a.id).category_name, 'Beverages');

  // low excludes out; out only out
  assert.deepEqual(db.listProducts({ stock_filter: 'low' }).items.map((x) => x.id), [b.id]);
  assert.deepEqual(db.listProducts({ stock_filter: 'out' }).items.map((x) => x.id), [c.id]);

  // search by name, sku, category
  assert.deepEqual(db.listProducts({ search: 'tea' }).items.map((x) => x.id), [a.id]);
  assert.deepEqual(db.listProducts({ search: 'jui-0' }).items.map((x) => x.id), [c.id]);
  assert.deepEqual(db.listProducts({ search: 'bever' }).items.map((x) => x.id).sort(), [a.id, b.id].sort());
  assert.equal(db.listProducts({ category_id: cat.id }).items.length, 2);
  assert.equal(db.listProducts({ search: '%' }).items.length, 0); // LIKE wildcard escaped

  // archive / restore
  assert.deepEqual(db.archiveProduct({ id: d.id }), { id: d.id, is_active: 0 });
  assert.equal(db.listProducts().items.length, 3);
  const archived = db.listProducts({ stock_filter: 'archived' });
  assert.deepEqual(archived.items.map((x) => x.id), [d.id]);
  assert.equal(archived.items[0].stock_status, 'archived');
  assert.equal(archived.summary.total_active, 3);
  assert.equal(archived.summary.total_archived, 1);
  assert.ok(archived.items.find((x) => x.id === d.id));
  // archived product still visible in "all" is NOT expected (active only)
  assert.equal(db.listProducts().items.some((x) => x.id === d.id), false);
  assert.deepEqual(db.restoreProduct({ id: d.id }), { id: d.id, is_active: 1 });
  assert.equal(db.listProducts().items.length, 4);
  assert.throws(() => db.archiveProduct({ id: 9999 }), /Product not found/);
});

test('products.adjustStock validates and logs adjustments', (t) => {
  const { db } = setup(t);
  const p = addProduct(db, { name: 'Oil', stock: 10, unit: 'litre' });
  const down = db.adjustStock({ id: p.id, change: -3.5, note: 'Damaged' });
  assert.equal(down.stock, 6.5);
  const up = db.adjustStock({ id: p.id, change: 2, note: 'Recount' });
  assert.equal(up.stock, 8.5);
  const moves = db.all("SELECT * FROM stock_movements WHERE product_id = ? AND type = 'adjustment' ORDER BY id", p.id);
  assert.equal(moves.length, 2);
  assert.equal(moves[0].change, -3.5);
  assert.equal(moves[0].note, 'Damaged');
  assert.equal(moves[1].change, 2);
  assert.throws(() => db.adjustStock({ id: p.id, change: -100, note: 'x' }), /cannot go below zero/);
  assert.throws(() => db.adjustStock({ id: p.id, change: 0, note: 'x' }), /zero/);
  assert.throws(() => db.adjustStock({ id: p.id, change: 'abc' }), /valid number/);
  assert.equal(db.listProducts().items.find((x) => x.id === p.id).stock, 8.5);
  // adjusting to exactly zero is fine
  assert.equal(db.adjustStock({ id: p.id, change: -8.5, note: '' }).stock, 0);
});

/* ============================ sales ============================ */

test('sales.create computes totals server-side, decrements stock, records movements and due', (t) => {
  const { db } = setup(t);
  const a = addProduct(db, { name: 'Sugar 1kg', sale_price: 25, purchase_price: 15, stock: 10, unit: 'kg' });
  const b = addProduct(db, { name: 'Mustard Oil', sale_price: 100, purchase_price: 60, stock: 5, unit: 'litre' });
  const cust = addCustomer(db, { name: 'Karim', phone: '01711111111', opening_due: 0 });

  const res = db.createSale({
    customer_id: cust.id,
    items: [{ product_id: a.id, quantity: 2 }, { product_id: b.id, quantity: 1 }],
    discount: 10, paid: 110, payment_method: 'Cash', note: 'Morning sale',
  });
  assert.equal(res.sale.invoice_no, `INV-${COMPACT}-0001`);
  assert.equal(res.sale.subtotal, 150);
  assert.equal(res.sale.discount, 10);
  assert.equal(res.sale.total, 140);
  assert.equal(res.sale.paid, 110);
  assert.equal(res.sale.due_amount, 30);
  assert.equal(res.sale.status, 'completed');
  assert.equal(res.sale.customer_id, cust.id);
  assert.equal(res.sale.customer_name, 'Karim');
  assert.equal(res.sale.customer_phone, '01711111111');
  assert.equal(res.sale.payment_method, 'Cash');
  assert.equal(res.sale.note, 'Morning sale');
  assert.equal(res.sale.voided_at, null);
  assert.equal(res.sale.sold_at.slice(0, 10), TODAY);
  assert.equal(res.items.length, 2);
  assert.deepEqual(res.items.map((i) => ({ p: i.product_id, q: i.quantity, u: i.unit_price, c: i.purchase_price, s: i.subtotal })), [
    { p: a.id, q: 2, u: 25, c: 15, s: 50 },
    { p: b.id, q: 1, u: 100, c: 60, s: 100 },
  ]);
  assert.deepEqual(res.shop, { shop_name: 'আমার দোকান', shop_address: '', shop_phone: '', owner_name: '', language: 'en' });

  // stock decremented, sale movements recorded
  assert.equal(db.getProduct(a.id).stock, 8);
  assert.equal(db.getProduct(b.id).stock, 4);
  const moves = db.all("SELECT * FROM stock_movements WHERE type = 'sale' ORDER BY id");
  assert.equal(moves.length, 2);
  assert.deepEqual(moves.map((m) => [m.product_id, m.change, m.reference_type, m.reference_id]), [[a.id, -2, 'sale', res.sale.id], [b.id, -1, 'sale', res.sale.id]]);

  // due lands on the customer
  assert.equal(db.listCustomers().items.find((c) => c.id === cust.id).due, 30);
  assert.equal(db.listCustomers().items.find((c) => c.id === cust.id).total_spent, 140);
  assert.equal(db.listCustomers().items.find((c) => c.id === cust.id).orders_count, 1);

  // sales.get returns the same detail shape
  const got = db.getSale({ id: res.sale.id });
  assert.deepEqual(got, res);
});

test('sales.create enforces all business rules and rolls back cleanly on failure', (t) => {
  const { db } = setup(t);
  const a = addProduct(db, { name: 'Sugar 1kg', sale_price: 50, purchase_price: 40, stock: 3, unit: 'pcs' });
  const cust = addCustomer(db, { name: 'Rahim' });
  const archivedCust = addCustomer(db, { name: 'Old' });
  db.archiveCustomer({ id: archivedCust.id });
  const archivedProd = addProduct(db, { name: 'Gone', sale_price: 10, stock: 5 });
  db.archiveProduct({ id: archivedProd.id });

  assert.throws(() => db.createSale({ items: [], paid: 0, payment_method: 'Cash' }), /at least one product/i);
  assert.throws(() => db.createSale({ items: [{ product_id: a.id, quantity: 4 }], paid: 200, payment_method: 'Cash' }),
    /Not enough stock for "Sugar 1kg"\. Available: 3 pcs\./);
  assert.throws(() => db.createSale({ items: [{ product_id: a.id, quantity: 2 }], paid: 0, payment_method: 'Due' }),
    /select a customer/i);
  assert.throws(() => db.createSale({ customer_id: cust.id, items: [{ product_id: a.id, quantity: 2 }], discount: 101, paid: 0, payment_method: 'Cash' }),
    /Discount cannot be more/);
  assert.throws(() => db.createSale({ customer_id: cust.id, items: [{ product_id: a.id, quantity: 2 }], discount: 0, paid: 101, payment_method: 'Cash' }),
    /Paid amount cannot be more/);
  assert.throws(() => db.createSale({ customer_id: cust.id, items: [{ product_id: a.id, quantity: 2 }], discount: -1, paid: 10, payment_method: 'Cash' }),
    /Discount cannot be negative/);
  assert.throws(() => db.createSale({ customer_id: cust.id, items: [{ product_id: a.id, quantity: 2 }], paid: -5, payment_method: 'Cash' }),
    /Paid amount cannot be negative/);
  assert.throws(() => db.createSale({ customer_id: cust.id, items: [{ product_id: a.id, quantity: 0 }], paid: 0, payment_method: 'Cash' }),
    /Quantity must be greater than zero/);
  assert.throws(() => db.createSale({ customer_id: cust.id, items: [{ product_id: a.id, quantity: -2 }], paid: 0, payment_method: 'Cash' }),
    /Quantity must be greater than zero/);
  assert.throws(() => db.createSale({ customer_id: cust.id, items: [{ product_id: a.id, quantity: 'abc' }], paid: 0, payment_method: 'Cash' }),
    /valid number/);
  assert.throws(() => db.createSale({ customer_id: archivedCust.id, items: [{ product_id: a.id, quantity: 1 }], paid: 50, payment_method: 'Cash' }),
    /archived/);
  assert.throws(() => db.createSale({ items: [{ product_id: archivedProd.id, quantity: 1 }], paid: 10, payment_method: 'Cash' }),
    /archived and cannot be sold/);
  assert.throws(() => db.createSale({ items: [{ product_id: 99999, quantity: 1 }], paid: 10, payment_method: 'Cash' }),
    /not found/i);
  assert.throws(() => db.createSale({ customer_id: 99999, items: [{ product_id: a.id, quantity: 1 }], paid: 10, payment_method: 'Cash' }),
    /not found/i);
  assert.throws(() => db.createSale({ items: [{ quantity: 1 }], paid: 10, payment_method: 'Cash' }), /not found/i);

  // nothing was written by any failed attempt
  assert.equal(db.listSales().items.length, 0);
  assert.equal(db.getProduct(a.id).stock, 3);
  assert.equal(db.listCustomers().items.find((c) => c.id === cust.id).due, 0);

  // walk-in sale, full payment, default method resolves to Cash
  const s1 = db.createSale({ items: [{ product_id: a.id, quantity: 1 }], paid: 50, payment_method: 'Cash' });
  assert.equal(s1.sale.customer_id, null);
  assert.equal(s1.sale.customer_name, null);
  assert.equal(s1.sale.due_amount, 0);
  assert.equal(s1.sale.invoice_no, `INV-${COMPACT}-0001`);
  assert.equal(s1.sale.total, 50);

  // credit sale with empty method resolves to 'Due'; invoice is sequential per day
  const s2 = db.createSale({ customer_id: cust.id, items: [{ product_id: a.id, quantity: 1 }], paid: 0, payment_method: '' });
  assert.equal(s2.sale.payment_method, 'Due');
  assert.equal(s2.sale.invoice_no, `INV-${COMPACT}-0002`);
  assert.equal(s2.sale.due_amount, 50);
  assert.equal(db.getProduct(a.id).stock, 1);

  // invoice prefix setting applies to subsequent invoices
  db.updateSettings({ invoice_prefix: 'BILL' });
  const s3 = db.createSale({ items: [{ product_id: a.id, quantity: 1 }], paid: 50, payment_method: 'Cash' });
  assert.equal(s3.sale.invoice_no, `BILL-${COMPACT}-0001`);
  assert.equal(db.getProduct(a.id).stock, 0);
  assert.throws(() => db.createSale({ items: [{ product_id: a.id, quantity: 1 }], paid: 50, payment_method: 'Cash' }), /Not enough stock/);
});

test('sales.create aggregates duplicate items and supports fractional quantities', (t) => {
  const { db } = setup(t);
  const p = addProduct(db, { name: 'Loose Sugar', unit: 'kg', sale_price: 80, purchase_price: 70, stock: 0.5 });
  const s = db.createSale({
    items: [{ product_id: p.id, quantity: 0.1 }, { product_id: p.id, quantity: 0.2 }],
    discount: 4, paid: 20, payment_method: 'Cash',
  });
  assert.equal(s.items.length, 1);
  assert.equal(s.items[0].quantity, 0.3);
  assert.equal(s.sale.subtotal, 24);
  assert.equal(s.sale.total, 20);
  assert.equal(s.sale.due_amount, 0);
  assert.equal(db.getProduct(p.id).stock, 0.2);
});

test('sales.list filters, totals and sales.void stock/due restoration', (t) => {
  const { db } = setup(t);
  const p = addProduct(db, { name: 'Soap', sale_price: 40, purchase_price: 30, stock: 10 });
  const cust = addCustomer(db, { name: 'Nasrin', phone: '01922222222' });
  const s1 = db.createSale({ customer_id: cust.id, items: [{ product_id: p.id, quantity: 2 }], paid: 50, payment_method: 'Cash' }); // total 80, due 30
  const s2 = db.createSale({ items: [{ product_id: p.id, quantity: 1 }], paid: 40, payment_method: 'bKash' }); // paid
  const s3 = db.createSale({ customer_id: cust.id, items: [{ product_id: p.id, quantity: 3 }], paid: 0, payment_method: 'Due' }); // total 120, due 120
  assert.equal(db.getProduct(p.id).stock, 4);

  const all = db.listSales({ range: 'all' });
  assert.equal(all.items.length, 3);
  assert.deepEqual(all.items.map((x) => x.id), [s3.sale.id, s2.sale.id, s1.sale.id]); // newest first
  assert.deepEqual(all.totals, { count: 3, total: 240, paid: 90, due: 150, voided: 0 });
  const row = all.items.find((x) => x.id === s1.sale.id);
  assert.equal(row.customer_name, 'Nasrin');
  assert.equal(row.customer_phone, '01922222222');
  assert.equal(row.items_count, 1);
  assert.equal(row.total_qty, 2);
  assert.equal(row.discount, 0);

  // filters
  assert.equal(db.listSales({ range: 'today' }).items.length, 3);
  assert.deepEqual(db.listSales({ status: 'paid' }).items.map((x) => x.id), [s2.sale.id]);
  assert.deepEqual(db.listSales({ status: 'due' }).items.map((x) => x.id).sort(), [s1.sale.id, s3.sale.id].sort());
  assert.equal(db.listSales({ status: 'void' }).items.length, 0);
  assert.deepEqual(db.listSales({ search: 'nasrin' }).items.map((x) => x.id).sort(), [s1.sale.id, s3.sale.id].sort());
  assert.deepEqual(db.listSales({ search: s2.sale.invoice_no }).items.map((x) => x.id), [s2.sale.id]);
  assert.equal(db.listSales({ search: '%' }).items.length, 0);

  // void s1: stock restored, due removed from customer, totals exclude it
  assert.deepEqual(db.voidSale({ id: s1.sale.id }), { id: s1.sale.id, status: 'void' });
  assert.equal(db.getProduct(p.id).stock, 6);
  const voided = db.getSale({ id: s1.sale.id });
  assert.equal(voided.sale.status, 'void');
  assert.ok(voided.sale.voided_at);
  const vm = db.all("SELECT * FROM stock_movements WHERE type = 'sale_void'");
  assert.equal(vm.length, 1);
  assert.equal(vm[0].change, 2);
  assert.equal(vm[0].reference_id, s1.sale.id);
  assert.equal(db.listCustomers().items.find((c) => c.id === cust.id).due, 120);
  assert.throws(() => db.voidSale({ id: s1.sale.id }), /already been voided/);
  assert.throws(() => db.voidSale({ id: 99999 }), /Sale not found/);

  const after = db.listSales({});
  assert.deepEqual(after.totals, { count: 3, total: 160, paid: 40, due: 120, voided: 1 });
  assert.deepEqual(db.listSales({ status: 'void' }).items.map((x) => x.id), [s1.sale.id]);
  assert.deepEqual(db.listSales({ status: 'void' }).totals, { count: 1, total: 0, paid: 0, due: 0, voided: 1 });
  assert.deepEqual(db.listSales({ status: 'due' }).items.map((x) => x.id), [s3.sale.id]);
});

/* ============================ customers ============================ */

test('customers: save, payments, archive rules and ledger', (t) => {
  const { db } = setup(t);
  const p = addProduct(db, { name: 'Rice 5kg', sale_price: 100, purchase_price: 80, stock: 20 });
  const c = db.saveCustomer({ name: 'Karim Uddin', phone: '01712345678', address: 'Mirpur', opening_due: 50 });
  assert.equal(c.due, 50);
  assert.equal(c.opening_due, 50);
  assert.equal(c.is_active, 1);
  assert.equal(db.listCustomers().summary.total_active, 1);
  assert.equal(db.listCustomers().summary.with_due, 1);
  assert.equal(db.listCustomers().summary.total_due, 50);
  assert.equal(db.listCustomers().summary.new_this_month, 1);
  assert.equal(db.saveCustomer({ id: c.id, name: 'Karim Uddin', phone: '01799999999', address: 'Dhanmondi', opening_due: 50 }).phone, '01799999999');
  assert.throws(() => db.saveCustomer({ name: '  ' }), /required/i);
  assert.throws(() => db.saveCustomer({ name: 'Neg', opening_due: -5 }), /Opening due cannot be negative/);
  assert.throws(() => db.saveCustomer({ id: 9999, name: 'Ghost' }), /Customer not found/);

  const sale = db.createSale({ customer_id: c.id, items: [{ product_id: p.id, quantity: 2 }], paid: 40, payment_method: 'Cash' }); // total 200, due 160
  assert.equal(sale.sale.due_amount, 160);
  assert.equal(db.listCustomers().items.find((x) => x.id === c.id).due, 210);

  const pay1 = db.receivePayment({ customer_id: c.id, amount: 60, method: 'bKash', note: 'partial' });
  assert.equal(pay1.due, 150);
  assert.equal(db.listCustomers().items.find((x) => x.id === c.id).due, 150);
  assert.throws(() => db.receivePayment({ customer_id: c.id, amount: 150.01, method: 'Cash' }), /cannot be more than the outstanding due/);
  assert.throws(() => db.receivePayment({ customer_id: c.id, amount: 0, method: 'Cash' }), /greater than zero/);
  assert.throws(() => db.receivePayment({ customer_id: c.id, amount: -10, method: 'Cash' }), /greater than zero/);
  assert.throws(() => db.receivePayment({ customer_id: c.id, amount: 10, method: '' }), /Payment method is required/);
  assert.throws(() => db.receivePayment({ customer_id: c.id, amount: 10, method: 'Cash', paid_at: 'not-a-date' }), /not valid/);
  assert.throws(() => db.receivePayment({ customer_id: 9999, amount: 10, method: 'Cash' }), /Customer not found/);

  // archive blocked while due > 0.005
  assert.throws(() => db.archiveCustomer({ id: c.id }), /Customer has an outstanding due of ৳ 150\.00\. Collect it before archiving\./);
  assert.equal(db.listCustomers().items.find((x) => x.id === c.id).is_active, 1);

  // ledger: opening 50 → sale debit 160 (running 210) → payment credit 60 (running 150); newest first
  const led = db.customerLedger({ id: c.id });
  assert.equal(led.customer.id, c.id);
  assert.equal(led.customer.due, 150);
  assert.equal(led.customer.total_spent, 200);
  assert.equal(led.customer.orders_count, 1);
  assert.deepEqual(led.entries.map((e) => e.kind), ['payment', 'sale', 'opening']);
  const payE = led.entries[0];
  assert.equal(payE.credit, 60);
  assert.equal(payE.debit, 0);
  assert.equal(payE.due_amount, 150);
  assert.equal(payE.method, 'bKash');
  assert.equal(payE.note, 'partial');
  assert.equal(payE.amount, 60);
  assert.ok(payE.id > 0);
  const saleE = led.entries[1];
  assert.equal(saleE.id, sale.sale.id);
  assert.equal(saleE.ref, sale.sale.invoice_no);
  assert.equal(saleE.debit, 160);
  assert.equal(saleE.credit, 0);
  assert.equal(saleE.amount, 200);
  assert.equal(saleE.paid, 40);
  assert.equal(saleE.total, 200);
  assert.equal(saleE.due_amount, 210);
  assert.match(saleE.description, /2 items/);
  assert.equal(saleE.status, 'completed');
  const openE = led.entries[2];
  assert.equal(openE.kind, 'opening');
  assert.equal(openE.id, null);
  assert.equal(openE.debit, 50);
  assert.equal(openE.due_amount, 50);

  // pay off → archive → restore
  const pay2 = db.receivePayment({ customer_id: c.id, amount: 150, method: 'Cash', paid_at: TODAY });
  assert.equal(pay2.due, 0);
  assert.deepEqual(db.archiveCustomer({ id: c.id }), { id: c.id, is_active: 0 });
  assert.equal(db.listCustomers().items.length, 0);
  assert.equal(db.listCustomers({ filter: 'archived' }).items.length, 1);
  assert.equal(db.listCustomers({ filter: 'due' }).items.length, 0);
  assert.equal(db.listCustomers({ filter: 'clear' }).items.length, 0); // archived excluded from clear
  assert.throws(() => db.receivePayment({ customer_id: c.id, amount: 10, method: 'Cash' }), /archived/);
  assert.deepEqual(db.restoreCustomer({ id: c.id }), { id: c.id, is_active: 1 });
  assert.equal(db.listCustomers().items.length, 1);
  assert.equal(db.listCustomers({ filter: 'clear' }).items.length, 1);
  assert.throws(() => db.receivePayment({ customer_id: c.id, amount: 1, method: 'Cash' }), /no outstanding due/);
});

test('customers: voiding a settled sale yields a negative due (advance) and stays unblocked', (t) => {
  const { db } = setup(t);
  const p = addProduct(db, { name: 'Ghee', sale_price: 500, purchase_price: 400, stock: 5 });
  const c = addCustomer(db, { name: 'Rahima', opening_due: 0 });
  const s = db.createSale({ customer_id: c.id, items: [{ product_id: p.id, quantity: 1 }], paid: 0, payment_method: 'Due' });
  assert.equal(s.sale.due_amount, 500);
  assert.equal(db.receivePayment({ customer_id: c.id, amount: 500, method: 'Cash' }).due, 0);
  db.voidSale({ id: s.sale.id });
  const row = db.listCustomers({ filter: 'clear' }).items.find((x) => x.id === c.id);
  assert.equal(row.due, -500);
  assert.equal(db.listCustomers({ filter: 'due' }).items.length, 0);
  assert.equal(db.listCustomers().summary.total_due, 0);
  // ledger keeps the payment (the voided sale is excluded) so the running due is -500
  const led = db.customerLedger({ id: c.id });
  assert.equal(led.customer.due, -500);
  assert.equal(led.entries.length, 1);
  assert.equal(led.entries[0].kind, 'payment');
  assert.equal(led.entries[0].due_amount, -500);
  // no positive due → archiving is allowed
  assert.deepEqual(db.archiveCustomer({ id: c.id }), { id: c.id, is_active: 0 });
});

/* ============================ purchases & suppliers ============================ */

test('purchases.create updates stock and purchase_price; supplier payable, payments, ledger', (t) => {
  const { db } = setup(t);
  const p1 = addProduct(db, { name: 'Flour', purchase_price: 40, sale_price: 55, stock: 2, unit: 'kg' });
  const p2 = addProduct(db, { name: 'Yeast', purchase_price: 20, sale_price: 30, stock: 1 });
  const sup = addSupplier(db, { name: 'Dhaka Traders', phone: '01755555555', opening_due: 30 });
  const res = db.createPurchase({
    supplier_id: sup.id,
    items: [{ product_id: p1.id, quantity: 10, unit_cost: 45 }, { product_id: p2.id, quantity: 5, unit_cost: 22 }],
    paid: 300, payment_method: 'Cash', note: 'Restock',
  });
  assert.equal(res.purchase.invoice_no, `PUR-${COMPACT}-0001`);
  assert.equal(res.purchase.subtotal, 560);
  assert.equal(res.purchase.total, 560);
  assert.equal(res.purchase.paid, 300);
  assert.equal(res.purchase.due_amount, 260);
  assert.equal(res.purchase.supplier_id, sup.id);
  assert.equal(res.purchase.supplier_name, 'Dhaka Traders');
  assert.equal(res.purchase.supplier_phone, '01755555555');
  assert.equal(res.purchase.status, 'completed');
  assert.equal(res.purchase.items_count, 2);
  assert.equal(res.items.length, 2);
  assert.deepEqual(res.items.map((i) => ({ p: i.product_id, q: i.quantity, c: i.unit_cost, s: i.subtotal })), [
    { p: p1.id, q: 10, c: 45, s: 450 }, { p: p2.id, q: 5, c: 22, s: 110 },
  ]);
  const up1 = db.getProduct(p1.id);
  assert.equal(up1.stock, 12);
  assert.equal(up1.purchase_price, 45);
  assert.equal(up1.sale_price, 55);
  const up2 = db.getProduct(p2.id);
  assert.equal(up2.stock, 6);
  assert.equal(up2.purchase_price, 22);
  const moves = db.all("SELECT * FROM stock_movements WHERE type = 'purchase' ORDER BY id");
  assert.deepEqual(moves.map((m) => [m.product_id, m.change, m.reference_type, m.reference_id]), [
    [p1.id, 10, 'purchase', res.purchase.id], [p2.id, 5, 'purchase', res.purchase.id],
  ]);
  assert.equal(db.listSuppliers().items.find((x) => x.id === sup.id).due, 290); // 30 opening + 260
  assert.equal(db.listSuppliers().items.find((x) => x.id === sup.id).total_spent, 560);
  assert.equal(db.listSuppliers().items.find((x) => x.id === sup.id).orders_count, 1);
  assert.equal(db.listSuppliers().summary.total_due, 290);

  const res2 = db.createPurchase({ supplier_id: sup.id, items: [{ product_id: p2.id, quantity: 1, unit_cost: 23 }], paid: 23, payment_method: 'Cash' });
  assert.equal(res2.purchase.invoice_no, `PUR-${COMPACT}-0002`);
  assert.equal(res2.purchase.due_amount, 0);
  assert.equal(db.getProduct(p2.id).stock, 7);
  assert.equal(db.getProduct(p2.id).purchase_price, 23);
  assert.equal(db.getPurchase({ id: res2.purchase.id }).items[0].unit_cost, 23);

  const pay = db.paySupplier({ supplier_id: sup.id, amount: 90, method: 'Bank', note: 'partial' });
  assert.equal(pay.due, 200);
  assert.throws(() => db.paySupplier({ supplier_id: sup.id, amount: 200.01, method: 'Cash' }), /cannot be more than the outstanding payable/);
  assert.throws(() => db.paySupplier({ supplier_id: sup.id, amount: 0, method: 'Cash' }), /greater than zero/);
  assert.throws(() => db.paySupplier({ supplier_id: sup.id, amount: 10, method: '   ' }), /Payment method is required/);
  assert.throws(() => db.archiveSupplier({ id: sup.id }), /Supplier has an outstanding payable of ৳ 200\.00/);

  const led = db.supplierLedger({ id: sup.id });
  assert.equal(led.supplier.due, 200);
  assert.deepEqual(led.entries.map((e) => e.kind), ['payment', 'purchase', 'purchase', 'opening']);
  assert.equal(led.entries[0].credit, 90);
  assert.equal(led.entries[0].due_amount, 200);
  assert.equal(led.entries[0].method, 'Bank');
  assert.equal(led.entries[1].debit, 0);
  assert.equal(led.entries[1].due_amount, 290);
  assert.equal(led.entries[2].debit, 260);
  assert.equal(led.entries[2].due_amount, 290);
  assert.equal(led.entries[3].kind, 'opening');
  assert.equal(led.entries[3].due_amount, 30);

  assert.equal(db.paySupplier({ supplier_id: sup.id, amount: 200, method: 'Cash' }).due, 0);
  assert.deepEqual(db.archiveSupplier({ id: sup.id }), { id: sup.id, is_active: 0 });
  assert.throws(() => db.paySupplier({ supplier_id: sup.id, amount: 1, method: 'Cash' }), /archived/);
  assert.throws(() => db.listPurchases().items.length && db.createPurchase({ supplier_id: sup.id, items: [{ product_id: p1.id, quantity: 1, unit_cost: 1 }], paid: 1, payment_method: 'Cash' }), /archived/);
  assert.deepEqual(db.restoreSupplier({ id: sup.id }), { id: sup.id, is_active: 1 });

  const list = db.listPurchases({ search: 'dhaka' });
  assert.equal(list.items.length, 2);
  assert.deepEqual(list.totals, { count: 2, total: 583, paid: 323, due: 260, voided: 0 });
  assert.equal(list.items[0].items_count, 1);
  assert.equal(list.items[1].total_qty, 15);
  assert.equal(list.items[0].purchased_at.slice(0, 10), TODAY);
  assert.equal(db.listPurchases({ status: 'due' }).items.length, 1);
});

test('purchases.create validation errors', (t) => {
  const { db } = setup(t);
  const p = addProduct(db, { name: 'Salt', stock: 1 });
  const sup = addSupplier(db, { name: 'S' });
  const archSup = addSupplier(db, { name: 'Old' });
  db.archiveSupplier({ id: archSup.id });
  const archP = addProduct(db, { name: 'OldP' });
  db.archiveProduct({ id: archP.id });
  assert.throws(() => db.createPurchase({ items: [{ product_id: p.id, quantity: 1, unit_cost: 5 }], paid: 0, payment_method: 'Cash' }), /not found/i);
  assert.throws(() => db.createPurchase({ supplier_id: 9999, items: [{ product_id: p.id, quantity: 1, unit_cost: 5 }], paid: 0, payment_method: 'Cash' }), /not found/i);
  assert.throws(() => db.createPurchase({ supplier_id: archSup.id, items: [{ product_id: p.id, quantity: 1, unit_cost: 5 }], paid: 0, payment_method: 'Cash' }), /archived/);
  assert.throws(() => db.createPurchase({ supplier_id: sup.id, items: [], paid: 0, payment_method: 'Cash' }), /at least one product/i);
  assert.throws(() => db.createPurchase({ supplier_id: sup.id, items: [{ product_id: p.id, quantity: 0, unit_cost: 5 }], paid: 0, payment_method: 'Cash' }), /greater than zero/);
  assert.throws(() => db.createPurchase({ supplier_id: sup.id, items: [{ product_id: p.id, quantity: 1, unit_cost: -1 }], paid: 0, payment_method: 'Cash' }), /Unit cost cannot be negative/);
  assert.throws(() => db.createPurchase({ supplier_id: sup.id, items: [{ product_id: p.id, quantity: 1, unit_cost: 5 }], paid: 6, payment_method: 'Cash' }), /Paid amount cannot be more/);
  assert.throws(() => db.createPurchase({ supplier_id: sup.id, items: [{ product_id: archP.id, quantity: 1, unit_cost: 5 }], paid: 5, payment_method: 'Cash' }), /archived and cannot be purchased/);
  assert.equal(db.listPurchases().items.length, 0);
  assert.equal(db.getProduct(p.id).stock, 1);
});

test('purchases.void is blocked when stock was sold, restores stock otherwise', (t) => {
  const { db } = setup(t);
  const p = addProduct(db, { name: 'Milk Powder', stock: 0, purchase_price: 300, sale_price: 340 });
  const sup = addSupplier(db, { name: 'Block Traders', opening_due: 0 });
  const pu = db.createPurchase({ supplier_id: sup.id, items: [{ product_id: p.id, quantity: 10, unit_cost: 320 }], paid: 0, payment_method: 'Due' });
  assert.equal(pu.purchase.due_amount, 3200);
  assert.equal(db.getProduct(p.id).stock, 10);
  assert.equal(pu.purchase.payment_method, 'Due');
  const sale = db.createSale({ items: [{ product_id: p.id, quantity: 3 }], paid: 1020, payment_method: 'Cash' });
  assert.equal(db.getProduct(p.id).stock, 7);
  assert.throws(() => db.voidPurchase({ id: pu.purchase.id }), /Cannot void this purchase: "Milk Powder" has only 7 pcs in stock/);
  assert.equal(db.getPurchase({ id: pu.purchase.id }).purchase.status, 'completed');
  assert.equal(db.getProduct(p.id).stock, 7);
  assert.equal(db.listSuppliers().items.find((x) => x.id === sup.id).due, 3200);
  // void the sale, then the purchase can be voided
  db.voidSale({ id: sale.sale.id });
  assert.equal(db.getProduct(p.id).stock, 10);
  assert.deepEqual(db.voidPurchase({ id: pu.purchase.id }), { id: pu.purchase.id, status: 'void' });
  assert.equal(db.getProduct(p.id).stock, 0);
  const vm = db.all("SELECT * FROM stock_movements WHERE type = 'purchase_void'");
  assert.equal(vm.length, 1);
  assert.equal(vm[0].change, -10);
  assert.equal(vm[0].reference_id, pu.purchase.id);
  assert.throws(() => db.voidPurchase({ id: pu.purchase.id }), /already been voided/);
  assert.throws(() => db.voidPurchase({ id: 9999 }), /Purchase not found/);
  // void purchase no longer counts toward payable, ledger or summaries
  assert.equal(db.listSuppliers().items.find((x) => x.id === sup.id).due, 0);
  assert.equal(db.supplierLedger({ id: sup.id }).entries.length, 0);
  const list = db.listPurchases({});
  assert.deepEqual(list.totals, { count: 1, total: 0, paid: 0, due: 0, voided: 1 });
  assert.equal(list.items[0].status, 'void');
  assert.deepEqual(db.listPurchases({ status: 'void' }).items.map((x) => x.id), [pu.purchase.id]);
  assert.deepEqual(db.archiveSupplier({ id: sup.id }), { id: sup.id, is_active: 0 });
});

/* ============================ expenses ============================ */

test('expenses: CRUD, validation, filters and summary', (t) => {
  const { db } = setup(t);
  const cur = monthRange(TODAY);
  const prev = prevMonthRange(TODAY);
  const e1 = db.saveExpense({ category: 'Rent', description: 'Shop rent', amount: 1200.5, method: 'Cash', expense_date: TODAY });
  assert.ok(e1.id > 0);
  assert.equal(e1.amount, 1200.5);
  assert.equal(e1.expense_date, TODAY);
  assert.ok(e1.created_at);
  const e2 = db.saveExpense({ category: 'Utilities', description: 'Electric bill', amount: 500, expense_date: TODAY });
  assert.equal(e2.method, 'Cash');
  const e3 = db.saveExpense({ category: 'Transport', description: 'Van fare', amount: 300, method: 'bKash', expense_date: prev.from });

  assert.throws(() => db.saveExpense({ category: 'Rent', description: 'x', amount: 0, expense_date: TODAY }), /greater than zero/);
  assert.throws(() => db.saveExpense({ category: 'Rent', description: 'x', amount: -5, expense_date: TODAY }), /greater than zero/);
  assert.throws(() => db.saveExpense({ category: '', description: 'x', amount: 5, expense_date: TODAY }), /Category is required/);
  assert.throws(() => db.saveExpense({ category: 'Rent', description: ' ', amount: 5, expense_date: TODAY }), /Description is required/);
  assert.throws(() => db.saveExpense({ category: 'Rent', description: 'x', amount: 5, expense_date: '2026-02-30' }), /valid date/);
  assert.throws(() => db.saveExpense({ category: 'Rent', description: 'x', amount: 5, expense_date: '' }), /valid date/);
  assert.throws(() => db.saveExpense({ id: 9999, category: 'Rent', description: 'x', amount: 5, expense_date: TODAY }), /Expense not found/);

  const all = db.listExpenses({});
  assert.equal(all.items.length, 3);
  assert.deepEqual(all.items.map((x) => x.id), [e2.id, e1.id, e3.id]); // date desc, id desc
  assert.equal(all.summary.today, 1700.5);
  assert.equal(all.summary.this_month, 1700.5);
  assert.equal(all.summary.total_filtered, 2000.5);
  assert.equal(all.summary.count_filtered, 3);
  assert.deepEqual(all.summary.by_category, [
    { category: 'Rent', total: 1200.5 }, { category: 'Utilities', total: 500 }, { category: 'Transport', total: 300 },
  ]);

  assert.equal(db.listExpenses({ range: 'today' }).items.length, 2);
  assert.equal(db.listExpenses({ range: 'today' }).summary.total_filtered, 1700.5);
  assert.equal(db.listExpenses({ range: 'this_month' }).items.length, 2);
  assert.deepEqual(db.listExpenses({ range: 'last_month' }).items.map((x) => x.id), [e3.id]);
  assert.equal(db.listExpenses({ range: 'last_month' }).summary.total_filtered, 300);
  assert.equal(db.listExpenses({ range: 'last_month' }).summary.today, 1700.5); // summary.today is global
  const yearItems = db.listExpenses({ range: 'this_year' }).items;
  assert.ok(yearItems.some((x) => x.id === e1.id) && yearItems.some((x) => x.id === e2.id));
  assert.equal(yearItems.some((x) => x.id === e3.id), prev.from.slice(0, 4) === TODAY.slice(0, 4));
  // from/to override range
  assert.equal(db.listExpenses({ range: 'today', from: prev.from, to: TODAY }).items.length, 3);
  assert.equal(db.listExpenses({ range: 'all', from: TODAY, to: TODAY }).items.length, 2);
  assert.deepEqual(db.listExpenses({ category: 'Utilities' }).items.map((x) => x.id), [e2.id]);
  assert.deepEqual(db.listExpenses({ search: 'electric' }).items.map((x) => x.id), [e2.id]);
  assert.deepEqual(db.listExpenses({ search: 'bkash' }).items.map((x) => x.id), [e3.id]);
  assert.equal(db.listExpenses({ category: 'Utilities' }).items[0].category, 'Utilities');
  assert.equal(db.listExpenses({ category: 'Utilities' }).summary.total_filtered, 500);
  assert.equal(db.listExpenses({ category: 'Utilities' }).summary.by_category.length, 1);
  assert.throws(() => db.listExpenses({ from: TODAY, to: addDays(TODAY, -2) }), /Start date must be on or before/);
  assert.throws(() => db.listExpenses({ from: TODAY }), /both From and To/);
  assert.throws(() => db.listExpenses({ from: 'bad', to: TODAY }), /valid date/);

  // edit keeps created_at
  const edited = db.saveExpense({ id: e2.id, category: 'Utilities', description: 'Electric bill (updated)', amount: 600, method: 'Nagad', expense_date: TODAY });
  assert.equal(edited.id, e2.id);
  assert.equal(edited.amount, 600);
  assert.equal(edited.method, 'Nagad');
  assert.equal(edited.created_at, e2.created_at);
  assert.equal(db.listExpenses({}).summary.today, 1800.5);

  // delete
  assert.deepEqual(db.deleteExpense({ id: e3.id }), { id: e3.id });
  assert.equal(db.listExpenses({}).items.length, 2);
  assert.throws(() => db.deleteExpense({ id: e3.id }), /Expense not found/);
  assert.equal(cur.from.slice(0, 7), TODAY.slice(0, 7));
});

/* ============================ dashboard & reports ============================ */

function seedBusiness(db) {
  const custA = db.saveCustomer({ name: 'Karim', phone: '01700000001', opening_due: 100 });
  const custB = db.saveCustomer({ name: 'Rahima', phone: '01700000002' });
  const sup = db.saveSupplier({ name: 'Dhaka Traders', phone: '01800000001' });
  const p1 = addProduct(db, { name: 'Sugar 1kg', purchase_price: 10, sale_price: 20, stock: 50, low_stock_level: 5 });
  const p2 = addProduct(db, { name: 'Ghee 500g', purchase_price: 50, sale_price: 80, stock: 4, low_stock_level: 5 });
  const p3 = addProduct(db, { name: 'Match Box', purchase_price: 5, sale_price: 10, stock: 0, low_stock_level: 3 });
  const s1 = db.createSale({ customer_id: custA.id, items: [{ product_id: p1.id, quantity: 3 }], discount: 5, paid: 20, payment_method: 'Cash' }); // total 55, due 35
  const s2 = db.createSale({ items: [{ product_id: p2.id, quantity: 1 }], paid: 80, payment_method: 'Cash' }); // 80, due 0
  const s3 = db.createSale({ customer_id: custB.id, items: [{ product_id: p1.id, quantity: 2 }], paid: 0, payment_method: 'Due' }); // 40, due 40
  db.receivePayment({ customer_id: custA.id, amount: 20, method: 'Cash' });
  const pu = db.createPurchase({ supplier_id: sup.id, items: [{ product_id: p1.id, quantity: 10, unit_cost: 12 }], paid: 50, payment_method: 'Cash' }); // 120, due 70
  const ex = db.saveExpense({ category: 'Rent', description: 'Shop rent', amount: 25, method: 'Cash', expense_date: TODAY });
  return { custA, custB, sup, p1, p2, p3, s1, s2, s3, pu, ex };
}

test('dashboard.get empty workspace reports onboarding flags', (t) => {
  const { db } = setup(t);
  const d = db.getDashboard({});
  assert.equal(d.period, 'month');
  assert.deepEqual(d.revenue, { total: 0, prevTotal: 0, deltaPct: null, count: 0, avgOrder: 0, cogs: 0, grossProfit: 0, expenses: 0, netProfit: 0 });
  assert.deepEqual(d.isEmpty, { noProducts: true, noSales: true });
  assert.deepEqual(d.topProducts, []);
  assert.deepEqual(d.productTable, []);
  assert.equal(d.recentActivity.length, 0);
  assert.equal(d.trend.length, 7);
  assert.equal(d.customers.duePct, 0);
  assert.equal(d.buckets.reduce((a, b) => a + b.sales, 0), 0);
});

test('dashboard.get reconciles with seeded business data for month, week and year', (t) => {
  const { db } = setup(t);
  const { p1, p2, s1, s2, s3 } = seedBusiness(db);
  const cur = monthRange(TODAY);
  const prev = prevMonthRange(TODAY);

  const d = db.getDashboard({ period: 'month' });
  assert.equal(d.period, 'month');
  assert.equal(d.range.from, cur.from);
  assert.equal(d.range.to, cur.to);
  assert.equal(d.range.prevFrom, prev.from);
  assert.equal(d.range.prevTo, prev.to);
  assert.ok(d.range.label.length > 0);
  assert.deepEqual(d.revenue, { total: 175, prevTotal: 0, deltaPct: null, count: 3, avgOrder: 58.33, cogs: 100, grossProfit: 75, expenses: 25, netProfit: 50 });
  const daysInMonth = Number(cur.to.slice(8, 10));
  assert.equal(d.buckets.length, Math.ceil(daysInMonth / 5));
  assert.equal(d.buckets[0].label, '1–5');
  assert.equal(d.buckets[1].label, '6–10');
  const lastStart = Math.floor((daysInMonth - 1) / 5) * 5 + 1;
  assert.equal(d.buckets[d.buckets.length - 1].label, `${lastStart}–${daysInMonth}`);
  assert.equal(round2(d.buckets.reduce((a, b) => a + b.sales, 0)), 175);
  assert.equal(round2(d.buckets.reduce((a, b) => a + b.collected, 0)), 100);
  assert.equal(round2(d.buckets.reduce((a, b) => a + b.due, 0)), 75);
  assert.equal(round2(d.buckets.reduce((a, b) => a + b.profit, 0)), 75);
  // the chunk containing today carries today's numbers
  const todayDay = Number(TODAY.slice(8, 10));
  const todayBucket = d.buckets[Math.floor((todayDay - 1) / 5)];
  assert.equal(todayBucket.sales, 175);
  assert.equal(todayBucket.profit, 75);

  assert.deepEqual(d.today, { sales: 175, orders: 3, profit: 75 });
  assert.deepEqual(d.customers, { totalActive: 2, newThisPeriod: 2, withDue: 2, clear: 0, duePct: 100, totalDue: 155 });
  assert.equal(d.trend.length, 7);
  assert.equal(d.trend[6].date, TODAY);
  assert.equal(d.trend[6].value, 175);
  assert.ok(d.trend.slice(0, 6).every((x) => x.value === 0));

  assert.equal(d.topProducts.length, 2);
  assert.deepEqual(d.topProducts[0], { product_id: p1.id, name: 'Sugar 1kg', quantity: 5, revenue: 100, sharePct: 55.56 });
  assert.deepEqual(d.topProducts[1], { product_id: p2.id, name: 'Ghee 500g', quantity: 1, revenue: 80, sharePct: 44.44 });

  assert.equal(d.recentActivity.length, 5);
  for (const a of d.recentActivity) {
    assert.ok(['sale', 'payment', 'purchase', 'expense'].includes(a.kind));
    assert.ok(['paid', 'due', 'info', 'expense'].includes(a.tone));
    assert.equal(typeof a.title, 'string');
    assert.equal(typeof a.subtitle, 'string');
  }
  assert.ok(d.recentActivity.some((a) => a.kind === 'expense' && a.amount === 25 && a.tone === 'expense'));
  assert.ok(d.recentActivity.some((a) => a.kind === 'payment' && a.amount === 20 && a.tone === 'info'));
  assert.ok(d.recentActivity.some((a) => a.kind === 'sale' && a.tone === 'due' && a.amount === 55));
  assert.ok(d.recentActivity.some((a) => a.kind === 'purchase' && a.amount === 120));
  const ats = d.recentActivity.map((a) => a.at);
  assert.deepEqual(ats, [...ats].sort().reverse());

  assert.deepEqual(d.productTable.map((p) => [p.name, p.sold_qty, p.stock, p.stock_status]), [
    ['Sugar 1kg', 5, 55, 'ok'], ['Ghee 500g', 1, 3, 'low'], ['Match Box', 0, 0, 'out'],
  ]);
  assert.equal(d.productTable[0].margin_pct, 40);
  assert.equal(d.lowStockCount, 1);
  assert.equal(d.outOfStockCount, 1);
  assert.equal(d.productCount, 3);
  assert.deepEqual(d.isEmpty, { noProducts: false, noSales: false });

  // week: Mon..Sun covering today
  const w = db.getDashboard({ period: 'week' });
  assert.equal(w.period, 'week');
  assert.equal(w.buckets.length, 7);
  assert.deepEqual(w.buckets.map((b) => b.label), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.deepEqual(w.buckets.map((b) => b.weekday), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(dateObj(w.range.from).getDay(), 1);
  assert.equal(w.range.to, addDays(w.range.from, 6));
  assert.equal(w.range.prevTo, addDays(w.range.from, -1));
  assert.equal(w.range.prevFrom, addDays(w.range.from, -7));
  assert.equal(w.revenue.total, 175);
  assert.equal(round2(w.buckets.reduce((a, b) => a + b.sales, 0)), 175);
  const todayIdx = (dateObj(TODAY).getDay() + 6) % 7;
  assert.equal(w.buckets[todayIdx].key, TODAY);
  assert.equal(w.buckets[todayIdx].sales, 175);
  assert.equal(w.revenue.count, 3);

  // year: Jan..Dec
  const y = db.getDashboard({ period: 'year' });
  assert.equal(y.period, 'year');
  assert.equal(y.buckets.length, 12);
  assert.deepEqual(y.buckets.map((b) => b.label), ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  assert.equal(y.range.from, `${TODAY.slice(0, 4)}-01-01`);
  assert.equal(y.range.to, `${TODAY.slice(0, 4)}-12-31`);
  assert.equal(y.revenue.total, 175);
  assert.equal(round2(y.buckets.reduce((a, b) => a + b.sales, 0)), 175);
  assert.equal(y.buckets[Number(TODAY.slice(5, 7)) - 1].sales, 175);

  // moving a sale into the previous month exercises deltaPct and prevTotal
  db.run('UPDATE sales SET sold_at = ? WHERE id = ?', `${prev.from} 12:00:00`, s2.sale.id);
  const d2 = db.getDashboard({ period: 'month' });
  assert.equal(d2.revenue.total, 95);
  assert.equal(d2.revenue.prevTotal, 80);
  assert.equal(d2.revenue.deltaPct, 18.75);
  assert.equal(round2(d2.buckets.reduce((a, b) => a + b.sales, 0)), 95);
  assert.equal(d2.today.sales, 95);
  // voiding the moved sale removes it from prevTotal too
  db.voidSale({ id: s2.sale.id });
  const d3 = db.getDashboard({ period: 'month' });
  assert.equal(d3.revenue.prevTotal, 0);
  assert.equal(d3.revenue.deltaPct, null);
  assert.equal(d3.revenue.total, 95);
  assert.equal(d3.topProducts[0].name, 'Sugar 1kg');
  assert.equal(d3.topProducts[0].sharePct, 100);
  assert.ok(s1.sale.id && s3.sale.id);
});

test('dashboard and reports exclude voided sales from all figures', (t) => {
  const { db } = setup(t);
  const { s1, p1, p2, custA } = seedBusiness(db);
  db.voidSale({ id: s1.sale.id });
  const d = db.getDashboard({ period: 'month' });
  assert.equal(d.revenue.total, 120); // 80 + 40
  assert.equal(d.revenue.count, 2);
  assert.equal(d.revenue.cogs, 70);
  assert.equal(d.revenue.grossProfit, 50);
  assert.equal(d.revenue.expenses, 25);
  assert.equal(d.revenue.netProfit, 25);
  assert.deepEqual(d.customers, { totalActive: 2, newThisPeriod: 2, withDue: 2, clear: 0, duePct: 100, totalDue: 120 }); // A: 100 - 20, B: 40
  assert.equal(d.topProducts.length, 2);
  assert.deepEqual(d.topProducts[0], { product_id: p2.id, name: 'Ghee 500g', quantity: 1, revenue: 80, sharePct: 66.67 });
  assert.deepEqual(d.topProducts[1], { product_id: p1.id, name: 'Sugar 1kg', quantity: 2, revenue: 40, sharePct: 33.33 });
  assert.equal(d.productTable[0].name, 'Sugar 1kg');
  assert.equal(d.productTable.find((x) => x.id === p1.id).sold_qty, 2);

  const r = db.getReport({ from: TODAY, to: TODAY });
  assert.equal(r.summary.sales_total, 120);
  assert.equal(r.summary.sales_count, 2);
  assert.equal(r.summary.cogs, 70);
  assert.equal(r.summary.gross_profit, 50);
  assert.equal(r.summary.net_profit, 25);
  assert.equal(r.summary.discounts, 0);
  assert.equal(r.summary.collected, 80);
  assert.equal(r.summary.credit_sales, 40);
  assert.equal(r.summary.avg_sale, 60);
  assert.deepEqual(r.payment_methods, [{ method: 'Cash', total: 80, count: 1 }, { method: 'Due', total: 40, count: 1 }]);
  assert.deepEqual(r.customer_dues.map((x) => [x.name, x.due]), [['Karim', 80], ['Rahima', 40]]);
  assert.equal(db.listCustomers().items.find((x) => x.id === custA.id).due, 80);
});

test('reports.get computes the full shape from the same data as the UI', (t) => {
  const { db } = setup(t);
  const { custA, custB, sup, p1, p2 } = seedBusiness(db);
  const r = db.getReport({ from: TODAY, to: TODAY });
  assert.deepEqual(r.range, { from: TODAY, to: TODAY, days: 1 });
  assert.deepEqual(r.summary, {
    sales_total: 175, sales_count: 3, cogs: 100, gross_profit: 75, expenses_total: 25, net_profit: 50,
    discounts: 5, collected: 100, credit_sales: 75, avg_sale: 58.33, purchases_total: 120, payments_received: 20,
  });
  assert.equal(r.buckets.length, 1);
  assert.deepEqual(r.buckets[0], { key: TODAY, label: r.buckets[0].label, sales: 175, collected: 100, due: 75, cogs: 100, profit: 75, expenses: 25 });
  assert.deepEqual(r.payment_methods, [{ method: 'Cash', total: 135, count: 2 }, { method: 'Due', total: 40, count: 1 }]);
  assert.deepEqual(r.top_products, [
    { product_id: p1.id, name: 'Sugar 1kg', quantity: 5, revenue: 100, cost: 50, profit: 50 },
    { product_id: p2.id, name: 'Ghee 500g', quantity: 1, revenue: 80, cost: 50, profit: 30 },
  ]);
  assert.deepEqual(r.expense_breakdown, [{ category: 'Rent', total: 25 }]);
  assert.deepEqual(r.customer_dues, [
    { id: custA.id, name: 'Karim', phone: '01700000001', due: 115 },
    { id: custB.id, name: 'Rahima', phone: '01700000002', due: 40 },
  ]);
  assert.deepEqual(r.supplier_dues, [{ id: sup.id, name: 'Dhaka Traders', phone: '01800000001', due: 70 }]);
  assert.deepEqual(r.low_stock, [{ id: p2.id, name: 'Ghee 500g', stock: 3, unit: 'pcs', low_stock_level: 5 }]);
  assert.deepEqual(r.counts, { products: 3, customers: 2, suppliers: 1, low_stock: 1, out_of_stock: 1 });

  // daily buckets when range <= 45 days
  const r7 = db.getReport({ from: addDays(TODAY, -6), to: TODAY });
  assert.equal(r7.range.days, 7);
  assert.equal(r7.buckets.length, 7);
  assert.equal(r7.buckets[0].key, addDays(TODAY, -6));
  assert.equal(r7.buckets[0].sales, 0);
  assert.equal(r7.buckets[6].key, TODAY);
  assert.equal(r7.buckets[6].sales, 175);
  assert.equal(r7.summary.sales_total, 175);

  // monthly buckets when range > 45 days
  const rLong = db.getReport({ from: addDays(TODAY, -400), to: TODAY });
  assert.ok(rLong.buckets.length >= 13);
  assert.ok(rLong.buckets.every((b) => /^\d{4}-\d{2}$/.test(b.key)));
  assert.equal(rLong.buckets[rLong.buckets.length - 1].key, TODAY.slice(0, 7));
  assert.equal(rLong.buckets[rLong.buckets.length - 1].sales, 175);
  assert.ok(rLong.buckets[0].label.length > 0);
  assert.equal(round2(rLong.buckets.reduce((a, b) => a + b.sales, 0)), rLong.summary.sales_total);
  assert.equal(round2(rLong.buckets.reduce((a, b) => a + b.expenses, 0)), 25);

  // a period without activity still returns the full zeroed shape
  const prev = prevMonthRange(TODAY);
  const rPrev = db.getReport({ from: prev.from, to: prev.to });
  assert.equal(rPrev.summary.sales_total, 0);
  assert.equal(rPrev.summary.avg_sale, 0);
  assert.equal(rPrev.summary.gross_profit, 0);
  assert.equal(rPrev.summary.net_profit, 0);
  assert.equal(rPrev.payment_methods.length, 0);
  assert.equal(rPrev.top_products.length, 0);
  assert.equal(rPrev.expense_breakdown.length, 0);
  assert.equal(rPrev.buckets.reduce((a, b) => a + b.sales, 0), 0);
  assert.equal(rPrev.customer_dues.length, 2); // dues are a live snapshot

  // range validation
  assert.throws(() => db.getReport({ from: TODAY, to: addDays(TODAY, -1) }), /Start date must be on or before/);
  assert.throws(() => db.getReport({ from: '2026-13-01', to: TODAY }), /valid date/);
  assert.throws(() => db.getReport({ from: '', to: TODAY }), /valid date/);
  assert.throws(() => db.getReport({ from: TODAY }), /valid date/);
  assert.throws(() => db.getReport({ from: addDays(TODAY, -4000), to: TODAY }), /too long/i);
  assert.throws(() => db.getReport({ from: '2001-02-29', to: TODAY }), /valid date/);
  const yr = yearRange(TODAY);
  assert.equal(db.getReport({ from: yr.from, to: yr.to }).buckets.length, 12);
});

/* ============================ search / notifications ============================ */

test('search.global: active records, LIKE escaping, caps at 4, every group', (t) => {
  const { db } = setup(t);
  const p1 = addProduct(db, { name: 'Sugar 1kg', sku: 'SUG-1', stock: 7 });
  const arch = addProduct(db, { name: 'Sugar Old', sku: 'SUG-OLD' });
  db.archiveProduct({ id: arch.id });
  const special = addProduct(db, { name: '100% Juice', sku: 'J-100', stock: 2 });
  const cust = addCustomer(db, { name: 'Karim Sugar Trader', phone: '0171234' });
  const sup = addSupplier(db, { name: 'Sugar Mills', phone: '0181234' });
  const sale = db.createSale({ customer_id: cust.id, items: [{ product_id: p1.id, quantity: 1 }], paid: 0, payment_method: 'Due' });
  const purchase = db.createPurchase({ supplier_id: sup.id, items: [{ product_id: p1.id, quantity: 5, unit_cost: 12 }], paid: 0, payment_method: 'Due' });
  db.saveExpense({ category: 'Rent', description: 'Sugar shop rent', amount: 100, method: 'Cash', expense_date: TODAY });

  const res = db.searchGlobal({ query: 'sugar' });
  assert.deepEqual(res.products.map((p) => p.id), [p1.id]);
  assert.equal(res.products[0].sale_price, 20);
  assert.equal(res.products[0].stock, 11);
  assert.equal(res.products[0].is_active, 1);
  assert.equal(res.products[0].category_name, null);
  assert.equal(res.customers.length, 1);
  assert.equal(res.customers[0].due, 20);
  assert.equal(res.suppliers.length, 1);
  assert.equal(res.suppliers[0].dueOrPayable, 60);
  assert.equal(res.sales.length, 1);
  assert.equal(res.sales[0].id, sale.sale.id);
  assert.equal(res.sales[0].status, 'completed');
  assert.equal(res.purchases.length, 1);
  assert.equal(res.purchases[0].id, purchase.purchase.id);
  assert.equal(res.expenses.length, 1);
  assert.equal(res.expenses[0].category, 'Rent');

  // LIKE wildcards are matched literally
  const pct = db.searchGlobal({ query: '%' });
  assert.deepEqual(pct.products.map((p) => p.id), [special.id]);
  assert.equal(pct.customers.length, 0);
  assert.equal(pct.sales.length, 0);
  assert.equal(db.searchGlobal({ query: '_' }).products.length, 0);

  // empty query → empty groups
  const empty = { products: [], customers: [], suppliers: [], sales: [], purchases: [], expenses: [] };
  assert.deepEqual(db.searchGlobal({ query: '   ' }), empty);
  assert.deepEqual(db.searchGlobal({}), empty);

  // max 4 per group
  for (let i = 0; i < 6; i += 1) addProduct(db, { name: `Chilli ${i}` });
  assert.equal(db.searchGlobal({ query: 'chilli' }).products.length, 4);

  // invoice search
  const byInv = db.searchGlobal({ query: sale.sale.invoice_no });
  assert.equal(byInv.sales[0].id, sale.sale.id);
  const byPur = db.searchGlobal({ query: purchase.purchase.invoice_no });
  assert.equal(byPur.purchases[0].id, purchase.purchase.id);

  // archived customers and suppliers are excluded
  db.receivePayment({ customer_id: cust.id, amount: 20, method: 'Cash' });
  db.archiveCustomer({ id: cust.id });
  assert.equal(db.searchGlobal({ query: 'karim' }).customers.length, 0);
  assert.equal(db.searchGlobal({ query: 'sugar' }).customers.length, 0);
});

test('notifications.get aggregates low stock, out of stock and dues', (t) => {
  const { db } = setup(t);
  for (let i = 1; i <= 10; i += 1) addProduct(db, { name: `Low ${String(i).padStart(2, '0')}`, stock: i, low_stock_level: 10 });
  addProduct(db, { name: 'Out', stock: 0, low_stock_level: 5 });
  addProduct(db, { name: 'Fine', stock: 50, low_stock_level: 5 });
  const arch = addProduct(db, { name: 'Arch Low', stock: 1, low_stock_level: 5 });
  db.archiveProduct({ id: arch.id });
  const n = db.getNotifications();
  assert.equal(n.lowStock.length, 8);
  assert.deepEqual(n.lowStock.map((x) => x.stock), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(n.lowStockCount, 10);
  assert.equal(n.outOfStockCount, 1);
  assert.equal(n.customersWithDue, 0);
  assert.equal(n.customerDue, 0);
  addCustomer(db, { name: 'C1', opening_due: 50 });
  addCustomer(db, { name: 'C2', opening_due: 0 });
  addSupplier(db, { name: 'S1', opening_due: 80 });
  const n2 = db.getNotifications();
  assert.equal(n2.customersWithDue, 1);
  assert.equal(n2.customerDue, 50);
  assert.equal(n2.suppliersWithDue, 1);
  assert.equal(n2.supplierDue, 80);
});

/* ============================ backups ============================ */

test('backup: quick backup, list collision suffix, restore roundtrip with safety backup', (t) => {
  const { db, root } = setup(t);
  const p1 = addProduct(db, { name: 'Original Product', stock: 5 });
  const b = db.bootstrap();
  const r = db.runQuickBackup();
  assert.ok(fs.existsSync(r.path));
  assert.match(path.basename(r.path), /^hisab-backup-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.db$/);
  assert.equal(path.dirname(r.path), b.meta.backupDir);
  assert.ok(db.validateBackup(r.path).size > 0);
  assert.ok(db.bootstrap().meta.lastBackupAt);
  const list = db.listBackups();
  assert.equal(list.dir, b.meta.backupDir);
  assert.equal(list.files.length, 1);
  assert.equal(list.files[0].name, path.basename(r.path));
  assert.ok(list.files[0].size > 0 && list.files[0].mtime);

  // colliding target gets a suffix instead of overwriting
  const r2 = db.backupTo(path.join(b.meta.backupDir, path.basename(r.path)));
  assert.notEqual(r2.path, r.path);
  assert.match(path.basename(r2.path), /-2\.db$/);

  // modify live data after the backup
  addProduct(db, { name: 'New After Backup' });
  db.saveProduct({ id: p1.id, name: 'Renamed Product', unit: 'pcs', purchase_price: 10, sale_price: 20, low_stock_level: 3 });
  assert.equal(db.listProducts().items.length, 2);

  // restore the original backup
  const out = db.restoreFrom(r.path);
  assert.equal(out.restored, true);
  assert.equal(out.sourceFile, r.path);
  assert.ok(fs.existsSync(out.safetyBackup));
  assert.equal(path.dirname(out.safetyBackup), db.autoBackupDir);
  const after = db.listProducts().items;
  assert.equal(after.length, 1);
  assert.equal(after[0].name, 'Original Product');
  assert.equal(after[0].stock, 5);

  // the safety backup captured the state right before restore
  const safetyDb = new DatabaseSync(out.safetyBackup, { readOnly: true });
  const safetyNames = safetyDb.prepare('SELECT name FROM products ORDER BY name').all().map((x) => x.name);
  safetyDb.close();
  assert.deepEqual(safetyNames, ['New After Backup', 'Renamed Product']);

  // database is fully usable after restore (WAL recreated, writes work)
  const p3 = addProduct(db, { name: 'Post Restore' });
  assert.equal(db.getProduct(p3.id).name, 'Post Restore');
  assert.equal(db.listProducts().items.length, 2);

  // backup folder override + path with apostrophe (VACUUM INTO escaping)
  const customDir = path.join(root, "O'Brien backups");
  db.updateSettings({ backup_dir: customDir });
  assert.equal(db.bootstrap().meta.backupDir, customDir);
  const rCustom = db.runQuickBackup({ now: new Date(2026, 0, 2, 3, 4, 5) });
  assert.equal(path.dirname(rCustom.path), customDir);
  assert.equal(path.basename(rCustom.path), 'hisab-backup-2026-01-02_03-04-05.db');
  assert.equal(db.listBackups().dir, customDir);
  assert.equal(db.listBackups().files.length, 1);
  assert.equal(db.bootstrap().meta.lastBackupAt.slice(0, 4), String(new Date().getFullYear()));
});

test('backup: invalid candidates are rejected and current data stays intact', (t) => {
  const { db, root } = setup(t);
  addProduct(db, { name: 'Keep Me', stock: 3 });
  const junk = path.join(root, 'junk.db');
  fs.writeFileSync(junk, 'this is definitely not a sqlite database file '.repeat(20));
  assert.throws(() => db.validateBackup(junk), /not a valid HISAB backup/);
  assert.throws(() => db.restoreFrom(junk), /not a valid HISAB backup/);

  // valid SQLite file, but missing HISAB tables
  const foreign = path.join(root, 'foreign.db');
  const other = new DatabaseSync(foreign);
  other.exec("CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT); INSERT INTO notes(body) VALUES ('hello');");
  other.close();
  assert.throws(() => db.validateBackup(foreign), /not a HISAB backup/);
  assert.throws(() => db.restoreFrom(foreign), /not a HISAB backup/);

  // corrupted copy of a real backup (header intact, pages destroyed)
  const good = db.runQuickBackup();
  const corrupt = path.join(root, 'corrupt.db');
  const buf = Buffer.from(fs.readFileSync(good.path));
  for (let i = 200; i < Math.min(buf.length, 5000); i += 1) buf[i] = 0x55;
  fs.writeFileSync(corrupt, buf);
  assert.throws(() => db.restoreFrom(corrupt), /integrity check|not a valid HISAB backup/);

  assert.throws(() => db.restoreFrom(path.join(root, 'does-not-exist.db')), /could not be found/);
  assert.throws(() => db.restoreFrom(db.dbPath), /current database/);
  assert.throws(() => db.validateBackup(''), /No backup file/);

  // original data still intact and usable
  assert.deepEqual(db.listProducts().items.map((p) => p.name), ['Keep Me']);
  const p2 = addProduct(db, { name: 'Still Works' });
  assert.equal(db.getProduct(p2.id).name, 'Still Works');
  assert.equal(db.listProducts().items.length, 2);
});

test('backup: auto backup runs at most once per 20h and keeps newest 7', (t) => {
  const { db } = setup(t);
  addProduct(db, { name: 'Auto' });
  const first = db.autoBackupIfDue();
  assert.ok(first && fs.existsSync(first));
  assert.match(path.basename(first), /^hisab-auto-.*\.db$/);
  assert.equal(path.dirname(first), db.autoBackupDir);
  assert.equal(fs.readdirSync(db.autoBackupDir).filter((f) => f.endsWith('.db')).length, 1);
  // within 20h → skipped
  assert.equal(db.autoBackupIfDue({ now: new Date(Date.now() + 19 * 3600 * 1000) }), null);
  assert.equal(db.autoBackupIfDue({ now: new Date(Date.now() + 5 * 3600 * 1000) }), null);
  // after 20h → new backup
  const second = db.autoBackupIfDue({ now: new Date(Date.now() + 21 * 3600 * 1000) });
  assert.ok(second && second !== first);
  assert.equal(fs.readdirSync(db.autoBackupDir).filter((f) => f.endsWith('.db')).length, 2);
  // forced backups prune to the newest 7
  for (let i = 0; i < 9; i += 1) {
    const p = db.autoBackupIfDue({ force: true, now: new Date(Date.now() + (30 + i) * 60 * 1000) });
    assert.ok(p);
  }
  const files = fs.readdirSync(db.autoBackupDir).filter((f) => f.endsWith('.db'));
  assert.equal(files.length, 7);
  const listed = db.listBackups(db.autoBackupDir);
  assert.equal(listed.files.length, 7);
  // every remaining auto backup is a valid HISAB backup
  for (const f of listed.files) assert.ok(db.validateBackup(f.path).size > 0);
});

