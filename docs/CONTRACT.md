# HISAB — Build Contract (Backend)

Project root: `C:\Users\TECH ZONE\Documents\Default Project\hisab`

HISAB is an offline-first Windows desktop app (Electron 45, Node 24.24 built-in `node:sqlite`, vanilla ES modules, **zero runtime npm dependencies**) for small grocery / general stores in Bangladesh. Currency ৳, languages English (`en`, default) + Bangla (`bn`). Hind Siliguri fonts are local. 100% offline. Do not rename files, IPC methods, payload fields, or response fields without telling the lead.

## Ownership
- **Backend agent:** `src/main/main.js`, `src/main/database.js`, `src/main/printable.js`, `src/main/reports.js`, `src/main/exports.js`, `src/preload.js`, `tests/db.test.js`. You may add helper files under `src/main/`.
- Lead: package.json, assets, README, CI, installer, renderer shell, integration.
- Renderer agents: `src/renderer/**`.

## Electron / runtime facts (verified)
- `require('node:sqlite')` works in Electron 45.8.2 / Node 24.24.0 (`DatabaseSync`, `db.exec`, `db.prepare().run/get/all`, `stmt.run()` returns `{changes, lastInsertRowid}`). No native modules. Do NOT add runtime dependencies.
- Use CommonJS in main/preload. `nodeIntegration:false`, `contextIsolation:true`.
- Renderer files are plain `<script type="module">`, loaded from `src/renderer/index.html` via `win.loadFile`.

## Preload bridge
`src/preload.js` exposes:
```js
contextBridge.exposeInMainWorld('hisab', {
  invoke: (method, payload) => ipcRenderer.invoke('hisab:invoke', method, payload),
  on: (channel, cb) => { /* optional; only allow whitelisted channels */ }
});
```
Main registers **one** `ipcMain.handle('hisab:invoke', async (_event, method, payload) => ...)`, dispatches to a method map, and always returns `{ ok: true, data }` or `{ ok: false, error: '<human readable message>' }`. Log unexpected errors to console and return clean messages. Renderer helper unwraps `data` and throws `Error(error)`.

## Data location & safety
- `app.setName('HISAB')`. In packaged & dev, data dir = `process.env.HISAB_DATA_DIR || app.getPath('userData')`; DB at `<dataDir>/data/hisab.db`. Ensure directories exist.
- SQLite pragmas: `journal_mode=WAL`, `synchronous=FULL`, `foreign_keys=ON`, `busy_timeout=5000`. Local timestamps as strings: dates `YYYY-MM-DD`, datetimes `YYYY-MM-DD HH:mm:ss` (local time helpers in JS; do not use UTC for business dates).
- Every financial mutation in `BEGIN IMMEDIATE ... COMMIT` with rollback on error. Re-read products/prices server-side; never trust client totals. Round money with `Math.round(x*100)/100`, quantities up to 6 decimals (round6). Reject NaN/Infinity, negative amounts, zero/negative quantities, invalid stock changes with clear messages.
- Backups: `VACUUM INTO` (escape path quotes) to a timestamped file; validate restore candidate (`PRAGMA integrity_check`, required tables) before replacing; automatic safety backup of current DB before restore; close DB, remove `-wal`/`-shm`, copy, reopen, migrate. Restore must return clean error and keep original DB if candidate invalid. Auto safety backup on startup at most once per 20h into `<dataDir>/auto-backups/` (keep newest 7). Manual backup folder default `<Documents>/HISAB Backups`, override stored in setting `backup_dir`; `backup.run quick` writes there. Filename `hisab-backup-YYYY-MM-DD_HH-mm-ss.db` (add suffix if collision).
- On startup create schema if missing and defaults. Default categories: Grocery, Beverages, Dairy, Snacks, Household, Personal Care, Stationery, Other. Default settings: `shop_name: 'আমার দোকান'`, `shop_address: ''`, `shop_phone: ''`, `owner_name: ''`, `invoice_prefix: 'INV'`, `language: 'en'`, `low_stock_threshold: '5'`, `backup_dir: ''` (empty = default Documents/HISAB Backups). Settings table key/value TEXT; `app.bootstrap` returns settings as string map (renderer parses numbers) plus `meta`.

