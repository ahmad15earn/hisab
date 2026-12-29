'use strict';

/**
 * HISAB — Electron main process.
 * Owns: app lifecycle, hardened window/session, IPC dispatch (single channel),
 * dialogs, printing, PDF generation, and backup/restore flows. All business
 * logic lives in ./database.js so it can be unit-tested under plain Node.
 */

const { app, BrowserWindow, ipcMain, dialog, shell, session, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const U = require('./util');
const { HisabDB } = require('./database');
const { buildReceiptHtml, buildReportHtml } = require('./printable');
const { buildEntityCsv, buildReportCsv } = require('./exports');
const { fail, translateError } = U;

app.setName('HISAB');
app.setAppUserModelId('com.hisab.shop');

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {HisabDB | null} */
let db = null;
let quitting = false;

/* ============================ small helpers ============================ */

function withParent(method, options) {
  if (mainWindow && !mainWindow.isDestroyed()) return method(mainWindow, options);
  return method(options);
}

function ensureExt(filePath, ext) {
  const e = ext.startsWith('.') ? ext : `.${ext}`;
  return filePath.toLowerCase().endsWith(e.toLowerCase()) ? filePath : `${filePath}${e}`;
}

function safeFileName(name) {
  return String(name || 'file').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'file';
}

function writeFileSafe(filePath, data) {
  try {
    fs.writeFileSync(filePath, data);
  } catch (err) {
    console.error('[hisab] write failed:', err && err.message);
    fail('Could not save the file. Please check the folder location and permissions, then try again.');
  }
}

function docPath(filename) {
  let docs = app.getPath('documents');
  try {
    if (!fs.existsSync(docs)) docs = app.getPath('home');
  } catch (_e) { /* keep */ }
  return path.join(docs, filename);
}

async function askSavePath(defaultName, filterName, ext) {
  const res = await withParent(dialog.showSaveDialog, {
    title: `Save ${filterName}`,
    defaultPath: docPath(defaultName),
    filters: [{ name: filterName, extensions: [ext] }],
  });
  if (!res || res.canceled || !res.filePath) return null;
  return ensureExt(res.filePath, ext);
}

/* ============================ print / PDF ============================ */

/**
 * Renders HTML in a hidden, sandboxed window with no preload and no navigation,
 * runs `fn(win)`, then always destroys the window.
 */
async function withHiddenPrintWindow(html, fn) {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    backgroundColor: '#ffffff',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-redirect', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  try {
    const dataUrl = `data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`;
    await win.loadURL(dataUrl);
    // Wait for embedded fonts so Bangla glyphs are ready before printing.
    try {
      await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
    } catch (_e) { /* continue — print with fallback */ }
    return await fn(win);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

async function htmlToPdf(html) {
  return withHiddenPrintWindow(html, (win) => win.webContents.printToPDF({
    printBackground: true,
    pageSize: 'A4',
    preferCSSPageSize: true,
  }));
}

async function savePdfFromHtml(html, defaultName) {
  const target = await askSavePath(defaultName, 'PDF Document', 'pdf');
  if (!target) return { canceled: true };
  const pdf = await htmlToPdf(html);
  writeFileSafe(target, pdf);
  return { path: target };
}

async function printReceipt(payload) {
  const detail = db.getSale(payload);
  const html = buildReceiptHtml(detail);
  return withHiddenPrintWindow(html, (win) => new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    // Safety net so a stuck driver callback can never leak the hidden window.
    const timer = setTimeout(() => finish({ printed: false, canceled: true }), 10 * 60 * 1000);
    win.webContents.print({ silent: false, printBackground: true }, (success) => {
      if (success) finish({ printed: true });
      else finish({ printed: false, canceled: true });
    });
  }));
}

async function saveReceiptPdf(payload) {
  const detail = db.getSale(payload);
  const html = buildReceiptHtml(detail);
  const name = `HISAB-Receipt-${safeFileName(detail.sale.invoice_no)}.pdf`;
  return savePdfFromHtml(html, name);
}

async function exportReportPdf(payload) {
  const report = db.getReport(payload);
  const settings = db.getSettings();
  const html = buildReportHtml(report, settings);
  const name = `HISAB-Report-${report.range.from}-to-${report.range.to}.pdf`;
  return savePdfFromHtml(html, name);
}

async function exportReportCsv(payload) {
  const report = db.getReport(payload);
  const csv = buildReportCsv(report);
  const name = `HISAB-Report-${report.range.from}-to-${report.range.to}.csv`;
  const target = await askSavePath(name, 'CSV File', 'csv');
  if (!target) return { canceled: true };
  writeFileSafe(target, csv);
  return { path: target };
}

