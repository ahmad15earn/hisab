'use strict';

/**
 * HISAB data layer — pure Node (no Electron imports so `node --test` can run it).
 *
 * Interface: `new HisabDB({ dataDir, dbPath?, documentsDir? })`, then call the
 * public methods (camelCase mirrors of the IPC methods in docs/CONTRACT.md).
 * Business errors are thrown as UserError with human-friendly messages.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const U = require('./util');
const { buildReport } = require('./reports');
const { fail, round2, round6 } = U;

const DEFAULT_SETTINGS = {
  shop_name: 'আমার দোকান',
  shop_address: '',
  shop_phone: '',
  owner_name: '',
  invoice_prefix: 'INV',
  language: 'en',
  low_stock_threshold: '5',
  backup_dir: '',
};
const ALLOWED_SETTINGS = new Set(Object.keys(DEFAULT_SETTINGS));
const DEFAULT_CATEGORIES = ['Grocery', 'Beverages', 'Dairy', 'Snacks', 'Household', 'Personal Care', 'Stationery', 'Other'];

const REQUIRED_TABLES = [
  'settings', 'categories', 'products', 'customers', 'suppliers', 'sales', 'sale_items',
  'purchases', 'purchase_items', 'customer_payments', 'supplier_payments', 'expenses', 'stock_movements',
];

const SCHEMA_VERSION = 1;
const AUTO_BACKUP_INTERVAL_MS = 20 * 60 * 60 * 1000;
const AUTO_BACKUP_KEEP = 7;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sku TEXT UNIQUE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  unit TEXT NOT NULL DEFAULT 'pcs',
  purchase_price REAL NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
  sale_price REAL NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
  stock REAL NOT NULL DEFAULT 0 CHECK (stock >= 0),
  low_stock_level REAL NOT NULL DEFAULT 5 CHECK (low_stock_level >= 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  opening_due REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  opening_due REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no TEXT NOT NULL UNIQUE,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  paid REAL NOT NULL DEFAULT 0,
  due_amount REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'Cash',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'completed',
  sold_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  voided_at TEXT
);
CREATE TABLE IF NOT EXISTS sale_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL,
  product_name TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL DEFAULT 'pcs',
  unit_price REAL NOT NULL,
  purchase_price REAL NOT NULL DEFAULT 0,
  subtotal REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no TEXT NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  subtotal REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  paid REAL NOT NULL DEFAULT 0,
  due_amount REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'Cash',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'completed',
  purchased_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  voided_at TEXT
);
CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL,
  product_name TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL DEFAULT 'pcs',
  unit_cost REAL NOT NULL,
  subtotal REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS customer_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT 'Cash',
  note TEXT NOT NULL DEFAULT '',
  paid_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS supplier_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT 'Cash',
  note TEXT NOT NULL DEFAULT '',
  paid_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT 'Cash',
  expense_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  change REAL NOT NULL,
  type TEXT NOT NULL,
  reference_type TEXT,
  reference_id INTEGER,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_active ON products(is_active);
CREATE INDEX IF NOT EXISTS idx_sales_sold_at ON sales(sold_at);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items(product_id);
CREATE INDEX IF NOT EXISTS idx_purchases_purchased_at ON purchases(purchased_at);
CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(purchase_id);
CREATE INDEX IF NOT EXISTS idx_customer_payments_customer ON customer_payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_payments_paid_at ON customer_payments(paid_at);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier ON supplier_payments(supplier_id);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_paid_at ON supplier_payments(paid_at);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id);
`;

// Contract formula: opening due + unpaid balance of completed sales - payments received.
// Voided sales drop out of both sides; an overpayment (e.g. paying off a sale that is
// later voided) naturally leaves a negative due, which the UI shows as Advance.
const CUSTOMER_DUE_SQL = `(c.opening_due
  + COALESCE((SELECT SUM(s.due_amount) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0)
  - COALESCE((SELECT SUM(p.amount) FROM customer_payments p WHERE p.customer_id = c.id), 0))`;

const SUPPLIER_DUE_SQL = `(sp.opening_due
  + COALESCE((SELECT SUM(pu.due_amount) FROM purchases pu WHERE pu.supplier_id = sp.id AND pu.status = 'completed'), 0)
  - COALESCE((SELECT SUM(pp.amount) FROM supplier_payments pp WHERE pp.supplier_id = sp.id), 0))`;

const PRODUCT_SELECT = `
SELECT p.id, p.name, p.sku, p.category_id, c.name AS category_name, p.unit, p.purchase_price, p.sale_price,
       p.stock, p.low_stock_level, p.is_active, p.created_at, p.updated_at,
       COALESCE((SELECT SUM(si.quantity) FROM sale_items si JOIN sales s ON s.id = si.sale_id
                 WHERE si.product_id = p.id AND s.status = 'completed'), 0) AS sold_qty
FROM products p LEFT JOIN categories c ON c.id = p.category_id`;

const CUSTOMER_SELECT = `
SELECT c.id, c.name, c.phone, c.address, c.opening_due, c.is_active, c.created_at, c.updated_at,
       ${CUSTOMER_DUE_SQL} AS due,
       COALESCE((SELECT SUM(s.total) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0) AS total_spent,
       (SELECT COUNT(*) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed') AS orders_count,
       (SELECT MAX(s.sold_at) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed') AS last_purchase
FROM customers c`;

const SUPPLIER_SELECT = `
SELECT sp.id, sp.name, sp.phone, sp.address, sp.opening_due, sp.is_active, sp.created_at, sp.updated_at,
       ${SUPPLIER_DUE_SQL} AS due,
       COALESCE((SELECT SUM(pu.total) FROM purchases pu WHERE pu.supplier_id = sp.id AND pu.status = 'completed'), 0) AS total_spent,
       (SELECT COUNT(*) FROM purchases pu WHERE pu.supplier_id = sp.id AND pu.status = 'completed') AS orders_count,
       (SELECT MAX(pu.purchased_at) FROM purchases pu WHERE pu.supplier_id = sp.id AND pu.status = 'completed') AS last_purchase
FROM suppliers sp`;

function quoteSqlString(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

function stockStatusOf(isActive, stock, low) {
  if (!isActive) return 'archived';
  if (stock <= 0) return 'out';
  if (stock <= low) return 'low';
  return 'ok';
}

function blankToEmpty(v) {
  return v === undefined || v === null ? '' : String(v).trim();
}

function textField(v, label, { required = false, max = 200 } = {}) {
  const s = blankToEmpty(v);
  if (required && !s) fail(`${label} is required.`);
  if (s.length > max) fail(`${label} is too long (max ${max} characters).`);
  return s;
}

class HisabDB {
  constructor(options = {}) {
    const { dataDir, dbPath, documentsDir } = options;
    if (!dataDir && !dbPath) throw new Error('HisabDB requires a dataDir or dbPath');
    this.dbPath = dbPath ? path.resolve(dbPath) : path.join(path.resolve(dataDir), 'data', 'hisab.db');
    this.dataDir = dataDir ? path.resolve(dataDir) : path.dirname(path.dirname(this.dbPath));
    this.documentsDir = documentsDir ? path.resolve(documentsDir) : path.join(os.homedir(), 'Documents');
    this.autoBackupDir = path.join(this.dataDir, 'auto-backups');
    this.conn = null;
    this._inTx = false;
    this._open();
    this._migrate();
    this._ensureDefaults();
  }

  /* ============================ lifecycle ============================ */

  _open() {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    const conn = new DatabaseSync(this.dbPath);
    conn.exec('PRAGMA busy_timeout = 5000');
    conn.exec('PRAGMA journal_mode = WAL');
    conn.exec('PRAGMA synchronous = FULL');
    conn.exec('PRAGMA foreign_keys = ON');
    this.conn = conn;
  }

  _migrate() {
    this.conn.exec(SCHEMA_SQL);
    this.conn.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }

  _ensureDefaults() {
    const now = U.localDateTimeStr();
    this._tx(() => {
      for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        this.run('INSERT OR IGNORE INTO settings(key, value) VALUES(?, ?)', k, String(v));
      }
      for (const name of DEFAULT_CATEGORIES) {
        this.run('INSERT OR IGNORE INTO categories(name, created_at) VALUES(?, ?)', name, now);
      }
      // Repair missing SKU uniqueness index? none needed — UNIQUE in schema.
    });
  }

  /** Close the connection (checkpoints WAL). Safe to call multiple times. */
  close() {
    if (!this.conn) return;
    try { this.conn.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (_e) { /* ignore */ }
    try { this.conn.close(); } catch (_e) { /* ignore */ }
    this.conn = null;
  }

  reopen() {
    if (this.conn) return;
    this._open();
    this._migrate();
    this._ensureDefaults();
  }

  _tx(fn) {
    if (this._inTx) return fn();
    this.conn.exec('BEGIN IMMEDIATE');
    this._inTx = true;
    try {
      const result = fn();
      this.conn.exec('COMMIT');
      return result;
    } catch (err) {
      try { this.conn.exec('ROLLBACK'); } catch (_e) { /* ignore */ }
      throw err;
    } finally {
      this._inTx = false;
    }
  }

  all(sql, ...params) {
    return this.conn.prepare(sql).all(...params);
  }

  get(sql, ...params) {
    return this.conn.prepare(sql).get(...params);
  }

  run(sql, ...params) {
    return this.conn.prepare(sql).run(...params);
  }

  /* ============================ settings ============================ */

  getSettings() {
    const out = { ...DEFAULT_SETTINGS };
    for (const row of this.all('SELECT key, value FROM settings')) {
      out[row.key] = row.value;
    }
    return out;
  }

  _shopInfo() {
    const s = this.getSettings();
    return {
      shop_name: s.shop_name || DEFAULT_SETTINGS.shop_name,
      shop_address: s.shop_address || '',
      shop_phone: s.shop_phone || '',
      owner_name: s.owner_name || '',
      language: s.language === 'bn' ? 'bn' : 'en',
    };
  }

  updateSettings(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) fail('Invalid settings.');
    const clean = {};
    for (const [k, v] of Object.entries(patch)) {
      if (!ALLOWED_SETTINGS.has(k)) continue; // whitelist only
      if (k === 'language') {
        const lang = String(v ?? '').trim().toLowerCase();
        if (!['en', 'bn'].includes(lang)) fail('Language must be English (en) or Bangla (bn).');
        clean.language = lang;
      } else if (k === 'low_stock_threshold') {
        const n = U.num(v, 'Low stock threshold');
        if (n < 0) fail('Low stock threshold cannot be negative.');
        clean.low_stock_threshold = String(round6(n));
      } else if (k === 'invoice_prefix') {
        const s = String(v ?? '').trim();
        if (!s) fail('Invoice prefix cannot be empty.');
        if (s.length > 20) fail('Invoice prefix is too long (max 20 characters).');
        clean.invoice_prefix = s;
      } else if (k === 'shop_name') {
        const s = String(v ?? '').trim();
        if (!s) fail('Shop name cannot be empty.');
        if (s.length > 120) fail('Shop name is too long (max 120 characters).');
        clean.shop_name = s;
      } else {
        clean[k] = String(v ?? '').trim().slice(0, 500);
      }
    }
    if (Object.keys(clean).length) {
      this._tx(() => {
        for (const [k, v] of Object.entries(clean)) {
          this.run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
        }
      });
    }
    return this.getSettings();
  }

  /* ============================ paths / backups helpers ============================ */

  defaultBackupDir() {
    return path.join(this.documentsDir, 'HISAB Backups');
  }

  resolvedBackupDir(settings = null) {
    const s = settings || this.getSettings();
    const custom = (s.backup_dir || '').trim();
    return custom || this.defaultBackupDir();
  }

  _listDbFiles(dir) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch (_e) {
      return [];
    }
    const out = [];
    for (const name of names) {
      if (!/\.db$/i.test(name)) continue;
      try {
        const st = fs.statSync(path.join(dir, name));
        if (st.isFile()) out.push({ name, path: path.join(dir, name), size: st.size, mtimeMs: st.mtimeMs });
      } catch (_e) { /* skip */ }
    }
    return out;
  }

  lastBackupAt() {
    const files = this._listDbFiles(this.resolvedBackupDir());
    if (!files.length) return null;
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return U.localDateTimeStr(new Date(files[0].mtimeMs));
  }

  listBackups(dir = null) {
    const target = dir || this.resolvedBackupDir();
    const files = this._listDbFiles(target)
      .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name))
      .slice(0, 20)
      .map((f) => ({ name: f.name, path: f.path, size: f.size, mtime: U.localDateTimeStr(new Date(f.mtimeMs)) }));
    return { dir: target, files };
  }

  bootstrap({ version = '1.0.0' } = {}) {
    return {
      settings: this.getSettings(),
      categories: this.listCategories(),
      meta: {
        version,
        dbPath: this.dbPath,
        dataDir: this.dataDir,
        backupDir: this.resolvedBackupDir(),
        lastBackupAt: this.lastBackupAt(),
        autoBackupDir: this.autoBackupDir,
      },
    };
  }

  /* ============================ categories ============================ */

  listCategories() {
    return this.all(
      `SELECT c.id, c.name,
              COALESCE((SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_active = 1), 0) AS product_count
       FROM categories c ORDER BY c.name COLLATE NOCASE ASC, c.id ASC`
    ).map((r) => ({ id: r.id, name: r.name, product_count: Number(r.product_count) }));
  }

  createCategory(payload = {}) {
    const name = textField(payload.name, 'Category name', { required: true, max: 60 });
    const existing = this.get('SELECT id FROM categories WHERE name = ? COLLATE NOCASE', name);
    if (existing) fail(`A category named "${name}" already exists.`);
    const res = this.run('INSERT INTO categories(name, created_at) VALUES(?, ?)', name, U.localDateTimeStr());
    return { id: Number(res.lastInsertRowid), name };
  }

  /* ============================ products ============================ */

  _mapProduct(r) {
    const stock = round6(r.stock);
    const low = round6(r.low_stock_level);
    const active = r.is_active ? 1 : 0;
    return {
      id: r.id,
      name: r.name,
      sku: r.sku ?? null,
      category_id: r.category_id ?? null,
      category_name: r.category_name ?? null,
      unit: r.unit,
      purchase_price: round2(r.purchase_price),
      sale_price: round2(r.sale_price),
      stock,
      low_stock_level: low,
      is_active: active,
      profit_margin: round2(r.sale_price - r.purchase_price),
      stock_status: stockStatusOf(active, stock, low),
      sold_qty: round6(r.sold_qty || 0),
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  }

  _productRow(id) {
    const row = this.get(`${PRODUCT_SELECT} WHERE p.id = ?`, id);
    if (!row) fail('Product not found.');
    return this._mapProduct(row);
  }

  _addMovement(productId, change, type, refType, refId, note, at) {
    this.run(
      'INSERT INTO stock_movements(product_id, change, type, reference_type, reference_id, note, created_at) VALUES(?,?,?,?,?,?,?)',
      productId, change, type, refType ?? null, refId ?? null, note ?? '', at
    );
  }

  listProducts(filters = {}) {
    const f = filters && typeof filters === 'object' ? filters : {};
    const filter = ['all', 'low', 'out', 'archived'].includes(f.stock_filter) ? f.stock_filter : 'all';
    const where = [];
    const params = [];
    if (filter === 'all') where.push('p.is_active = 1');
    else if (filter === 'low') where.push('p.is_active = 1 AND p.stock > 0 AND p.stock <= p.low_stock_level');
    else if (filter === 'out') where.push('p.is_active = 1 AND p.stock <= 0');
    else if (filter === 'archived') where.push('p.is_active = 0');
    if (!U.isBlank(f.category_id)) {
      const cid = Number(f.category_id);
      if (Number.isInteger(cid)) { where.push('p.category_id = ?'); params.push(cid); }
    }
    const q = blankToEmpty(f.search);
    if (q) {
      const like = U.likePattern(q);
      where.push("(p.name LIKE ? ESCAPE '\\' OR COALESCE(p.sku, '') LIKE ? ESCAPE '\\' OR COALESCE(c.name, '') LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    const sql = `${PRODUCT_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY p.name COLLATE NOCASE ASC, p.id ASC`;
    const items = this.all(sql, ...params).map((r) => this._mapProduct(r));

    const summary = {
      total_active: 0, total_archived: 0, low_stock: 0, out_of_stock: 0, stock_cost_value: 0, stock_retail_value: 0,
    };
    let costVal = 0;
    let retailVal = 0;
    for (const p of this.all('SELECT is_active, stock, low_stock_level, purchase_price, sale_price FROM products')) {
      const stock = round6(p.stock);
      if (p.is_active) {
        summary.total_active += 1;
        if (stock <= 0) summary.out_of_stock += 1;
        else if (stock <= p.low_stock_level) summary.low_stock += 1;
        costVal += stock * p.purchase_price;
        retailVal += stock * p.sale_price;
      } else {
        summary.total_archived += 1;
      }
    }
    summary.stock_cost_value = round2(costVal);
    summary.stock_retail_value = round2(retailVal);
    return { items, summary };
  }

  getProduct(id) {
    return this._productRow(U.toId(id, 'Product'));
  }

  saveProduct(payload = {}) {
    if (!payload || typeof payload !== 'object') fail('Invalid product data.');
    const name = textField(payload.name, 'Product name', { required: true, max: 120 });
    const skuRaw = blankToEmpty(payload.sku);
    const sku = skuRaw || null;
    if (sku && sku.length > 60) fail('SKU is too long (max 60 characters).');
    let categoryId = null;
    if (!U.isBlank(payload.category_id)) {
      categoryId = Number(payload.category_id);
      if (!Number.isInteger(categoryId)) fail('Selected category was not found.');
      const cat = this.get('SELECT id FROM categories WHERE id = ?', categoryId);
      if (!cat) fail('Selected category was not found.');
    }
    const unit = textField(payload.unit, 'Unit', { required: true, max: 20 });
    const purchasePrice = U.num(payload.purchase_price, 'Purchase price');
    if (purchasePrice < 0) fail('Purchase price cannot be negative.');
    const salePrice = U.num(payload.sale_price, 'Sale price');
    if (salePrice < 0) fail('Sale price cannot be negative.');
    const lowStock = U.num(payload.low_stock_level, 'Low stock level');
    if (lowStock < 0) fail('Low stock level cannot be negative.');

    const editId = U.isBlank(payload.id) ? null : U.toId(payload.id, 'Product');
    if (editId !== null) {
      const existing = this.get('SELECT id FROM products WHERE id = ?', editId);
      if (!existing) fail('Product not found.');
    }
    if (sku) {
      const dup = editId !== null
        ? this.get('SELECT id FROM products WHERE sku = ? COLLATE NOCASE AND id <> ?', sku, editId)
        : this.get('SELECT id FROM products WHERE sku = ? COLLATE NOCASE', sku);
      if (dup) fail(`SKU "${sku}" is already used by another product.`);
    }

    const now = U.localDateTimeStr();
    let productId;
    if (editId !== null) {
      productId = editId;
      this._tx(() => {
        this.run(
          `UPDATE products SET name = ?, sku = ?, category_id = ?, unit = ?, purchase_price = ?, sale_price = ?,
                  low_stock_level = ?, updated_at = ? WHERE id = ?`,
          name, sku, categoryId, unit, round2(purchasePrice), round2(salePrice), round6(lowStock), now, editId
        );
      });
    } else {
      const stock = U.num(payload.stock, 'Opening stock', 0);
      if (stock < 0) fail('Opening stock cannot be negative.');
      const opening = round6(stock);
      productId = this._tx(() => {
        const res = this.run(
          `INSERT INTO products(name, sku, category_id, unit, purchase_price, sale_price, stock, low_stock_level, is_active, created_at, updated_at)
           VALUES(?,?,?,?,?,?,?,?,1,?,?)`,
          name, sku, categoryId, unit, round2(purchasePrice), round2(salePrice), opening, round6(lowStock), now, now
        );
        const id = Number(res.lastInsertRowid);
        if (opening > 0) this._addMovement(id, opening, 'opening', null, null, 'Opening stock', now);
        return id;
      });
    }
    return this._productRow(productId);
  }

  archiveProduct(payload = {}) {
    const id = U.toId(payload.id, 'Product');
    const existing = this.get('SELECT id FROM products WHERE id = ?', id);
    if (!existing) fail('Product not found.');
    this.run('UPDATE products SET is_active = 0, updated_at = ? WHERE id = ?', U.localDateTimeStr(), id);
    return { id, is_active: 0 };
  }

  restoreProduct(payload = {}) {
    const id = U.toId(payload.id, 'Product');
    const existing = this.get('SELECT id FROM products WHERE id = ?', id);
    if (!existing) fail('Product not found.');
    this.run('UPDATE products SET is_active = 1, updated_at = ? WHERE id = ?', U.localDateTimeStr(), id);
    return { id, is_active: 1 };
  }

  adjustStock(payload = {}) {
    const id = U.toId(payload.id, 'Product');
    const change = round6(U.num(payload.change, 'Stock change'));
    if (change === 0) fail('Stock change cannot be zero.');
    const note = textField(payload.note, 'Note', { max: 200 });
    const now = U.localDateTimeStr();
    this._tx(() => {
      const p = this.get('SELECT id, name, unit, stock FROM products WHERE id = ?', id);
      if (!p) fail('Product not found.');
      const newStock = round6(p.stock + change);
      if (newStock < 0) {
        fail(`Stock cannot go below zero. Current stock of "${p.name}" is ${U.fmtQty(p.stock)} ${p.unit}.`);
      }
      this.run('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?', newStock, now, id);
      this._addMovement(id, change, 'adjustment', null, null, note || 'Stock adjustment', now);
    });
    return this._productRow(id);
  }

  /* ============================ customers ============================ */

  _mapParty(r) {
    return {
      id: r.id,
      name: r.name,
      phone: r.phone || '',
      address: r.address || '',
      opening_due: round2(r.opening_due),
      due: round2(r.due),
      total_spent: round2(r.total_spent),
      orders_count: Number(r.orders_count || 0),
      last_purchase: r.last_purchase ?? null,
      is_active: r.is_active ? 1 : 0,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  }

  _customerRow(id) {
    const row = this.get(`${CUSTOMER_SELECT} WHERE c.id = ?`, id);
    if (!row) fail('Customer not found.');
    return this._mapParty(row);
  }

  _supplierRow(id) {
    const row = this.get(`${SUPPLIER_SELECT} WHERE sp.id = ?`, id);
    if (!row) fail('Supplier not found.');
    return this._mapParty(row);
  }

  _partySummary(selectSql, activeWhere = 'is_active = 1') {
    const rows = this.all(`SELECT t.is_active, t.created_at, t.due FROM (${selectSql}) t WHERE t.${activeWhere}`);
    const monthStart = `${U.localDateStr().slice(0, 7)}-01`;
    const summary = { total_active: 0, total_due: 0, with_due: 0, clear: 0, new_this_month: 0 };
    let dueSum = 0;
    for (const r of rows) {
      summary.total_active += 1;
      const due = round2(r.due);
      if (due > 0.005) { summary.with_due += 1; dueSum += due; } else summary.clear += 1;
      if (String(r.created_at).slice(0, 10) >= monthStart) summary.new_this_month += 1;
    }
    summary.total_due = round2(dueSum);
    return summary;
  }

  listCustomers(filters = {}) {
    const f = filters && typeof filters === 'object' ? filters : {};
    const filter = ['all', 'due', 'clear', 'archived'].includes(f.filter) ? f.filter : 'all';
    const where = [];
    const params = [];
    if (filter === 'archived') where.push('c.is_active = 0');
    else {
      where.push('c.is_active = 1');
      if (filter === 'due') where.push(`${CUSTOMER_DUE_SQL} > 0.005`);
      else if (filter === 'clear') where.push(`${CUSTOMER_DUE_SQL} <= 0.005`);
    }
    const q = blankToEmpty(f.search);
    if (q) {
      const like = U.likePattern(q);
      where.push("(c.name LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\' OR c.address LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    const rows = this.all(`${CUSTOMER_SELECT} WHERE ${where.join(' AND ')} ORDER BY c.name COLLATE NOCASE ASC, c.id ASC`, ...params);
    const items = rows.map((r) => this._mapParty(r));
    const summary = this._partySummary(
      `SELECT c.is_active, c.created_at, ${CUSTOMER_DUE_SQL} AS due FROM customers c`
    );
    return { items, summary };
  }

  saveCustomer(payload = {}) {
    if (!payload || typeof payload !== 'object') fail('Invalid customer data.');
    const name = textField(payload.name, 'Customer name', { required: true, max: 120 });
    const phone = textField(payload.phone, 'Phone', { max: 40 });
    const address = textField(payload.address, 'Address', { max: 300 });
    const now = U.localDateTimeStr();
    const editId = U.isBlank(payload.id) ? null : U.toId(payload.id, 'Customer');
    if (editId !== null) {
      const existing = this.get('SELECT id, opening_due FROM customers WHERE id = ?', editId);
      if (!existing) fail('Customer not found.');
      let opening = round2(existing.opening_due);
      if (payload.opening_due !== undefined && payload.opening_due !== null && payload.opening_due !== '') {
        opening = U.num(payload.opening_due, 'Opening due');
        if (opening < 0) fail('Opening due cannot be negative.');
        opening = round2(opening);
      }
      this.run('UPDATE customers SET name = ?, phone = ?, address = ?, opening_due = ?, updated_at = ? WHERE id = ?', name, phone, address, opening, now, editId);
      return this._customerRow(editId);
    }
    const opening = U.num(payload.opening_due, 'Opening due', 0);
    if (opening < 0) fail('Opening due cannot be negative.');
    const res = this.run(
      'INSERT INTO customers(name, phone, address, opening_due, is_active, created_at, updated_at) VALUES(?,?,?,?,1,?,?)',
      name, phone, address, round2(opening), now, now
    );
    return this._customerRow(Number(res.lastInsertRowid));
  }

  archiveCustomer(payload = {}) {
    const row = this._customerRow(U.toId(payload.id, 'Customer'));
    if (row.due > 0.005) {
      fail(`Customer has an outstanding due of ${U.moneyEn(row.due)}. Collect it before archiving.`);
    }
    this.run('UPDATE customers SET is_active = 0, updated_at = ? WHERE id = ?', U.localDateTimeStr(), row.id);
    return { id: row.id, is_active: 0 };
  }

  restoreCustomer(payload = {}) {
    const id = U.toId(payload.id, 'Customer');
    const existing = this.get('SELECT id FROM customers WHERE id = ?', id);
    if (!existing) fail('Customer not found.');
    this.run('UPDATE customers SET is_active = 1, updated_at = ? WHERE id = ?', U.localDateTimeStr(), id);
    return { id, is_active: 1 };
  }

  receivePayment(payload = {}) {
    if (!payload || typeof payload !== 'object') fail('Invalid payment data.');
    const customerId = U.toId(payload.customer_id, 'Customer');
    const rawAmount = U.num(payload.amount, 'Payment amount');
    if (rawAmount <= 0) fail('Payment amount must be greater than zero.');
    const amount = round2(rawAmount);
    if (amount <= 0) fail('Payment amount must be greater than zero.');
    const method = textField(payload.method, 'Payment method', { required: true, max: 40 });
    const note = textField(payload.note, 'Note', { max: 300 });
    const paidAt = U.normalizeDateTime(payload.paid_at, 'Payment date');
    const now = U.localDateTimeStr();
    let paymentId;
    this._tx(() => {
      const c = this._customerRow(customerId);
      if (!c.is_active) fail('This customer is archived. Restore the customer before receiving a payment.');
      if (c.due <= 0.005) fail('This customer has no outstanding due to receive.');
      if (amount > c.due + 0.005) fail(`Payment amount cannot be more than the outstanding due of ${U.moneyEn(c.due)}.`);
      const res = this.run(
        'INSERT INTO customer_payments(customer_id, amount, method, note, paid_at, created_at) VALUES(?,?,?,?,?,?)',
        customerId, amount, method, note, paidAt, now
      );
      paymentId = Number(res.lastInsertRowid);
    });
    const updated = this._customerRow(customerId);
    return { id: paymentId, due: round2(updated.due) };
  }

  customerLedger(payload = {}) {
    const id = U.toId(payload.id, 'Customer');
    const c = this._customerRow(id);
    const events = [];
    if (c.opening_due > 0) {
      events.push({
        sortKey: c.created_at, seq: 0, kind: 'opening', id: null, date: c.created_at, ref: '',
        description: 'Opening due', method: '', note: '', debit: round2(c.opening_due), credit: 0,
        amount: round2(c.opening_due), status: 'completed', paid: 0, total: round2(c.opening_due),
      });
    }
    const sales = this.all(
      `SELECT s.id, s.invoice_no, s.sold_at, s.total, s.paid, s.due_amount,
              (SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si WHERE si.sale_id = s.id) AS items_count
       FROM sales s WHERE s.customer_id = ? AND s.status = 'completed'`,
      id
    );
    for (const s of sales) {
      const n = round6(s.items_count);
      events.push({
        sortKey: s.sold_at, seq: 1, kind: 'sale', id: s.id, date: s.sold_at, ref: s.invoice_no,
        description: `Sale — ${U.fmtQty(n)} item${Math.abs(n - 1) < 1e-9 ? '' : 's'}`, method: '', note: '', debit: round2(s.due_amount), credit: 0,
        amount: round2(s.total), status: 'completed', paid: round2(s.paid), total: round2(s.total),
      });
    }
    const payments = this.all('SELECT id, amount, method, note, paid_at FROM customer_payments WHERE customer_id = ?', id);
    for (const p of payments) {
      events.push({
        sortKey: p.paid_at, seq: 2, kind: 'payment', id: p.id, date: p.paid_at, ref: `PAY-${String(p.id).padStart(4, '0')}`,
        description: 'Payment received', method: p.method, note: p.note || '', debit: 0, credit: round2(p.amount),
        amount: round2(p.amount), status: 'completed', paid: 0, total: 0,
      });
    }
    events.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : (a.seq - b.seq) || ((a.id || 0) - (b.id || 0))));
    let running = 0;
    for (const ev of events) {
      running = round2(running + ev.debit - ev.credit);
      ev.due_amount = running;
    }
    const entries = events.reverse().map(({ sortKey, seq, ...rest }) => rest);
    const customer = {
      id: c.id, name: c.name, phone: c.phone, address: c.address, opening_due: c.opening_due, due: c.due,
      total_spent: c.total_spent, orders_count: c.orders_count, is_active: c.is_active, created_at: c.created_at,
    };
    return { customer, entries };
  }

  /* ============================ suppliers ============================ */

  listSuppliers(filters = {}) {
    const f = filters && typeof filters === 'object' ? filters : {};
    const filter = ['all', 'due', 'clear', 'archived'].includes(f.filter) ? f.filter : 'all';
    const where = [];
    const params = [];
    if (filter === 'archived') where.push('sp.is_active = 0');
    else {
      where.push('sp.is_active = 1');
      if (filter === 'due') where.push(`${SUPPLIER_DUE_SQL} > 0.005`);
      else if (filter === 'clear') where.push(`${SUPPLIER_DUE_SQL} <= 0.005`);
    }
    const q = blankToEmpty(f.search);
    if (q) {
      const like = U.likePattern(q);
      where.push("(sp.name LIKE ? ESCAPE '\\' OR sp.phone LIKE ? ESCAPE '\\' OR sp.address LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    const rows = this.all(`${SUPPLIER_SELECT} WHERE ${where.join(' AND ')} ORDER BY sp.name COLLATE NOCASE ASC, sp.id ASC`, ...params);
    const items = rows.map((r) => this._mapParty(r));
    const summary = this._partySummary(
      `SELECT sp.is_active, sp.created_at, ${SUPPLIER_DUE_SQL} AS due FROM suppliers sp`
    );
    return { items, summary };
  }

  saveSupplier(payload = {}) {
    if (!payload || typeof payload !== 'object') fail('Invalid supplier data.');
    const name = textField(payload.name, 'Supplier name', { required: true, max: 120 });
    const phone = textField(payload.phone, 'Phone', { max: 40 });
    const address = textField(payload.address, 'Address', { max: 300 });
    const now = U.localDateTimeStr();
    const editId = U.isBlank(payload.id) ? null : U.toId(payload.id, 'Supplier');
    if (editId !== null) {
      const existing = this.get('SELECT id, opening_due FROM suppliers WHERE id = ?', editId);
      if (!existing) fail('Supplier not found.');
      let opening = round2(existing.opening_due);
      if (payload.opening_due !== undefined && payload.opening_due !== null && payload.opening_due !== '') {
        opening = U.num(payload.opening_due, 'Opening payable');
        if (opening < 0) fail('Opening payable cannot be negative.');
        opening = round2(opening);
      }
      this.run('UPDATE suppliers SET name = ?, phone = ?, address = ?, opening_due = ?, updated_at = ? WHERE id = ?', name, phone, address, opening, now, editId);
      return this._supplierRow(editId);
    }
    const opening = U.num(payload.opening_due, 'Opening payable', 0);
    if (opening < 0) fail('Opening payable cannot be negative.');
    const res = this.run(
      'INSERT INTO suppliers(name, phone, address, opening_due, is_active, created_at, updated_at) VALUES(?,?,?,?,1,?,?)',
      name, phone, address, round2(opening), now, now
    );
    return this._supplierRow(Number(res.lastInsertRowid));
  }

  archiveSupplier(payload = {}) {
    const row = this._supplierRow(U.toId(payload.id, 'Supplier'));
    if (row.due > 0.005) {
      fail(`Supplier has an outstanding payable of ${U.moneyEn(row.due)}. Settle it before archiving.`);
    }
    this.run('UPDATE suppliers SET is_active = 0, updated_at = ? WHERE id = ?', U.localDateTimeStr(), row.id);
    return { id: row.id, is_active: 0 };
  }

  restoreSupplier(payload = {}) {
    const id = U.toId(payload.id, 'Supplier');
    const existing = this.get('SELECT id FROM suppliers WHERE id = ?', id);
    if (!existing) fail('Supplier not found.');
    this.run('UPDATE suppliers SET is_active = 1, updated_at = ? WHERE id = ?', U.localDateTimeStr(), id);
    return { id, is_active: 1 };
  }

  paySupplier(payload = {}) {
    if (!payload || typeof payload !== 'object') fail('Invalid payment data.');
    const supplierId = U.toId(payload.supplier_id, 'Supplier');
    const rawAmount = U.num(payload.amount, 'Payment amount');
    if (rawAmount <= 0) fail('Payment amount must be greater than zero.');
    const amount = round2(rawAmount);
    if (amount <= 0) fail('Payment amount must be greater than zero.');
    const method = textField(payload.method, 'Payment method', { required: true, max: 40 });
    const note = textField(payload.note, 'Note', { max: 300 });
    const paidAt = U.normalizeDateTime(payload.paid_at, 'Payment date');
    const now = U.localDateTimeStr();
    let paymentId;
    this._tx(() => {
      const sp = this._supplierRow(supplierId);
      if (!sp.is_active) fail('This supplier is archived. Restore the supplier before making a payment.');
      if (sp.due <= 0.005) fail('This supplier has no outstanding payable.');
      if (amount > sp.due + 0.005) fail(`Payment amount cannot be more than the outstanding payable of ${U.moneyEn(sp.due)}.`);
      const res = this.run(
        'INSERT INTO supplier_payments(supplier_id, amount, method, note, paid_at, created_at) VALUES(?,?,?,?,?,?)',
        supplierId, amount, method, note, paidAt, now
      );
      paymentId = Number(res.lastInsertRowid);
    });
    const updated = this._supplierRow(supplierId);
    return { id: paymentId, due: round2(updated.due) };
  }

  supplierLedger(payload = {}) {
    const id = U.toId(payload.id, 'Supplier');
    const sp = this._supplierRow(id);
    const events = [];
    if (sp.opening_due > 0) {
      events.push({
        sortKey: sp.created_at, seq: 0, kind: 'opening', id: null, date: sp.created_at, ref: '',
        description: 'Opening payable', method: '', note: '', debit: round2(sp.opening_due), credit: 0,
        amount: round2(sp.opening_due), status: 'completed', paid: 0, total: round2(sp.opening_due),
      });
    }
    const purchases = this.all(
      `SELECT p.id, p.invoice_no, p.purchased_at, p.total, p.paid, p.due_amount,
              (SELECT COALESCE(SUM(pi.quantity), 0) FROM purchase_items pi WHERE pi.purchase_id = p.id) AS items_count
       FROM purchases p WHERE p.supplier_id = ? AND p.status = 'completed'`,
      id
    );
    for (const p of purchases) {
      const n = round6(p.items_count);
      events.push({
        sortKey: p.purchased_at, seq: 1, kind: 'purchase', id: p.id, date: p.purchased_at, ref: p.invoice_no,
        description: `Purchase — ${U.fmtQty(n)} item${Math.abs(n - 1) < 1e-9 ? '' : 's'}`, method: '', note: '', debit: round2(p.due_amount), credit: 0,
        amount: round2(p.total), status: 'completed', paid: round2(p.paid), total: round2(p.total),
      });
    }
    const payments = this.all('SELECT id, amount, method, note, paid_at FROM supplier_payments WHERE supplier_id = ?', id);
    for (const p of payments) {
      events.push({
        sortKey: p.paid_at, seq: 2, kind: 'payment', id: p.id, date: p.paid_at, ref: `SPAY-${String(p.id).padStart(4, '0')}`,
        description: 'Payment made', method: p.method, note: p.note || '', debit: 0, credit: round2(p.amount),
        amount: round2(p.amount), status: 'completed', paid: 0, total: 0,
      });
    }
    events.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : (a.seq - b.seq) || ((a.id || 0) - (b.id || 0))));
    let running = 0;
    for (const ev of events) {
      running = round2(running + ev.debit - ev.credit);
      ev.due_amount = running;
    }
    const entries = events.reverse().map(({ sortKey, seq, ...rest }) => rest);
    const supplier = {
      id: sp.id, name: sp.name, phone: sp.phone, address: sp.address, opening_due: sp.opening_due, due: sp.due,
      total_spent: sp.total_spent, orders_count: sp.orders_count, is_active: sp.is_active, created_at: sp.created_at,
    };
    return { supplier, entries };
  }

  /* ============================ sales ============================ */

  _nextInvoiceNo(table, prefix, dateCompact) {
    const base = `${prefix}-${dateCompact}-`;
    const rows = this.all(`SELECT invoice_no FROM ${table} WHERE invoice_no LIKE ? ESCAPE '\\'`, `${U.escapeLike(base)}%`);
    let max = 0;
    for (const r of rows) {
      const inv = String(r.invoice_no);
      if (!inv.startsWith(base)) continue;
      const suffix = inv.slice(base.length);
      if (/^\d+$/.test(suffix)) max = Math.max(max, parseInt(suffix, 10));
    }
    return `${base}${String(max + 1).padStart(4, '0')}`;
  }

  createSale(payload = {}) {
    if (!payload || typeof payload !== 'object') fail('Invalid sale data.');
    const itemsRaw = Array.isArray(payload.items) ? payload.items : [];
    if (!itemsRaw.length) fail('Add at least one product to the sale.');

    const qtyByProduct = new Map();
    for (const it of itemsRaw) {
      if (!it || typeof it !== 'object') fail('Invalid sale item.');
      const pid = U.toId(it.product_id, 'Product');
      const qty = round6(U.num(it.quantity, 'Quantity'));
      if (qty <= 0) fail('Quantity must be greater than zero.');
      qtyByProduct.set(pid, round6((qtyByProduct.get(pid) || 0) + qty));
    }

    let customerId = null;
    if (!U.isBlank(payload.customer_id)) {
      customerId = U.toId(payload.customer_id, 'Customer');
      const customer = this.get('SELECT id, name, is_active FROM customers WHERE id = ?', customerId);
      if (!customer) fail('Selected customer was not found.');
      if (!customer.is_active) fail('Selected customer is archived. Please choose an active customer.');
    }

    const lines = [];
    let subtotalRaw = 0;
    for (const [pid, qty] of qtyByProduct) {
      const p = this.get('SELECT id, name, unit, sale_price, purchase_price, stock, is_active FROM products WHERE id = ?', pid);
      if (!p) fail('One of the selected products was not found.');
      if (!p.is_active) fail(`Product "${p.name}" is archived and cannot be sold.`);
      if (round6(p.stock) < qty) fail(`Not enough stock for "${p.name}". Available: ${U.fmtQty(p.stock)} ${p.unit}.`);
      const unitPrice = round2(p.sale_price);
      const lineSubtotal = round2(qty * unitPrice);
      subtotalRaw += lineSubtotal;
      lines.push({ product: p, qty, unitPrice, lineSubtotal });
    }

    const subtotal = round2(subtotalRaw);
    const discount = round2(U.num(payload.discount, 'Discount', 0));
    if (discount < 0) fail('Discount cannot be negative.');
    if (discount > subtotal) fail('Discount cannot be more than the subtotal.');
    const total = round2(subtotal - discount);
    const paid = round2(U.num(payload.paid, 'Paid amount', 0));
    if (paid < 0) fail('Paid amount cannot be negative.');
    if (paid > total) fail('Paid amount cannot be more than the total.');
    const due = round2(total - paid);
    if (due > 0 && !customerId) fail('Please select a customer when the sale has a due amount.');

    const givenMethod = textField(payload.payment_method, 'Payment method', { max: 40 });
    const method = givenMethod || (paid === 0 && due > 0 ? 'Due' : 'Cash');
    const note = textField(payload.note, 'Note', { max: 300 });
    const nowDate = U.localDateStr();
    const now = U.localDateTimeStr();
    const prefix = (this.getSettings().invoice_prefix || 'INV').trim() || 'INV';

    const saleId = this._tx(() => {
      const invoiceNo = this._nextInvoiceNo('sales', prefix, nowDate.replace(/-/g, ''));
      const res = this.run(
        `INSERT INTO sales(invoice_no, customer_id, subtotal, discount, total, paid, due_amount, payment_method, note, status, sold_at, created_at, voided_at)
         VALUES(?,?,?,?,?,?,?,?,?, 'completed', ?, ?, NULL)`,
        invoiceNo, customerId, subtotal, discount, total, paid, due, method, note, now, now
      );
      const id = Number(res.lastInsertRowid);
      for (const l of lines) {
        this.run(
          `INSERT INTO sale_items(sale_id, product_id, product_name, quantity, unit, unit_price, purchase_price, subtotal)
           VALUES(?,?,?,?,?,?,?,?)`,
          id, l.product.id, l.product.name, l.qty, l.product.unit, l.unitPrice, round2(l.product.purchase_price), l.lineSubtotal
        );
        const upd = this.run(
          'UPDATE products SET stock = ROUND(stock - ?, 6), updated_at = ? WHERE id = ? AND is_active = 1 AND stock >= ?',
          l.qty, now, l.product.id, l.qty
        );
        if (Number(upd.changes) !== 1) {
          fail(`Not enough stock for "${l.product.name}". Available: ${U.fmtQty(l.product.stock)} ${l.product.unit}.`);
        }
        this._addMovement(l.product.id, -l.qty, 'sale', 'sale', id, `Sale ${invoiceNo}`, now);
      }
      return id;
    });
    return this.getSale(saleId);
  }

  getSale(payload = {}) {
    const id = U.toId(typeof payload === 'object' && payload !== null ? payload.id : payload, 'Sale');
    const s = this.get(
      `SELECT s.*, c.name AS customer_name, c.phone AS customer_phone
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?`,
      id
    );
    if (!s) fail('Sale not found.');
    const sale = {
      id: s.id, invoice_no: s.invoice_no, customer_id: s.customer_id ?? null,
      customer_name: s.customer_name ?? null, customer_phone: s.customer_phone ?? null,
      subtotal: round2(s.subtotal), discount: round2(s.discount), total: round2(s.total),
      paid: round2(s.paid), due_amount: round2(s.due_amount), payment_method: s.payment_method,
      note: s.note || '', status: s.status, sold_at: s.sold_at, created_at: s.created_at,
      voided_at: s.voided_at ?? null,
    };
    const items = this.all(
      'SELECT id, product_id, product_name, unit, quantity, unit_price, purchase_price, subtotal FROM sale_items WHERE sale_id = ? ORDER BY id ASC',
      id
    ).map((r) => ({
      id: r.id, product_id: r.product_id, product_name: r.product_name, unit: r.unit,
      quantity: round6(r.quantity), unit_price: round2(r.unit_price),
      purchase_price: round2(r.purchase_price), subtotal: round2(r.subtotal),
    }));
    return { sale, items, shop: this._shopInfo() };
  }

  listSales(filters = {}) {
    const f = filters && typeof filters === 'object' ? filters : {};
    const today = U.localDateStr();
    const where = [];
    const params = [];
    const dr = U.calendarRange(f.range || 'all', today);
    if (dr) { where.push('substr(s.sold_at, 1, 10) BETWEEN ? AND ?'); params.push(dr.from, dr.to); }
    const status = f.status || 'all';
    if (status === 'paid') where.push("s.status = 'completed' AND s.due_amount <= 0.005");
    else if (status === 'due') where.push("s.status = 'completed' AND s.due_amount > 0.005");
    else if (status === 'void') where.push("s.status = 'void'");
    const q = blankToEmpty(f.search);
    if (q) {
      const like = U.likePattern(q);
      where.push("(s.invoice_no LIKE ? ESCAPE '\\' OR COALESCE(c.name, '') LIKE ? ESCAPE '\\' OR COALESCE(c.phone, '') LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    const rows = this.all(
      `SELECT s.id, s.invoice_no, s.sold_at, s.customer_id, c.name AS customer_name, c.phone AS customer_phone,
              s.subtotal, s.discount, s.total, s.paid, s.due_amount, s.payment_method, s.status,
              (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) AS items_count,
              (SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si WHERE si.sale_id = s.id) AS total_qty
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY s.sold_at DESC, s.id DESC`,
      ...params
    );
    const items = rows.map((r) => ({
      id: r.id, invoice_no: r.invoice_no, sold_at: r.sold_at, customer_id: r.customer_id ?? null,
      customer_name: r.customer_name ?? null, customer_phone: r.customer_phone ?? null,
      subtotal: round2(r.subtotal), discount: round2(r.discount), total: round2(r.total),
      paid: round2(r.paid), due_amount: round2(r.due_amount), payment_method: r.payment_method,
      status: r.status, items_count: Number(r.items_count), total_qty: round6(r.total_qty),
    }));
    let total = 0; let paid = 0; let due = 0; let voided = 0;
    for (const it of items) {
      if (it.status === 'completed') { total += it.total; paid += it.paid; due += it.due_amount; } else voided += 1;
    }
    return { items, totals: { count: items.length, total: round2(total), paid: round2(paid), due: round2(due), voided } };
  }

  voidSale(payload = {}) {
    const id = U.toId(payload.id, 'Sale');
    const sale = this.get('SELECT id, invoice_no, status FROM sales WHERE id = ?', id);
    if (!sale) fail('Sale not found.');
    if (sale.status === 'void') fail('This sale has already been voided.');
    const items = this.all('SELECT product_id, quantity FROM sale_items WHERE sale_id = ?', id);
    const now = U.localDateTimeStr();
    this._tx(() => {
      const upd = this.run("UPDATE sales SET status = 'void', voided_at = ? WHERE id = ? AND status = 'completed'", now, id);
      if (Number(upd.changes) !== 1) fail('This sale has already been voided.');
      for (const it of items) {
        const qty = round6(it.quantity);
        this.run('UPDATE products SET stock = ROUND(stock + ?, 6), updated_at = ? WHERE id = ?', qty, now, it.product_id);
        this._addMovement(it.product_id, qty, 'sale_void', 'sale', id, `Void sale ${sale.invoice_no}`, now);
      }
    });
    return { id, status: 'void' };
  }

  /* ============================ purchases ============================ */

  createPurchase(payload = {}) {
    if (!payload || typeof payload !== 'object') fail('Invalid purchase data.');
    const supplierId = U.toId(payload.supplier_id, 'Supplier');
    const supplier = this.get('SELECT id, name, is_active FROM suppliers WHERE id = ?', supplierId);
    if (!supplier) fail('Selected supplier was not found.');
    if (!supplier.is_active) fail('Selected supplier is archived. Please choose an active supplier.');

    const itemsRaw = Array.isArray(payload.items) ? payload.items : [];
    if (!itemsRaw.length) fail('Add at least one product to the purchase.');

    const byProduct = new Map();
    for (const it of itemsRaw) {
      if (!it || typeof it !== 'object') fail('Invalid purchase item.');
      const pid = U.toId(it.product_id, 'Product');
      const qty = round6(U.num(it.quantity, 'Quantity'));
      if (qty <= 0) fail('Quantity must be greater than zero.');
      const unitCostRaw = U.num(it.unit_cost, 'Unit cost');
      if (unitCostRaw < 0) fail('Unit cost cannot be negative.');
      const unitCost = round2(unitCostRaw);
      if (byProduct.has(pid)) byProduct.get(pid).qty = round6(byProduct.get(pid).qty + qty);
      else byProduct.set(pid, { qty, unitCost });
    }

    const lines = [];
    let subtotalRaw = 0;
    for (const [pid, v] of byProduct) {
      const p = this.get('SELECT id, name, unit, is_active FROM products WHERE id = ?', pid);
      if (!p) fail('One of the selected products was not found.');
      if (!p.is_active) fail(`Product "${p.name}" is archived and cannot be purchased.`);
      const lineSubtotal = round2(v.qty * v.unitCost);
      subtotalRaw += lineSubtotal;
      lines.push({ product: p, qty: v.qty, unitCost: v.unitCost, lineSubtotal });
    }

    const subtotal = round2(subtotalRaw);
    const total = subtotal;
    const paid = round2(U.num(payload.paid, 'Paid amount', 0));
    if (paid < 0) fail('Paid amount cannot be negative.');
    if (paid > total) fail('Paid amount cannot be more than the total.');
    const due = round2(total - paid);
    const givenMethod = textField(payload.payment_method, 'Payment method', { max: 40 });
    const method = givenMethod || (paid === 0 && due > 0 ? 'Due' : 'Cash');
    const note = textField(payload.note, 'Note', { max: 300 });
    const nowDate = U.localDateStr();
    const now = U.localDateTimeStr();

    const purchaseId = this._tx(() => {
      const invoiceNo = this._nextInvoiceNo('purchases', 'PUR', nowDate.replace(/-/g, ''));
      const res = this.run(
        `INSERT INTO purchases(invoice_no, supplier_id, subtotal, total, paid, due_amount, payment_method, note, status, purchased_at, created_at, voided_at)
         VALUES(?,?,?,?,?,?,?,?, 'completed', ?, ?, NULL)`,
        invoiceNo, supplierId, subtotal, total, paid, due, method, note, now, now
      );
      const id = Number(res.lastInsertRowid);
      for (const l of lines) {
        this.run(
          `INSERT INTO purchase_items(purchase_id, product_id, product_name, quantity, unit, unit_cost, subtotal)
           VALUES(?,?,?,?,?,?,?)`,
          id, l.product.id, l.product.name, l.qty, l.product.unit, l.unitCost, l.lineSubtotal
        );
        const upd = this.run(
          'UPDATE products SET stock = ROUND(stock + ?, 6), purchase_price = ?, updated_at = ? WHERE id = ? AND is_active = 1',
          l.qty, l.unitCost, now, l.product.id
        );
        if (Number(upd.changes) !== 1) fail(`Product "${l.product.name}" is archived and cannot be purchased.`);
        this._addMovement(l.product.id, l.qty, 'purchase', 'purchase', id, `Purchase ${invoiceNo}`, now);
      }
      return id;
    });
    return this.getPurchase(purchaseId);
  }

  getPurchase(payload = {}) {
    const id = U.toId(typeof payload === 'object' && payload !== null ? payload.id : payload, 'Purchase');
    const p = this.get(
      `SELECT pu.*, sp.name AS supplier_name, sp.phone AS supplier_phone,
              (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = pu.id) AS items_count
       FROM purchases pu LEFT JOIN suppliers sp ON sp.id = pu.supplier_id WHERE pu.id = ?`,
      id
    );
    if (!p) fail('Purchase not found.');
    const purchase = {
      id: p.id, invoice_no: p.invoice_no, supplier_id: p.supplier_id,
      supplier_name: p.supplier_name ?? null, supplier_phone: p.supplier_phone ?? null,
      subtotal: round2(p.subtotal), total: round2(p.total), paid: round2(p.paid),
      due_amount: round2(p.due_amount), payment_method: p.payment_method, note: p.note || '',
      status: p.status, purchased_at: p.purchased_at, created_at: p.created_at,
      voided_at: p.voided_at ?? null, items_count: Number(p.items_count),
    };
    const items = this.all(
      'SELECT id, product_id, product_name, unit, quantity, unit_cost, subtotal FROM purchase_items WHERE purchase_id = ? ORDER BY id ASC',
      id
    ).map((r) => ({
      id: r.id, product_id: r.product_id, product_name: r.product_name, unit: r.unit,
      quantity: round6(r.quantity), unit_cost: round2(r.unit_cost), subtotal: round2(r.subtotal),
    }));
    return { purchase, items };
  }

  listPurchases(filters = {}) {
    const f = filters && typeof filters === 'object' ? filters : {};
    const today = U.localDateStr();
    const where = [];
    const params = [];
    const dr = U.calendarRange(f.range || 'all', today);
    if (dr) { where.push('substr(pu.purchased_at, 1, 10) BETWEEN ? AND ?'); params.push(dr.from, dr.to); }
    const status = f.status || 'all';
    if (status === 'paid') where.push("pu.status = 'completed' AND pu.due_amount <= 0.005");
    else if (status === 'due') where.push("pu.status = 'completed' AND pu.due_amount > 0.005");
    else if (status === 'void') where.push("pu.status = 'void'");
    const q = blankToEmpty(f.search);
    if (q) {
      const like = U.likePattern(q);
      where.push("(pu.invoice_no LIKE ? ESCAPE '\\' OR COALESCE(sp.name, '') LIKE ? ESCAPE '\\' OR COALESCE(sp.phone, '') LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    const rows = this.all(
      `SELECT pu.id, pu.invoice_no, pu.purchased_at, pu.supplier_id, sp.name AS supplier_name, sp.phone AS supplier_phone,
              pu.total, pu.paid, pu.due_amount, pu.payment_method, pu.status,
              (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = pu.id) AS items_count,
              (SELECT COALESCE(SUM(pi.quantity), 0) FROM purchase_items pi WHERE pi.purchase_id = pu.id) AS total_qty
       FROM purchases pu LEFT JOIN suppliers sp ON sp.id = pu.supplier_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY pu.purchased_at DESC, pu.id DESC`,
      ...params
    );
    const items = rows.map((r) => ({
      id: r.id, invoice_no: r.invoice_no, purchased_at: r.purchased_at, supplier_id: r.supplier_id,
      supplier_name: r.supplier_name ?? null, supplier_phone: r.supplier_phone ?? null,
      total: round2(r.total), paid: round2(r.paid), due_amount: round2(r.due_amount),
      payment_method: r.payment_method, status: r.status, items_count: Number(r.items_count),
      total_qty: round6(r.total_qty),
    }));
    let total = 0; let paid = 0; let due = 0; let voided = 0;
    for (const it of items) {
      if (it.status === 'completed') { total += it.total; paid += it.paid; due += it.due_amount; } else voided += 1;
    }
    return { items, totals: { count: items.length, total: round2(total), paid: round2(paid), due: round2(due), voided } };
  }

  voidPurchase(payload = {}) {
    const id = U.toId(payload.id, 'Purchase');
    const purchase = this.get('SELECT id, invoice_no, status FROM purchases WHERE id = ?', id);
    if (!purchase) fail('Purchase not found.');
    if (purchase.status === 'void') fail('This purchase has already been voided.');
    const items = this.all('SELECT product_id, product_name, unit, quantity FROM purchase_items WHERE purchase_id = ?', id);
    const now = U.localDateTimeStr();
    this._tx(() => {
      for (const it of items) {
        const p = this.get('SELECT id, name, unit, stock FROM products WHERE id = ?', it.product_id);
        const qty = round6(it.quantity);
        const inStock = p ? round6(p.stock) : 0;
        if (!p || inStock < qty) {
          fail(`Cannot void this purchase: "${it.product_name}" has only ${U.fmtQty(inStock)} ${it.unit} in stock, but ${U.fmtQty(qty)} ${it.unit} would be removed.`);
        }
      }
      const upd = this.run("UPDATE purchases SET status = 'void', voided_at = ? WHERE id = ? AND status = 'completed'", now, id);
      if (Number(upd.changes) !== 1) fail('This purchase has already been voided.');
      for (const it of items) {
        const qty = round6(it.quantity);
        this.run('UPDATE products SET stock = ROUND(stock - ?, 6), updated_at = ? WHERE id = ?', qty, now, it.product_id);
        this._addMovement(it.product_id, -qty, 'purchase_void', 'purchase', id, `Void purchase ${purchase.invoice_no}`, now);
      }
    });
    return { id, status: 'void' };
  }

  /* ============================ expenses ============================ */

  _mapExpense(r) {
    return {
      id: r.id, category: r.category, description: r.description, amount: round2(r.amount),
      method: r.method, expense_date: r.expense_date, created_at: r.created_at,
    };
  }

  _expenseRange(f) {
    const hasFrom = !U.isBlank(f.from);
    const hasTo = !U.isBlank(f.to);
    if (hasFrom || hasTo) {
      if (!hasFrom || !hasTo) fail('Please provide both From and To dates.');
      const from = U.requireDateStr(f.from, 'From date');
      const to = U.requireDateStr(f.to, 'To date');
      if (from > to) fail('Start date must be on or before the end date.');
      return { from, to };
    }
    const today = U.localDateStr();
    const range = f.range || 'all';
    if (range === 'today') return { from: today, to: today };
    if (range === 'this_month') return U.monthRange(today);
    if (range === 'last_month') return U.prevMonthRange(today);
    if (range === 'this_year') return U.yearRange(today);
    return null;
  }

  listExpenses(filters = {}) {
    const f = filters && typeof filters === 'object' ? filters : {};
    const dr = this._expenseRange(f);
    const where = [];
    const params = [];
    if (dr) { where.push('expense_date BETWEEN ? AND ?'); params.push(dr.from, dr.to); }
    const category = blankToEmpty(f.category);
    if (category) { where.push('category = ?'); params.push(category); }
    const q = blankToEmpty(f.search);
    if (q) {
      const like = U.likePattern(q);
      where.push("(description LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\' OR method LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    const rows = this.all(
      `SELECT id, category, description, amount, method, expense_date, created_at FROM expenses
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY expense_date DESC, id DESC`,
      ...params
    );
    const items = rows.map((r) => this._mapExpense(r));
    const today = U.localDateStr();
    const month = U.monthRange(today);
    const todayTotal = this.get('SELECT COALESCE(SUM(amount), 0) AS v FROM expenses WHERE expense_date = ?', today).v;
    const monthTotal = this.get('SELECT COALESCE(SUM(amount), 0) AS v FROM expenses WHERE expense_date BETWEEN ? AND ?', month.from, month.to).v;
    let filteredTotal = 0;
    const byCat = new Map();
    for (const e of items) {
      filteredTotal += e.amount;
      byCat.set(e.category, round2((byCat.get(e.category) || 0) + e.amount));
    }
    const by_category = [...byCat.entries()]
      .map(([cat, total]) => ({ category: cat, total }))
      .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
    return {
      items,
      summary: {
        today: round2(todayTotal), this_month: round2(monthTotal), total_filtered: round2(filteredTotal),
        count_filtered: items.length, by_category,
      },
    };
  }

  saveExpense(payload = {}) {
    if (!payload || typeof payload !== 'object') fail('Invalid expense data.');
    const category = textField(payload.category, 'Category', { required: true, max: 60 });
    const description = textField(payload.description, 'Description', { required: true, max: 300 });
    const rawAmount = U.num(payload.amount, 'Amount');
    if (rawAmount <= 0) fail('Expense amount must be greater than zero.');
    const amount = round2(rawAmount);
    if (amount <= 0) fail('Expense amount must be greater than zero.');
    const method = textField(payload.method, 'Payment method', { max: 40 }) || 'Cash';
    const expenseDate = U.requireDateStr(payload.expense_date, 'Expense date');
    const now = U.localDateTimeStr();
    const editId = U.isBlank(payload.id) ? null : U.toId(payload.id, 'Expense');
    if (editId !== null) {
      const existing = this.get('SELECT id FROM expenses WHERE id = ?', editId);
      if (!existing) fail('Expense not found.');
      this.run(
        'UPDATE expenses SET category = ?, description = ?, amount = ?, method = ?, expense_date = ?, updated_at = ? WHERE id = ?',
        category, description, amount, method, expenseDate, now, editId
      );
      return this._mapExpense(this.get('SELECT id, category, description, amount, method, expense_date, created_at FROM expenses WHERE id = ?', editId));
    }
    const res = this.run(
      'INSERT INTO expenses(category, description, amount, method, expense_date, created_at, updated_at) VALUES(?,?,?,?,?,?,?)',
      category, description, amount, method, expenseDate, now, now
    );
    return this._mapExpense(this.get('SELECT id, category, description, amount, method, expense_date, created_at FROM expenses WHERE id = ?', Number(res.lastInsertRowid)));
  }

  deleteExpense(payload = {}) {
    const id = U.toId(payload.id, 'Expense');
    const existing = this.get('SELECT id FROM expenses WHERE id = ?', id);
    if (!existing) fail('Expense not found.');
    this.run('DELETE FROM expenses WHERE id = ?', id);
    return { id };
  }

  /* ============================ reports ============================ */

  getReport(payload = {}) {
    return buildReport(this.conn, { from: payload ? payload.from : undefined, to: payload ? payload.to : undefined });
  }

  /* ============================ dashboard ============================ */

  getDashboard(payload = {}) {
    const period = ['week', 'month', 'year'].includes(payload && payload.period) ? payload.period : 'month';
    const today = U.localDateStr();
    let from; let to; let prevFrom; let prevTo; let label;
    if (period === 'week') {
      from = U.startOfWeek(today);
      to = U.addDays(from, 6);
      prevTo = U.addDays(from, -1);
      prevFrom = U.addDays(prevTo, -6);
      label = `${U.prettyDate(from)} – ${U.prettyDate(to)}`;
    } else if (period === 'month') {
      const r = U.monthRange(today);
      const pr = U.prevMonthRange(today);
      from = r.from; to = r.to; prevFrom = pr.from; prevTo = pr.to;
      const [y, m] = from.split('-').map(Number);
      label = `${FULL_MONTHS[m - 1]} ${y}`;
    } else {
      const r = U.yearRange(today);
      from = r.from; to = r.to;
      const y = Number(from.slice(0, 4));
      prevFrom = `${y - 1}-01-01`; prevTo = `${y - 1}-12-31`; label = String(y);
    }

    const sumSales = (a, b) => {
      const r = this.get(
        `SELECT COUNT(*) AS c, COALESCE(SUM(total), 0) AS t, COALESCE(SUM(paid), 0) AS p, COALESCE(SUM(due_amount), 0) AS d
         FROM sales WHERE status = 'completed' AND substr(sold_at, 1, 10) BETWEEN ? AND ?`, a, b
      );
      return { count: Number(r.c), total: round2(r.t), paid: round2(r.p), due: round2(r.d) };
    };
    const sumCogs = (a, b) => round2(this.get(
      `SELECT COALESCE(SUM(si.quantity * si.purchase_price), 0) AS v FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE s.status = 'completed' AND substr(s.sold_at, 1, 10) BETWEEN ? AND ?`, a, b
    ).v);
    const sumExpenses = (a, b) => round2(this.get(
      'SELECT COALESCE(SUM(amount), 0) AS v FROM expenses WHERE expense_date BETWEEN ? AND ?', a, b
    ).v);

    /* per-date primitives for buckets */
    const salesByDate = new Map();
    for (const r of this.all(
      `SELECT substr(sold_at, 1, 10) AS d, COALESCE(SUM(total), 0) AS sales, COALESCE(SUM(paid), 0) AS collected, COALESCE(SUM(due_amount), 0) AS due
       FROM sales WHERE status = 'completed' AND substr(sold_at, 1, 10) BETWEEN ? AND ? GROUP BY d`, from, to
    )) salesByDate.set(r.d, r);
    const cogsByDate = new Map();
    for (const r of this.all(
      `SELECT substr(s.sold_at, 1, 10) AS d, COALESCE(SUM(si.quantity * si.purchase_price), 0) AS cogs
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE s.status = 'completed' AND substr(s.sold_at, 1, 10) BETWEEN ? AND ? GROUP BY d`, from, to
    )) cogsByDate.set(r.d, r.cogs);

    const makeBucket = (key, lbl, dates) => {
      let sales = 0; let collected = 0; let due = 0; let cogs = 0;
      for (const d of dates) {
        const s = salesByDate.get(d);
        if (s) { sales += s.sales; collected += s.collected; due += s.due; }
        cogs += cogsByDate.get(d) || 0;
      }
      sales = round2(sales); cogs = round2(cogs);
      return { key, label: lbl, dates, sales, collected: round2(collected), due: round2(due), profit: round2(sales - cogs) };
    };

    const rawBuckets = [];
    if (period === 'week') {
      for (let i = 0; i < 7; i += 1) {
        const d = U.addDays(from, i);
        const wd = U.WEEKDAYS_SHORT[U.dateObj(d).getDay()];
        const b = makeBucket(d, wd, [d]);
        rawBuckets.push({ ...b, weekday: wd });
      }
    } else if (period === 'month') {
      const daysInMonth = Number(to.slice(8, 10));
      const ym = from.slice(0, 7);
      for (let start = 1; start <= daysInMonth; start += 5) {
        const end = Math.min(start + 4, daysInMonth);
        const dates = [];
        for (let d = start; d <= end; d += 1) dates.push(`${ym}-${String(d).padStart(2, '0')}`);
        const b = makeBucket(dates[0], `${start}–${end}`, dates);
        rawBuckets.push(b);
      }
    } else {
      const y = from.slice(0, 4);
      for (let m = 1; m <= 12; m += 1) {
        const mm = String(m).padStart(2, '0');
        const daysInMonth = new Date(Number(y), m, 0).getDate();
        const dates = [];
        for (let d = 1; d <= daysInMonth; d += 1) dates.push(`${y}-${mm}-${String(d).padStart(2, '0')}`);
        rawBuckets.push(makeBucket(`${y}-${mm}`, U.MONTHS_SHORT[m - 1], dates));
      }
    }
    const buckets = rawBuckets.map(({ dates, ...rest }) => rest);

    /* revenue */
    const cur = sumSales(from, to);
    const prev = sumSales(prevFrom, prevTo);
    const cogs = sumCogs(from, to);
    const expenses = sumExpenses(from, to);
    const grossProfit = round2(cur.total - cogs);
    const netProfit = round2(grossProfit - expenses);
    const deltaPct = prev.total === 0 ? null : round2(((cur.total - prev.total) / prev.total) * 100);
    const revenue = {
      total: cur.total, prevTotal: prev.total, deltaPct, count: cur.count,
      avgOrder: cur.count ? round2(cur.total / cur.count) : 0, cogs, grossProfit, expenses, netProfit,
    };

    /* customers */
    const custRows = this.all(`SELECT c.created_at, ${CUSTOMER_DUE_SQL} AS due FROM customers c WHERE c.is_active = 1`);
    let withDue = 0; let totalDue = 0; let newThisPeriod = 0;
    for (const r of custRows) {
      const d = round2(r.due);
      if (d > 0.005) { withDue += 1; totalDue += d; }
      const cd = String(r.created_at).slice(0, 10);
      if (cd >= from && cd <= to) newThisPeriod += 1;
    }
    const totalActive = custRows.length;
    const customers = {
      totalActive, newThisPeriod, withDue, clear: totalActive - withDue,
      duePct: totalActive ? round2((withDue / totalActive) * 100) : 0, totalDue: round2(totalDue),
    };

    /* today */
    const td = sumSales(today, today);
    const todayStats = { sales: td.total, orders: td.count, profit: round2(td.total - sumCogs(today, today)) };

    /* trend — last 7 days ending today */
    const trendMap = new Map();
    for (const r of this.all(
      `SELECT substr(sold_at, 1, 10) AS d, COALESCE(SUM(total), 0) AS v FROM sales
       WHERE status = 'completed' AND substr(sold_at, 1, 10) BETWEEN ? AND ? GROUP BY d`,
      U.addDays(today, -6), today
    )) trendMap.set(r.d, r.v);
    const trend = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = U.addDays(today, -i);
      trend.push({ date: d, label: U.WEEKDAYS_SHORT[U.dateObj(d).getDay()], value: round2(trendMap.get(d) || 0) });
    }

    /* top products */
    const allRev = round2(this.get(
      `SELECT COALESCE(SUM(si.subtotal), 0) AS v FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE s.status = 'completed' AND substr(s.sold_at, 1, 10) BETWEEN ? AND ?`, from, to
    ).v);
    const topProducts = this.all(
      `SELECT si.product_id, COALESCE(p.name, MAX(si.product_name)) AS name, SUM(si.quantity) AS qty, SUM(si.subtotal) AS revenue
       FROM sale_items si JOIN sales s ON s.id = si.sale_id LEFT JOIN products p ON p.id = si.product_id
       WHERE s.status = 'completed' AND substr(s.sold_at, 1, 10) BETWEEN ? AND ?
       GROUP BY si.product_id ORDER BY revenue DESC, name ASC LIMIT 4`, from, to
    ).map((r) => ({
      product_id: r.product_id, name: r.name, quantity: round6(r.qty), revenue: round2(r.revenue),
      sharePct: allRev > 0 ? round2((r.revenue / allRev) * 100) : 0,
    }));

    /* recent activity — newest first; when timestamps tie (same second), later
       record types win so the feed shows a useful mix instead of only sales. */
    const acts = [];
    let actSeq = 0;
    const pushAct = (a) => acts.push({ ...a, _seq: ++actSeq });
    for (const r of this.all(
      `SELECT s.id, s.invoice_no, s.total, s.due_amount, s.sold_at, c.name AS customer_name
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.status = 'completed' ORDER BY s.sold_at DESC, s.id DESC LIMIT 5`
    )) {
      pushAct({
        kind: 'sale', id: r.id, title: r.customer_name || 'Walk-in customer', subtitle: `Sale ${r.invoice_no}`,
        amount: round2(r.total), tone: r.due_amount > 0.005 ? 'due' : 'paid', at: r.sold_at,
      });
    }
    for (const r of this.all(
      `SELECT p.id, p.amount, p.method, p.paid_at, c.name FROM customer_payments p JOIN customers c ON c.id = p.customer_id
       ORDER BY p.paid_at DESC, p.id DESC LIMIT 5`
    )) {
      pushAct({
        kind: 'payment', id: r.id, title: r.name, subtitle: `Payment received · ${r.method}`,
        amount: round2(r.amount), tone: 'info', at: r.paid_at,
      });
    }
    for (const r of this.all(
      `SELECT pu.id, pu.invoice_no, pu.total, pu.purchased_at, sp.name AS supplier_name
       FROM purchases pu LEFT JOIN suppliers sp ON sp.id = pu.supplier_id
       WHERE pu.status = 'completed' ORDER BY pu.purchased_at DESC, pu.id DESC LIMIT 5`
    )) {
      pushAct({
        kind: 'purchase', id: r.id, title: r.supplier_name || 'Supplier', subtitle: `Purchase ${r.invoice_no}`,
        amount: round2(r.total), tone: 'info', at: r.purchased_at,
      });
    }
    for (const r of this.all('SELECT id, description, category, amount, created_at FROM expenses ORDER BY created_at DESC, id DESC LIMIT 5')) {
      pushAct({
        kind: 'expense', id: r.id, title: r.description, subtitle: `Expense · ${r.category}`,
        amount: round2(r.amount), tone: 'expense', at: r.created_at,
      });
    }
    acts.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b._seq - a._seq));
    const recentActivity = acts.slice(0, 5).map(({ _seq, ...rest }) => rest);

    /* product table */
    const activeProducts = this.all(
      `SELECT p.id, p.name, c.name AS category_name, p.unit, p.stock, p.low_stock_level, p.purchase_price, p.sale_price,
              COALESCE((SELECT SUM(si.quantity) FROM sale_items si JOIN sales s ON s.id = si.sale_id
                        WHERE si.product_id = p.id AND s.status = 'completed' AND substr(s.sold_at, 1, 10) BETWEEN ? AND ?), 0) AS sold_qty
       FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.is_active = 1`, from, to
    );
    activeProducts.sort((a, b) => (b.sold_qty - a.sold_qty) || (b.stock - a.stock) || a.name.localeCompare(b.name));
    const productTable = activeProducts.slice(0, 5).map((r) => {
      const stock = round6(r.stock);
      const low = round6(r.low_stock_level);
      const purchase = round2(r.purchase_price);
      const sale = round2(r.sale_price);
      return {
        id: r.id, name: r.name, category_name: r.category_name ?? null, unit: r.unit, stock, low_stock_level: low,
        purchase_price: purchase, sale_price: sale,
        margin_pct: sale > 0 ? round2(((sale - purchase) / sale) * 100) : 0,
        sold_qty: round6(r.sold_qty), stock_status: stockStatusOf(1, stock, low),
      };
    });

    let lowStockCount = 0; let outOfStockCount = 0;
    for (const p of activeProducts) {
      const st = round6(p.stock);
      if (st <= 0) outOfStockCount += 1;
      else if (st <= p.low_stock_level) lowStockCount += 1;
    }
    const productCount = activeProducts.length;
    const totalSalesCount = Number(this.get("SELECT COUNT(*) AS c FROM sales WHERE status = 'completed'").c);

    return {
      period,
      range: { from, to, prevFrom, prevTo, label },
      buckets,
      revenue,
      customers,
      today: todayStats,
      trend,
      topProducts,
      recentActivity,
      productTable,
      lowStockCount,
      outOfStockCount,
      productCount,
      isEmpty: { noProducts: productCount === 0, noSales: totalSalesCount === 0 },
    };
  }

  /* ============================ global search / notifications ============================ */

  searchGlobal(payload = {}) {
    const empty = { products: [], customers: [], suppliers: [], sales: [], purchases: [], expenses: [] };
    const q = blankToEmpty(payload && payload.query).slice(0, 100);
    if (!q) return empty;
    const like = U.likePattern(q);

    const products = this.all(
      `SELECT p.id, p.name, p.sku, p.stock, p.unit, p.sale_price, c.name AS category_name, p.is_active
       FROM products p LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.is_active = 1 AND (p.name LIKE ? ESCAPE '\\' OR COALESCE(p.sku, '') LIKE ? ESCAPE '\\')
       ORDER BY p.name COLLATE NOCASE ASC LIMIT 4`, like, like
    ).map((r) => ({
      id: r.id, name: r.name, sku: r.sku ?? null, stock: round6(r.stock), unit: r.unit,
      sale_price: round2(r.sale_price), category_name: r.category_name ?? null, is_active: 1,
    }));

    const customers = this.all(
      `SELECT c.id, c.name, c.phone, ${CUSTOMER_DUE_SQL} AS due FROM customers c
       WHERE c.is_active = 1 AND (c.name LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\')
       ORDER BY c.name COLLATE NOCASE ASC LIMIT 4`, like, like
    ).map((r) => ({ id: r.id, name: r.name, phone: r.phone || '', due: round2(r.due) }));

    const suppliers = this.all(
      `SELECT sp.id, sp.name, sp.phone, ${SUPPLIER_DUE_SQL} AS due FROM suppliers sp
       WHERE sp.is_active = 1 AND (sp.name LIKE ? ESCAPE '\\' OR sp.phone LIKE ? ESCAPE '\\')
       ORDER BY sp.name COLLATE NOCASE ASC LIMIT 4`, like, like
    ).map((r) => ({ id: r.id, name: r.name, phone: r.phone || '', dueOrPayable: round2(r.due) }));

    const sales = this.all(
      `SELECT s.id, s.invoice_no, s.total, s.due_amount, s.status, s.sold_at, c.name AS customer_name
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.invoice_no LIKE ? ESCAPE '\\' OR COALESCE(c.name, '') LIKE ? ESCAPE '\\' OR COALESCE(c.phone, '') LIKE ? ESCAPE '\\'
       ORDER BY s.sold_at DESC, s.id DESC LIMIT 4`, like, like, like
    ).map((r) => ({
      id: r.id, invoice_no: r.invoice_no, total: round2(r.total), due_amount: round2(r.due_amount),
      status: r.status, sold_at: r.sold_at, customer_name: r.customer_name ?? null,
    }));

    const purchases = this.all(
      `SELECT pu.id, pu.invoice_no, pu.total, pu.due_amount, pu.status, pu.purchased_at, sp.name AS supplier_name
       FROM purchases pu LEFT JOIN suppliers sp ON sp.id = pu.supplier_id
       WHERE pu.invoice_no LIKE ? ESCAPE '\\' OR COALESCE(sp.name, '') LIKE ? ESCAPE '\\' OR COALESCE(sp.phone, '') LIKE ? ESCAPE '\\'
       ORDER BY pu.purchased_at DESC, pu.id DESC LIMIT 4`, like, like, like
    ).map((r) => ({
      id: r.id, invoice_no: r.invoice_no, total: round2(r.total), due_amount: round2(r.due_amount),
      status: r.status, purchased_at: r.purchased_at, supplier_name: r.supplier_name ?? null,
    }));

    const expenses = this.all(
      `SELECT id, description, amount, expense_date, category FROM expenses
       WHERE description LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\' OR method LIKE ? ESCAPE '\\'
       ORDER BY expense_date DESC, id DESC LIMIT 4`, like, like, like
    ).map((r) => ({
      id: r.id, description: r.description, amount: round2(r.amount), expense_date: r.expense_date, category: r.category,
    }));

    return { products, customers, suppliers, sales, purchases, expenses };
  }

  getNotifications() {
    const low = [];
    let outOfStockCount = 0;
    for (const p of this.all('SELECT id, name, stock, unit, low_stock_level FROM products WHERE is_active = 1')) {
      const st = round6(p.stock);
      if (st <= 0) outOfStockCount += 1;
      else if (st <= p.low_stock_level) {
        low.push({ id: p.id, name: p.name, stock: st, unit: p.unit, low_stock_level: round6(p.low_stock_level) });
      }
    }
    low.sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name));

    let customersWithDue = 0; let customerDue = 0;
    for (const r of this.all(`SELECT ${CUSTOMER_DUE_SQL} AS due FROM customers c WHERE c.is_active = 1`)) {
      const d = round2(r.due);
      if (d > 0.005) { customersWithDue += 1; customerDue += d; }
    }
    let suppliersWithDue = 0; let supplierDue = 0;
    for (const r of this.all(`SELECT ${SUPPLIER_DUE_SQL} AS due FROM suppliers sp WHERE sp.is_active = 1`)) {
      const d = round2(r.due);
      if (d > 0.005) { suppliersWithDue += 1; supplierDue += d; }
    }
    return {
      lowStock: low.slice(0, 8), outOfStockCount, customersWithDue, suppliersWithDue,
      customerDue: round2(customerDue), supplierDue: round2(supplierDue), lowStockCount: low.length,
    };
  }

  /* ============================ backups ============================ */

  validateBackup(filePath) {
    if (!filePath || typeof filePath !== 'string') fail('No backup file was selected.');
    const p = path.resolve(filePath);
    let st;
    try { st = fs.statSync(p); } catch (_e) { fail('The selected backup file could not be found.'); }
    if (!st.isFile() || st.size < 100) fail('The selected file is not a valid HISAB backup.');
    let probe = null;
    try {
      probe = new DatabaseSync(p, { readOnly: true });
      const integrity = probe.prepare('PRAGMA integrity_check').all();
      const ok = integrity.length === 1 && String(integrity[0].integrity_check).toLowerCase() === 'ok';
      if (!ok) fail('The selected file failed the integrity check and cannot be restored.');
      const tables = new Set(probe.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
      const missing = REQUIRED_TABLES.filter((t) => !tables.has(t));
      if (missing.length) fail('The selected file is not a HISAB backup (required data tables are missing).');
      probe.prepare('SELECT COUNT(*) AS c FROM products').get();
      probe.prepare('SELECT COUNT(*) AS c FROM sales').get();
      probe.prepare('SELECT COUNT(*) AS c FROM purchases').get();
      probe.prepare('SELECT COUNT(*) AS c FROM settings').get();
    } catch (err) {
      if (err && err.isUserError) throw err;
      fail('The selected file is not a valid HISAB backup.');
    } finally {
      if (probe) { try { probe.close(); } catch (_e) { /* ignore */ } }
    }
    return { path: p, size: st.size, mtimeMs: st.mtimeMs };
  }

  backupTo(targetPath, options = {}) {
    if (!targetPath || typeof targetPath !== 'string') fail('Backup location is not set.');
    const unique = options.unique !== false; // default: never overwrite silently
    let target = path.resolve(targetPath);
    if (!/\.db$/i.test(target)) target += '.db';
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target)) {
      if (unique) {
        let n = 1;
        let candidate = target;
        while (fs.existsSync(candidate)) {
          n += 1;
          candidate = target.replace(/\.db$/i, `-${n}.db`);
        }
        target = candidate;
      } else {
        fs.rmSync(target, { force: true });
      }
    }
    this.conn.exec(`VACUUM INTO ${quoteSqlString(target)}`);
    try {
      this.validateBackup(target);
    } catch (err) {
      try { fs.rmSync(target, { force: true }); } catch (_e) { /* ignore */ }
      throw err;
    }
    const st = fs.statSync(target);
    return { path: target, size: st.size, createdAt: U.localDateTimeStr(new Date(st.mtimeMs)) };
  }

  runQuickBackup({ now = new Date() } = {}) {
    const dir = this.resolvedBackupDir();
    fs.mkdirSync(dir, { recursive: true });
    return this.backupTo(path.join(dir, `hisab-backup-${tsForFile(now)}.db`), { unique: true });
  }

  /** Auto backup on startup: at most once per 20h, keep newest 7. Returns path or null. */
  autoBackupIfDue({ now = new Date(), force = false } = {}) {
    fs.mkdirSync(this.autoBackupDir, { recursive: true });
    const existing = this._listDbFiles(this.autoBackupDir).sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (!force && existing.length && now.getTime() - existing[0].mtimeMs < AUTO_BACKUP_INTERVAL_MS) return null;
    let target = path.join(this.autoBackupDir, `hisab-auto-${tsForFile(now)}.db`);
    let n = 1;
    while (fs.existsSync(target)) {
      n += 1;
      target = path.join(this.autoBackupDir, `hisab-auto-${tsForFile(now)}-${n}.db`);
    }
    const res = this.backupTo(target, { unique: false });
    const all = this._listDbFiles(this.autoBackupDir).sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
    for (const f of all.slice(AUTO_BACKUP_KEEP)) {
      try { fs.rmSync(f.path, { force: true }); } catch (_e) { /* ignore */ }
    }
    return res.path;
  }

  /**
   * Restore a backup over the live database. Validates the candidate, takes a
   * safety backup of current data, swaps files atomically-ish, reopens and
   * migrates. On any failure the original database is kept and reopened.
   */
  restoreFrom(candidatePath) {
    const checked = this.validateBackup(candidatePath);
    const src = checked.path;
    if (path.resolve(src) === path.resolve(this.dbPath)) {
      fail('The selected file is the current database. Please choose a backup file to restore.');
    }

    fs.mkdirSync(this.autoBackupDir, { recursive: true });
    const safety = this.backupTo(path.join(this.autoBackupDir, `hisab-safety-${tsForFile(new Date())}.db`), { unique: true });

    const tmp = `${this.dbPath}.restore-tmp`;
    const old = `${this.dbPath}.restore-old`;
    try {
      fs.copyFileSync(src, tmp);
      this.validateBackup(tmp);
    } catch (_err) {
      try { fs.rmSync(tmp, { force: true }); } catch (_e) { /* ignore */ }
      fail('The selected backup could not be read for restore. Your current data was not changed.');
    }

    try { this.conn.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (_e) { /* ignore */ }
    this.close();
    let swapped = false;
    try {
      for (const suffix of ['-wal', '-shm']) {
        try { fs.rmSync(this.dbPath + suffix, { force: true }); } catch (_e) { /* ignore */ }
      }
      if (fs.existsSync(old)) fs.rmSync(old, { force: true });
      if (fs.existsSync(this.dbPath)) fs.renameSync(this.dbPath, old);
      fs.renameSync(tmp, this.dbPath);
      swapped = true;
      this._open();
      this._migrate();
      this._ensureDefaults();
      const qc = this.get('PRAGMA quick_check');
      if (!qc || String(qc.quick_check).toLowerCase() !== 'ok') throw new Error('quick_check failed');
    } catch (_err) {
      try { this.close(); } catch (_e) { /* ignore */ }
      try { fs.rmSync(tmp, { force: true }); } catch (_e) { /* ignore */ }
      for (const suffix of ['-wal', '-shm']) {
        try { fs.rmSync(this.dbPath + suffix, { force: true }); } catch (_e) { /* ignore */ }
      }
      try {
        if (swapped && fs.existsSync(old)) {
          fs.rmSync(this.dbPath, { force: true });
          fs.renameSync(old, this.dbPath);
        }
      } catch (_e) { /* ignore */ }
      try { this._open(); } catch (_e) { /* ignore */ }
      fail('The backup could not be restored. Your original data is unchanged.');
    }
    try { if (fs.existsSync(old)) fs.rmSync(old, { force: true }); } catch (_e) { /* ignore */ }
    return { restored: true, safetyBackup: safety.path, sourceFile: src };
  }
}

const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function tsForFile(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

module.exports = {
  HisabDB,
  DEFAULT_SETTINGS,
  DEFAULT_CATEGORIES,
  REQUIRED_TABLES,
  ...U,
};