## Schema (minimum; add indexes/columns as needed)
- `settings(key PK, value)`
- `categories(id PK, name UNIQUE COLLATE NOCASE, created_at)`
- `products(id PK, name, sku UNIQUE, category_id, unit DEFAULT 'pcs', purchase_price, sale_price, stock DEFAULT 0, low_stock_level DEFAULT 5, is_active DEFAULT 1, created_at, updated_at)`
- `customers(id PK, name, phone, address, opening_due DEFAULT 0, is_active DEFAULT 1, created_at, updated_at)`
- `suppliers(id PK, name, phone, address, opening_due DEFAULT 0, is_active DEFAULT 1, created_at, updated_at)`
- `sales(id PK, invoice_no UNIQUE, customer_id NULL, subtotal, discount, total, paid, due_amount, payment_method, note, status 'completed'|'void' DEFAULT 'completed', sold_at DATETIME, created_at, voided_at NULL)`
- `sale_items(id PK, sale_id FK ON DELETE CASCADE, product_id, product_name, quantity, unit, unit_price, purchase_price, subtotal)`
- `purchases(id PK, invoice_no UNIQUE, supplier_id, subtotal, total, paid, due_amount, payment_method, note, status 'completed'|'void' DEFAULT 'completed', purchased_at DATETIME, created_at, voided_at NULL)`
- `purchase_items(id PK, purchase_id FK ON DELETE CASCADE, product_id, product_name, quantity, unit, unit_cost, subtotal)`
- `customer_payments(id PK, customer_id, amount, method, note, paid_at DATETIME, created_at)`; `supplier_payments` same with supplier_id.
- `expenses(id PK, category, description, amount, method, expense_date DATE, created_at, updated_at)`
- `stock_movements(id PK, product_id, change, type, reference_type NULL, reference_id NULL, note, created_at)`
- Customer due = `opening_due + SUM(completed sales.due_amount) - SUM(customer_payments.amount)`. Supplier payable = `opening_due + SUM(completed purchases.due_amount) - SUM(supplier_payments.amount)`. (Can be negative after voiding a settled sale; UI calls that Advance. Never block queries.) Round outputs to 2 decimals.
- Products are never hard-deleted: `products.archive` sets `is_active=0`; restore sets 1. Customers/suppliers: archive blocked while due/payable > 0.005, otherwise soft delete; restore allowed.
- Voiding a sale: mark `status='void'`, `voided_at`, restore each product stock, add `stock_movements` (`sale_void`). Exclude void sales from all summaries/charts/dues. Voiding a purchase: mark void, restore stock by subtracting purchased quantities, reject if any product's current stock < purchased qty (clear message naming product), add movements (`purchase_void`). Exclude void purchases from summaries/payables.
- Creating a sale: validate customer active if given; if `due_amount > 0` a customer is required; each product active with enough stock; totals computed from DB `sale_price`; `discount` 0..subtotal; `paid` 0..total; invoice no `${prefix}-${YYYYMMDD}-${0001}` (sequence per day per table, using max existing suffix for that date). Stock decrement atomic with `WHERE stock >= ?` and check changes. Insert `stock_movements` (`sale`, reference sale id). If `paid == 0 && due > 0`, payment_method may be `'Due'`; otherwise as given. Return detail.
- Creating a purchase: supplier required & active; each product active; qty>0; `unit_cost >= 0`; increment stock; insert movements (`purchase`); update product `purchase_price` to the latest unit_cost and `updated_at`; totals server-side; paid 0..total; invoice prefix `PUR-${YYYYMMDD}-${0001}`; due computed. Return detail.
- Payment receive: amount>0, amount <= customer due + 0.005 (else error), customer active, record payment, return `{id, due: newDue}`. Suppliers analogous.
- Expense save: amount>0, category & description non-empty, date required valid YYYY-MM-DD; edit by id; delete hard with validation.
- Product save: name required; sku (trim, optional→null; unique, validate); category optional; unit required; prices >= 0; sale_price should not be forced > purchase_price (allow any >=0); `low_stock_level >= 0`; on create stock >= 0 allowed and if >0 insert `stock_movements` (`opening`); on edit stock is NOT changed by save. `adjustStock`: change non-zero, resulting stock >= 0, insert movement (`adjustment`).
- Search/filter safety: use bound parameters. Sort columns whitelisted.

