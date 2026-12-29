<div align="center">

<img src="assets/icon.png" alt="HISAB app icon" width="104" />

# HISAB

### Offline-first billing, stock & khata for Bangladeshi grocery shops

**Windows 10 / 11 · 100% offline · Local SQLite database · English + বাংলা · ৳ Taka**

[![Download for Windows](https://img.shields.io/badge/Download-HISAB%20Setup%20.exe-2F8BFF?style=for-the-badge&logo=windows11&logoColor=white)](https://github.com/ahmad15earn/hisab/releases/latest/download/HISAB-Setup-1.0.0.exe)
[![Latest release](https://img.shields.io/github/v/release/ahmad15earn/hisab?style=flat-square&label=Latest%20release)](https://github.com/ahmad15earn/hisab/releases/latest)
[![Build Windows Installer](https://img.shields.io/github/actions/workflow/status/ahmad15earn/hisab/build.yml?branch=main&label=Build%20%26%20Release)](https://github.com/ahmad15earn/hisab/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-101114?style=flat-square)](LICENSE)

</div>

![HISAB dashboard](docs/screenshots/dashboard.png)

HISAB is a fast, friendly desktop application for small grocery shops and general stores in Bangladesh. It runs entirely on your computer — no internet, no account, no monthly fee. Record sales, manage stock, track customer dues (খাতা), log expenses, and export professional reports in one click.

---

## ১. সহজে ইনস্টল করুন (বাংলায়)

১. উপরের **Download HISAB Setup .exe** বাটনে ক্লিক করে `HISAB-Setup-1.0.0.exe` ফাইলটি নামান।
২. ফাইলটিতে ডাবল-ক্লিক করুন। Windows জিজ্ঞেস করলে **More info → Run anyway** চাপুন (অ্যাপটি ওপেন-সোর্স, তবে এখনও কোড-সাইনিং সার্টিফিকেট নেই)।
৩. ইনস্টলার শেষ হলে **Finish** চাপুন — HISAB নিজে থেকেই খুলে যাবে। ডেস্কটপ ও স্টার্ট মেনুতে **HISAB** শর্টকাট তৈরি হবে।
৪. অ্যাপটি চালু থাকা অবস্থায় টাস্কবারের আইকনে ডান-ক্লিক করে **Pin to taskbar** চাপুন। এরপর প্রতিদিন টাস্কবার থেকে এক ক্লিকেই HISAB খুলবে।
৫. প্রথমেই **Settings → Shop profile**-এ দোকানের নাম, ফোন ও ঠিকানা লিখে রাখুন। তারপর **Products** পেজ থেকে পণ্য যোগ করুন এবং **Sales** থেকে বিক্রি শুরু করুন।

> **কোনো ইন্টারনেট, Node.js, Python বা অ্যাকাউন্ট লাগবে না।** ইনস্টল করার পর অ্যাপটি সম্পূর্ণ অফলাইনে কাজ করে। আপনার সব তথ্য এই কম্পিউটারেই সুরক্ষিত থাকে।

**জরুরি:** যেকোনো বড় পরিবর্তনের আগে এবং নিয়মিত **Settings → Backup & restore → Quick Backup** চাপুন। ব্যাকআপ ফাইলটি পেনড্রাইভ বা অন্য কম্পিউটারে রেখে দিন।

---

## 2. Install on Windows (English)

### Requirements
- Windows 10 or Windows 11 (64-bit)
- ~250 MB free disk space
- No Node.js, Python, database server or internet connection required

### Steps
1. Open **[Releases](https://github.com/ahmad15earn/hisab/releases/latest)** and download **`HISAB-Setup-1.0.0.exe`**, or click the download badge above. You can also download the same installer from the **Actions → Build Windows Installer → Artifacts** section of this repository.
2. Double-click the downloaded `.exe`.
3. Windows SmartScreen may show *"Windows protected your PC"* because this community build is not code-signed yet. Click **More info → Run anyway**.
4. Choose an installation folder (or keep the default) and click **Install**. The installer creates Desktop and Start Menu shortcuts.
5. Launch **HISAB**, right-click its taskbar icon and choose **Pin to taskbar**.
6. Open **Settings & Backup → Shop profile**, enter your shop details and save. Then add your products in **Products** and start billing in **Sales**.

To update later, download the newer installer from Releases and install it over the old version. Your database in `%APPDATA%\HISAB` is kept.

> **Verify your download:** every release includes `SHA256SUMS.txt`. Compare the SHA-256 hash shown in the release notes with `Get-FileHash .\HISAB-Setup-1.0.0.exe -Algorithm SHA256` in PowerShell.

---

## 3. What HISAB can do

| Area | What you get |
| --- | --- |
| **Overview dashboard** | Bento-grid dashboard with live sales analytics, collected vs due chart, top products donut, recent activity, black customers card, sky-blue revenue card, today's sales trend, product performance table, low-stock count and one-click report export. |
| **Sales / POS billing** | Fast product picker with search, barcode/SKU entry and category filters; cart with quantity steppers, discount, paid amount, Cash / bKash / Nagad / Card, due sales against a customer; stock decreases automatically; printable receipt and receipt PDF; full sales history with search, date filters and safe void (restores stock). |
| **Products & inventory** | Add, edit, archive and restore products; categories, units, purchase price, selling price, low-stock level; stock adjustments with reason & audit trail; low/out-of-stock warnings; CSV export; stock value summaries. |
| **Purchases** | Buy stock from suppliers, update stock and latest purchase cost automatically, track paid/due amounts, purchase history, void protection when goods are already sold. |
| **Customers (খাতা)** | Customer profiles, opening due, automatic due calculation from credit sales and payments, receive payment by Cash/bKash/Nagad/Bank, complete ledger, advance balance display, CSV export. |
| **Suppliers** | Supplier profiles, payable tracking, pay supplier, purchase ledger, archive protection while dues remain. |
| **Expenses** | Record rent, utilities, transport, salary, packaging, maintenance, tea & food and more; date/category/search filters; edit & delete with confirmation; CSV export. |
| **Reports** | Any date range: sales, COGS, gross profit, expenses, net profit, collected, credit sales, purchases, payment method mix, expense breakdown, top products, customer dues, supplier payables and low stock. Export to **PDF** (with Bangla font embedded) or **CSV** (Excel-friendly, UTF-8 BOM). |
| **Backup & restore** | Quick backup to your chosen folder, Save Backup As, restore from any HISAB backup with validation, automatic safety backup before restore, automatic daily safety copies, open data/backup folders. |
| **Desktop experience** | Built for desktop screens, custom title bar, keyboard shortcuts, command-palette global search, notification centre, English ⇄ বাংলা toggle, ৳ Taka with South-Asian number grouping (১,২৫,০০০ in Bangla). |

### Offline & privacy by design
- **100% local & offline** — every operation, calculation, search, chart, report and export works with no network. Remote HTTP/HTTPS traffic and new windows are blocked at the Electron session level; there are no CDNs, analytics, telemetry or remote fonts.
- **Local SQLite database** — uses SQLite (WAL journal, `synchronous=FULL`, foreign keys) stored in your Windows AppData folder. All multi-step operations run in transactions, so an unexpected shutdown cannot leave half-posted sales or stock.
- **Data never leaves your computer** — no login, no cloud, no background service. Nothing is uploaded to GitHub or anywhere else.

### Where your data lives
| Item | Location |
| --- | --- |
| Live database | `%APPDATA%\HISAB\data\hisab.db` |
| Automatic safety backups (last 7) | `%APPDATA%\HISAB\auto-backups\` |
| Quick backups (default) | `Documents\HISAB Backups\` (change anytime in Settings) |
| Pre-restore safety backup | `%APPDATA%\HISAB\safety-backups\` |
| App settings | Stored inside the same SQLite database (shop profile, language, backup folder) |

Uninstalling HISAB **does not delete** your data or backups. To make a full manual copy, use **Settings → Quick Backup**.

---

## 4. Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl + K` or `F3` | Global search (products, customers, suppliers, invoices, expenses) |
| `F2` | New sale (POS) |
| `F4` | New purchase |
| `Ctrl + 1` … `Ctrl + 9` | Jump to Overview, Sales, Products, Purchases, Customers, Suppliers, Expenses, Reports, Settings |
| `Esc` | Close dialog / popover |

In the POS product search, type a SKU/barcode and press `Enter` to add that product to the cart.

---

## 5. Daily workflow for a shop

1. **Add products** → Products → *Add Product*. Enter buying price, selling price, unit and opening stock. Set a low-stock level (for example 5 pcs) to get warnings.
2. **Buy stock** → Purchases → *New Purchase*. Pick supplier, add products with quantity and cost, enter paid amount. Stock and supplier payable update automatically.
3. **Sell** → Sales → tap products, choose customer if giving credit (due), enter discount/paid, then *Complete Sale*. Stock is reduced and invoice is stored. Print or save the receipt.
4. **Collect dues** → Customers → *Receive Due* or open *Ledger*. Customer balance updates from payments and credit sales.
5. **Expenses** → record daily shop costs so the Reports net profit is accurate.
6. **Backup** → Settings → *Quick Backup* after a busy day, and copy backups to a USB drive weekly.

---

## 6. Screenshots

| Dashboard | Sales / POS |
| --- | --- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Sales](docs/screenshots/sales.png) |

| Products | Reports |
| --- | --- |
| ![Products](docs/screenshots/products.png) | ![Reports](docs/screenshots/reports.png) |

| Customers | Suppliers |
| --- | --- |
| ![Customers](docs/screenshots/customers.png) | ![Suppliers](docs/screenshots/suppliers.png) |

| Purchases | Expenses |
| --- | --- |
| ![Purchases](docs/screenshots/purchases.png) | ![Expenses](docs/screenshots/expenses.png) |

| New Purchase | Settings & Backup |
| --- | --- |
| ![New Purchase](docs/screenshots/purchases-slip.png) | ![Settings](docs/screenshots/settings.png) |

> Screenshots use a demo shop database generated only for documentation. The app itself starts clean with no fake sales.

---

## 7. For developers

### Tech stack
- **Electron 45** (Chromium + Node 24.24) — native Windows desktop window, custom title bar overlay, no browser needed.
- **SQLite** via Node's built-in `node:sqlite` (`DatabaseSync`) — zero native modules, zero `node-gyp` builds, fast startup.
- **Vanilla HTML/CSS/ES modules** — no framework, no bundler, no runtime dependencies. Icons are hand-drawn inline SVG, charts are generated SVG.
- **Hind Siliguri** font bundled locally (Bengali + Latin, weights 400–700).
- **electron-builder** NSIS installer (x64).

### Repository layout
```
src/main/        Electron main process, SQLite database layer, IPC, reports, PDF/receipt printing, exports
src/preload.js   contextBridge API (window.hisab.invoke)
src/renderer/    index.html, CSS, icons, charts, i18n, UI helpers, app shell, page modules
assets/          App icon (SVG, PNG, ICO)
docs/            Build contract + screenshots
tests/           node:test suite for database/business rules (runs without Electron)
scripts/         Dev-only demo data seeding helper
.github/         GitHub Actions workflow: test → build installer → publish release
```

### Commands
```bash
npm ci          # install dev dependencies (Node 24+ recommended)
npm start       # launch the desktop app with Electron
npm test        # run SQLite/business-rule tests with node:test
npm run build   # build release/HISAB-Setup-1.0.0.exe (NSIS, x64)
```
Set `HISAB_DATA_DIR` to use an isolated data directory (handy for tests):
```powershell
$env:HISAB_DATA_DIR = "$env:TEMP\hisab-test"; npm start
```

### Architecture notes
- The renderer has **no Node access**. Everything goes through one whitelisted IPC channel; main validates inputs and recomputes every total on the server side.
- Sales, purchases, payments, stock adjustments and voids run in `BEGIN IMMEDIATE` transactions and write an audit row to `stock_movements`.
- Customer dues and supplier payables are derived from the ledger (`opening + credit sales − payments`), not stored as mutable totals, so history always reconciles.
- Backups use `VACUUM INTO`, producing a compact consistent snapshot even while WAL is active. Restores verify `PRAGMA integrity_check` before replacing the live file and always save a safety backup first.
- Report PDFs and receipts are rendered by a hidden Electron window with embedded fonts and real `printToPDF` / `webContents.print()` so Bangla text is embedded and selectable offline.
- The UI is styled like a modern minimalist **bento dashboard**: white rounded cards on a soft blue-white canvas, sky-blue accent, black feature cards, generous whitespace, lightweight motion and reduced-motion support.

### Continuous integration & releases
`.github/workflows/build.yml` runs on every push/PR and on version tags:
1. `npm ci` (with Node 24)
2. `npm test`
3. `npm run build` → NSIS `.exe`
4. uploads `HISAB-Windows-Installer` as a workflow artifact
5. when a tag like `v1.0.0` is pushed, creates a GitHub Release and attaches the installer + `SHA256SUMS.txt`

To publish a new version:
```bash
npm version patch --no-git-tag-version   # or edit package.json version
git commit -am "Release v1.0.1"
git tag v1.0.1
git push origin main --tags
```
GitHub Actions then builds and publishes the installer automatically. **No secrets, tokens, `.env` files or database files are stored in this repository.** The workflow uses only the automatically provided `GITHUB_TOKEN`.

---

## 8. Troubleshooting

| Problem | Solution |
| --- | --- |
| Windows shows "Windows protected your PC" | Click **More info → Run anyway**. The installer is not code-signed yet. |
| App opens with old data after reinstall | That is intentional: your database lives in `%APPDATA%\HISAB` and survives updates/reinstalls. Restore a backup from Settings if needed. |
| Backup folder cannot be written | Settings → Backup & restore → **Choose folder** and pick a writable folder such as Documents or a USB drive. |
| Report PDF has missing Bangla text | Make sure you are on the latest release. PDFs embed the bundled Hind Siliguri font locally. |
| Forgot to back up / moved to a new PC | Install HISAB on the new PC → Settings → **Restore from Backup…** → choose your `.db` backup file. |
| Need to verify offline operation | Disconnect internet/Wi-Fi and use every page, search, report, backup and export — all functions work. |

---

## 9. License

MIT © 2026 HISAB. Built for shop owners in Bangladesh.