async function exportEntityCsv(payload) {
  const type = payload && payload.type;
  const filters = payload && payload.filters && typeof payload.filters === 'object' ? payload.filters : {};
  let data;
  switch (type) {
    case 'products': data = db.listProducts(filters); break;
    case 'sales': data = db.listSales(filters); break;
    case 'purchases': data = db.listPurchases(filters); break;
    case 'expenses': data = db.listExpenses(filters); break;
    case 'customers': data = db.listCustomers(filters); break;
    case 'suppliers': data = db.listSuppliers(filters); break;
    default: fail('Unknown export type.');
  }
  const csv = buildEntityCsv(type, data);
  const target = await askSavePath(`HISAB-${type}-${U.localDateStr()}.csv`, 'CSV File', 'csv');
  if (!target) return { canceled: true };
  writeFileSafe(target, csv);
  return { path: target };
}

/* ============================ backup flows ============================ */

async function chooseBackupFolder() {
  const res = await withParent(dialog.showOpenDialog, {
    title: 'Choose Backup Folder',
    defaultPath: db.resolvedBackupDir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (!res || res.canceled || !res.filePaths || !res.filePaths.length) return { canceled: true };
  db.updateSettings({ backup_dir: res.filePaths[0] });
  return { backupDir: db.resolvedBackupDir() };
}

async function runBackup(payload) {
  const mode = payload && payload.mode === 'saveAs' ? 'saveAs' : 'quick';
  if (mode === 'quick') {
    const r = db.runQuickBackup();
    return { path: r.path, createdAt: r.createdAt };
  }
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}_${p(now.getHours())}-${p(now.getMinutes())}-${p(now.getSeconds())}`;
  const filename = `hisab-backup-${stamp}.db`;
  const dir = db.resolvedBackupDir();
  let baseDir = dir;
  try { if (!fs.statSync(dir).isDirectory()) baseDir = app.getPath('documents'); } catch (_e) { baseDir = app.getPath('documents'); }
  const res = await withParent(dialog.showSaveDialog, {
    title: 'Save Backup As',
    defaultPath: path.join(baseDir, filename),
    filters: [{ name: 'HISAB Backup', extensions: ['db'] }],
  });
  if (!res || res.canceled || !res.filePath) return { canceled: true };
  const target = ensureExt(res.filePath, 'db');
  const r = db.backupTo(target, { unique: false });
  return { path: r.path, createdAt: r.createdAt };
}

async function restoreBackup() {
  const res = await withParent(dialog.showOpenDialog, {
    title: 'Restore from Backup',
    defaultPath: db.resolvedBackupDir(),
    properties: ['openFile'],
    filters: [{ name: 'HISAB Backup', extensions: ['db'] }],
  });
  if (!res || res.canceled || !res.filePaths || !res.filePaths.length) return { canceled: true };
  const out = db.restoreFrom(res.filePaths[0]);
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send('hisab:data-restored', out); } catch (_e) { /* ignore */ }
  }
  return out;
}

async function openBackupFolder() {
  const dir = db.resolvedBackupDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_e) { /* openPath reports */ }
  const err = await shell.openPath(dir);
  return { opened: !err };
}

async function openDataFolder() {
  try { fs.mkdirSync(db.dataDir, { recursive: true }); } catch (_e) { /* ignore */ }
  const err = await shell.openPath(db.dataDir);
  return { opened: !err };
}

/* ============================ IPC dispatch ============================ */

const handlers = {
  'app.bootstrap': () => db.bootstrap({ version: app.getVersion() }),
  'app.info': () => ({ version: app.getVersion(), dataDir: db.dataDir, dbPath: db.dbPath, autoBackupDir: db.autoBackupDir }),
  'app.openDataFolder': () => openDataFolder(),

  'settings.update': (p) => db.updateSettings(p),

  'categories.list': () => db.listCategories(),
  'categories.create': (p) => db.createCategory(p),

  'dashboard.get': (p) => db.getDashboard(p),

  'products.list': (p) => db.listProducts(p),
  'products.save': (p) => db.saveProduct(p),
  'products.archive': (p) => db.archiveProduct(p),
  'products.restore': (p) => db.restoreProduct(p),
  'products.adjustStock': (p) => db.adjustStock(p),

  'sales.create': (p) => db.createSale(p),
  'sales.list': (p) => db.listSales(p),
  'sales.get': (p) => db.getSale(p),
  'sales.void': (p) => db.voidSale(p),
  'sales.printReceipt': (p) => printReceipt(p),
  'sales.saveReceiptPdf': (p) => saveReceiptPdf(p),

  'purchases.create': (p) => db.createPurchase(p),
  'purchases.list': (p) => db.listPurchases(p),
  'purchases.get': (p) => db.getPurchase(p),
  'purchases.void': (p) => db.voidPurchase(p),

  'customers.list': (p) => db.listCustomers(p),
  'customers.save': (p) => db.saveCustomer(p),
  'customers.archive': (p) => db.archiveCustomer(p),
  'customers.restore': (p) => db.restoreCustomer(p),
  'customers.ledger': (p) => db.customerLedger(p),
  'customers.receivePayment': (p) => db.receivePayment(p),

  'suppliers.list': (p) => db.listSuppliers(p),
  'suppliers.save': (p) => db.saveSupplier(p),
  'suppliers.archive': (p) => db.archiveSupplier(p),
  'suppliers.restore': (p) => db.restoreSupplier(p),
  'suppliers.ledger': (p) => db.supplierLedger(p),
  'suppliers.pay': (p) => db.paySupplier(p),

  'expenses.list': (p) => db.listExpenses(p),
  'expenses.save': (p) => db.saveExpense(p),
  'expenses.delete': (p) => db.deleteExpense(p),

  'reports.get': (p) => db.getReport(p),
  'reports.exportPdf': (p) => exportReportPdf(p),
  'reports.exportCsv': (p) => exportReportCsv(p),

  'exports.csv': (p) => exportEntityCsv(p),

  'search.global': (p) => db.searchGlobal(p),
  'notifications.get': () => db.getNotifications(),

  'backup.chooseFolder': () => chooseBackupFolder(),
  'backup.run': (p) => runBackup(p),
  'backup.restore': () => restoreBackup(),
  'backup.openFolder': () => openBackupFolder(),
  'backup.list': () => db.listBackups(),
};

function registerIpc() {
  ipcMain.removeHandler('hisab:invoke');
  ipcMain.handle('hisab:invoke', async (_event, method, payload) => {
    try {
      if (typeof method !== 'string' || !Object.prototype.hasOwnProperty.call(handlers, method)) {
        return { ok: false, error: 'Unknown action.' };
      }
      if (payload !== undefined && payload !== null && (typeof payload !== 'object' || Array.isArray(payload))) {
        return { ok: false, error: 'Invalid request.' };
      }
      if (!db) return { ok: false, error: 'HISAB is still starting. Please try again.' };
      const data = await handlers[method](payload || {});
      return { ok: true, data: data === undefined ? null : data };
    } catch (err) {
      if (err && err.isUserError) return { ok: false, error: err.message };
      console.error(`[hisab] ${method} failed:`, err && err.stack ? err.stack : err);
      return { ok: false, error: translateError(err) };
    }
  });
}

/* ============================ security & window ============================ */

function hardenSession() {
  const ses = session.defaultSession;
  // 100% offline: cancel every network request (files, data URLs and app resources are unaffected).
  ses.webRequest.onBeforeRequest((details, callback) => {
    if (/^(https?|wss?):/i.test(details.url)) {
      callback({ cancel: true });
      return;
    }
    callback({});
  });
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
}

function createWindow() {
  const preloadPath = path.join(__dirname, '..', 'preload.js');
  const iconPath = path.join(__dirname, '..', '..', 'assets', 'icon.ico');
  const options = {
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    backgroundColor: '#F1F5FA',
    show: false,
    title: 'HISAB',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#F1F5FA', symbolColor: '#111827', height: 38 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  };
  if (fs.existsSync(iconPath)) options.icon = iconPath;

  mainWindow = new BrowserWindow(options);
  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault());
  mainWindow.webContents.on('will-redirect', (e) => e.preventDefault());
  mainWindow.webContents.on('will-attach-webview', (e) => e.preventDefault());
  mainWindow.on('closed', () => { mainWindow = null; });

  const indexPath = path.join(__dirname, '..', 'renderer', 'index.html');
  if (fs.existsSync(indexPath)) {
    mainWindow.loadFile(indexPath).catch((err) => console.error('[hisab] failed to load UI:', err && err.message));
  } else {
    const fallback = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>HISAB</title></head>' +
      '<body style="margin:0;height:100vh;display:grid;place-items:center;background:#F1F5FA;font-family:Segoe UI,sans-serif;color:#101114">' +
      '<div style="text-align:center"><h1 style="letter-spacing:.2em;margin:0 0 8px">HISAB</h1><p style="color:#7C8798">Interface files are not available yet.</p></div></body></html>';
    mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(fallback)}`);
  }
  return mainWindow;
}

/* ============================ app lifecycle ============================ */

async function start() {
  Menu.setApplicationMenu(null);
  try {
    const dataDir = process.env.HISAB_DATA_DIR || app.getPath('userData');
    db = new HisabDB({ dataDir, documentsDir: app.getPath('documents') });
  } catch (err) {
    console.error('[hisab] failed to open database:', err && err.stack ? err.stack : err);
    dialog.showErrorBox('HISAB', `HISAB could not open its data file.\n\n${translateError(err)}`);
    app.quit();
    return;
  }
  // Automatic safety backup on startup (at most once per 20 hours, keep newest 7).
  try {
    const created = db.autoBackupIfDue();
    if (created) console.log('[hisab] auto backup created:', created);
  } catch (err) {
    console.error('[hisab] auto backup failed:', err && err.message);
  }
  hardenSession();
  registerIpc();
  createWindow();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(start).catch((err) => {
    console.error('[hisab] startup failed:', err && err.stack ? err.stack : err);
    dialog.showErrorBox('HISAB', 'HISAB could not start. Please try again.');
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && db) createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    quitting = true;
    if (db) {
      try { db.close(); } catch (err) { console.error('[hisab] close failed:', err && err.message); }
    }
  });
}