## IPC methods (exact names, payloads, responses)
All monetary fields are numbers; dates as strings. All list endpoints apply filters server-side where specified.

1. `app.bootstrap` `{}` → `{ settings: Record<string,string>, categories:[{id,name}], meta:{ version, dbPath, dataDir, backupDir (resolved), lastBackupAt (ISO/local string|null), autoBackupDir } }`. `lastBackupAt` = newest backup mtime in backupDir or null. Use `app.getVersion()`.
2. `settings.update` partial settings object (only allow known keys: shop_name, shop_address, shop_phone, owner_name, invoice_prefix, language, low_stock_threshold, backup_dir) → full updated `settings` map. Validate language in en/bn, low_stock_threshold >=0.
3. `categories.list` `{}` → `[{id,name,product_count}]`; `categories.create {name}` → `{id,name}` (reject duplicate/empty).
4. `dashboard.get {period:'week'|'month'|'year'}` → see Dashboard shape below.
5. `products.list {search?, category_id?, stock_filter?:'all'|'low'|'out'|'archived'}` → `{ items:[{id,name,sku,category_id,category_name,unit,purchase_price,sale_price,stock,low_stock_level,is_active,profit_margin,stock_status:'ok'|'low'|'out'|'archived',sold_qty,created_at,updated_at}], summary:{total_active, total_archived, low_stock, out_of_stock, stock_cost_value, stock_retail_value} }`. stock_status: inactive → 'archived'; stock<=0 → 'out'; stock<=low_stock_level → 'low'; else 'ok'. `low` excludes out. `sold_qty` = sum completed sale_items quantity all time. Default filter all = active products only (name asc). search matches name/sku/category.
6. `products.save {id?, name, sku?, category_id?, unit, purchase_price, sale_price, stock?, low_stock_level}` → full product row (with category_name). `products.archive {id}` → `{id,is_active:0}`; `products.restore {id}` → `{id,is_active:1}`; `products.adjustStock {id, change, note}` → updated product row.
7. `sales.create {customer_id?, items:[{product_id, quantity}], discount?, paid, payment_method, note?}` → `{ sale:{...all sale columns, customer_name, customer_phone}, items:[{id,product_id,product_name,unit,quantity,unit_price,purchase_price,subtotal}], shop:{shop_name,shop_address,shop_phone,owner_name,language} }`. `sales.list {range?:'today'|'week'|'month'|'all', search?, status?:'all'|'paid'|'due'|'void'}` → `{items:[{id,invoice_no,sold_at,customer_id,customer_name,customer_phone,subtotal,discount,total,paid,due_amount,payment_method,status,items_count,total_qty}], totals:{count,total,paid,due,voided}}` (totals over filtered rows; newest first). `sales.get {id}` → same detail shape as create. `sales.void {id}` → `{id,status:'void'}`. `sales.printReceipt {id}` → `{printed:boolean, canceled?:boolean}` (real OS print dialog via hidden window). `sales.saveReceiptPdf {id}` → `{path}` or `{canceled:true}`.
8. `purchases.create {supplier_id, items:[{product_id, quantity, unit_cost}], paid, payment_method, note?}` → `{ purchase:{...,supplier_name,supplier_phone,items_count?}, items:[{id,product_id,product_name,unit,quantity,unit_cost,subtotal}] }`. `purchases.list {range?, search?, status?}` → `{items:[{id,invoice_no,purchased_at,supplier_id,supplier_name,supplier_phone,total,paid,due_amount,payment_method,status,items_count,total_qty}], totals:{count,total,paid,due,voided}}`. `purchases.get {id}` → detail (purchase + items + supplier_name/phone). `purchases.void {id}` → `{id,status:'void'}`.
9. `customers.list {search?, filter?:'all'|'due'|'clear'|'archived'}` → `{items:[{id,name,phone,address,opening_due,due,total_spent,orders_count,last_purchase,is_active,created_at}], summary:{total_active,total_due,with_due,clear,new_this_month}}`. `due` can be negative (advance); with_due counts due>0.005; clear count due<=0.005. Default filter all = active. `customers.save {id?,name,phone?,address?,opening_due?}` → customer row with due. `customers.archive {id}` → `{id,is_active:0}` (reject if due>0.005: "Customer has an outstanding due of ৳ X. Collect it before archiving."); `customers.restore {id}`. `customers.ledger {id}` → `{customer:{id,name,phone,address,opening_due,due,total_spent,orders_count,is_active,created_at}, entries:[{kind:'opening'|'sale'|'payment', id:null|number, date, ref, description, method, note, debit (sale total due increase), credit (payment amount), amount, due_amount, status, paid, total}]}` newest first (include void sales? Only completed sales; payments all. Opening entry if opening_due>0). `customers.receivePayment {customer_id, amount, method, note?, paid_at?}` → `{id, due}`.
10. `suppliers.*`: mirror customers exactly: `suppliers.list` (same filters/summary fields), `suppliers.save`, `suppliers.archive`, `suppliers.restore`, `suppliers.ledger` (entries kinds opening/purchase/payment; purchase debit etc.), `suppliers.pay {supplier_id, amount, method, note?, paid_at?}` → `{id, due}`.
11. `expenses.list {range?:'all'|'today'|'this_month'|'last_month'|'this_year', from?, to?, category?, search?}` `from/to` override range when both provided. → `{items:[{id,category,description,amount,method,expense_date,created_at}], summary:{today,this_month,total_filtered,count_filtered,by_category:[{category,total}]}}`. `expenses.save {id?,category,description,amount,method,expense_date}` → row. `expenses.delete {id}` → `{id}`.
12. `reports.get {from, to}` → see Reports shape. `reports.exportPdf {from,to}` → `{path}`|`{canceled:true}` (save dialog default `HISAB-Report-YYYY-MM-DD-to-YYYY-MM-DD.pdf`; real vector PDF via hidden BrowserWindow `printToPDF`, embedded Hind Siliguri for Bangla, localized by current setting language, premium clean report layout with summary, breakdown, top products, dues, low stock). `reports.exportCsv {from,to}` → `{path}`|`{canceled:true}` (sectioned CSV: Summary, Daily/Buckets, Payment methods, Top products, Expenses by category, Customer dues, Supplier dues, Low stock). CSV must start with UTF-8 BOM for Excel Bangla support.
13. `exports.csv {type:'products'|'sales'|'purchases'|'expenses'|'customers'|'suppliers', filters?:object}` → `{path}`|`{canceled:true}`. Save dialog; filename `HISAB-<type>-YYYY-MM-DD.csv`. BOM + RFC4180 escaping. Apply same filters as corresponding list endpoint.
14. `search.global {query}` → `{ products:[{id,name,sku,stock,unit,sale_price,category_name,is_active}], customers:[{id,name,phone,due}], suppliers:[{id,name,phone,dueOrPayable}], sales:[{id,invoice_no,total,due_amount,status,sold_at,customer_name}], purchases:[{id,invoice_no,total,due_amount,status,purchased_at,supplier_name}], expenses:[{id,description,amount,expense_date,category}] }` (max 4 each, query length >=1, LIKE escaped, active products/parties with search archived too? active only).
15. `notifications.get {}` → `{ lowStock:[{id,name,stock,unit,low_stock_level}], outOfStockCount, customersWithDue, suppliersWithDue, customerDue, supplierDue, lowStockCount }` (lowStock = active with stock>0 and stock<=low_stock_level, sorted stock asc, max 8; counts include all low (including out? keep lowStockCount = active stock>0 && stock<=level)).
16. `backup.chooseFolder {}` → `{backupDir}` (folder picker, default current backupDir; if chosen save setting backup_dir and return resolved path; canceled → `{canceled:true}`). `backup.run {mode:'quick'|'saveAs'}` → `{path, createdAt}`|`{canceled:true}` (`quick` into configured/default backup folder; `saveAs` save dialog default filename). `backup.restore {}` → `{restored:true, safetyBackup, sourceFile}`|`{canceled:true}` (open dialog; validate; auto safety backup; replace; reopen; return). `backup.openFolder {}` → `{opened:boolean}` opens backup dir (shell.openPath; create dir first). `backup.list {}` → `{dir, files:[{name,path,size,mtime}]}` newest first max 20 (helpful for settings page).
17. `app.openDataFolder {}` → `{opened:boolean}`.
18. `app.info {}` → `{version,dataDir,dbPath,autoBackupDir}`.

## Dashboard shape (`dashboard.get`)
```
{
  period, range:{from,to,prevFrom,prevTo,label},
  buckets:[{key,label,weekday?,sales,collected,due,profit}],   // week: 7 days Mon..Sun of current week; month: 5/6 chunks of days labelled "1–5" style (or daily if <=7 days in month); year: 12 months "Jan".."Dec". sales = completed sales total, collected = paid, due = due_amount, profit = total - COGS.
  revenue:{total, prevTotal, deltaPct, count, avgOrder, cogs, grossProfit, expenses, netProfit},
  // total/prevTotal over selected period vs comparable previous period (week: previous 7 days; month: previous calendar month; year: previous year). deltaPct null when prevTotal=0.
  customers:{totalActive, newThisPeriod, withDue, clear, duePct, totalDue},
  today:{sales, orders, profit},
  trend:[{date,label,value}], // last 7 days daily sales ending today
  topProducts:[{product_id,name,quantity,revenue,sharePct}], // top 4 by revenue in period; [] if none
  recentActivity:[{kind:'sale'|'payment'|'purchase'|'expense', id, title, subtitle, amount, tone:'paid'|'due'|'info'|'expense', at}], // latest 5 completed sales, customer payments, purchases, expenses sorted newest first
  productTable:[{id,name,category_name,unit,stock,low_stock_level,purchase_price,sale_price,margin_pct,sold_qty,stock_status}], // top 5 active products by sold_qty in period, then fill with products with highest stock? If no sold products, first 5 by stock desc; [] only if no active products.
  lowStockCount, outOfStockCount, productCount,
  isEmpty:{noProducts, noSales} // booleans for onboarding
}
```
- `bucket.label` English short (Mon/Tue or "1–5" or Jan). Backend returns English labels; renderer can localize month/week if needed (acceptable English short labels).
- Period definitions: week = Monday..Sunday of current week (include future days in buckets with zero until Sunday); month = calendar month (buckets cover all days, 5-day chunks unless month has 28 days → 7-day chunks? Simply: number of buckets = ceil(daysInMonth/5) (5 or 6), label "1–5" using en dash); year = Jan..Dec.

## Reports shape (`reports.get`)
```
{
  range:{from,to,days},
  summary:{sales_total, sales_count, cogs, gross_profit, expenses_total, net_profit, discounts, collected, credit_sales, avg_sale, purchases_total, payments_received},
  buckets:[{key,label,sales,collected,due,cogs,profit,expenses}], // daily if days<=45, else monthly (YYYY-MM, label "Jan 2026")
  payment_methods:[{method,total,count}], // completed sales grouped by payment_method
  top_products:[{product_id,name,quantity,revenue,cost,profit}], // top 8 by revenue
  expense_breakdown:[{category,total}],
  low_stock:[{id,name,stock,unit,low_stock_level}],
  customer_dues:[{id,name,phone,due}] (due>0, desc, top 10),
  supplier_dues:[{id,name,phone,due: payable}] (payable>0, desc, top 10),
  counts:{products, customers, suppliers, low_stock, out_of_stock}
}
```
- cogs from completed sale_items `quantity * purchase_price` where sale sold_at date in range. expenses_total from expenses in range. gross_profit = sales_total - cogs. net_profit = gross_profit - expenses_total. collected = sum sales.paid. credit_sales = sum due_amount. payments_received = customer_payments in range. purchases_total = completed purchases total in range. Date ranges inclusive by local date. Range validation: from<=to, valid dates, reject ranges > 3660 days.
- PDF & CSV use `reports.get` numbers so they match the UI exactly.

## main.js requirements
- `app.requestSingleInstanceLock()`; second instance focuses existing window. Create BrowserWindow 1440×900, minWidth 1180, minHeight 720, `backgroundColor:'#F1F5FA'`, `show:false` then `ready-to-show`, `title:'HISAB'`, icon path `assets/icon.ico` (exists later; join `path.join(__dirname,'..','..','assets','icon.ico')`).
- `titleBarStyle:'hidden'`, `titleBarOverlay:{ color:'#F1F5FA', symbolColor:'#111827', height:38 }`; `autoHideMenuBar:true`; `Menu.setApplicationMenu(null)`. `webPreferences:{ preload: path.join(__dirname,'..','preload.js'), contextIsolation:true, nodeIntegration:false, sandbox:false, spellcheck:false }`.
- Block navigation & new windows (`setWindowOpenHandler` deny, `will-navigate` prevent external). Deny all `http/https` requests and permissions (`session.defaultSession.webRequest.onBeforeRequest` cancel http/https/ws; renderer loads file:// only). App works with zero network.
- Quit cleanly on window-all-closed (except macOS), close DB on `before-quit` after flushing/checkpoint.
- App icon shown in taskbar. Set `app.setAppUserModelId('com.hisab.shop')`.
- Print/PDF hidden windows must use `sandbox:true`, no preload, data URL or temp file; never allow navigation. Receipt & report HTML use embedded base64 woof2 fonts from `src/renderer/assets/fonts/hind-siliguri-{400,600,700}-normal.woff2` (Bengali + Latin files; define @font-face with unicode-range or just load both under same weight — for PDF either works; keep PDF text selectable).
- For receipt print: hidden BrowserWindow + load URL + `webContents.print({silent:false, printBackground:true}, cb)`, resolve `{printed:ok, canceled:!ok}` then close. For save PDF: `printToPDF({printBackground:true, pageSize:'A4', preferCSSPageSize:true})`, write file, close hidden window always.
- Error surface: friendly messages only, e.g. `Not enough stock for "Sugar 1kg". Available: 3 pcs.`; wrap DB errors; never expose stack.

## Tests (required)
`tests/db.test.js` using `node:test` + `node:assert/strict`, import the pure DB class/functions from `database.js` (design database.js so it does NOT require `electron`; testable with temp directory). Minimum tests:
- schema/settings/categories bootstrap
- product create/edit validation/archive/stock adjust
- sale create updates stock, computes totals, partial payment, customer due; rejects insufficient stock, missing customer for due, discount > subtotal, overpayment; invoice numbers unique/sequential
- customer payment reduces due; overpayment rejected; archive blocked with due; ledger entries
- purchase create updates stock & purchase_price; supplier payable; supplier payment; void purchase blocked when stock sold, allowed otherwise
- sale void restores stock & removes due from summaries
- expenses CRUD + filtering
- dashboard + reports totals reconcile with seeded sample data
- backup quick + restore roundtrip (modify data, restore backup, old data back) — implement DB backup/restore methods accepting explicit target paths so testable without Electron dialogs.
Run `npm test` from project root; it must pass with zero skipped.
