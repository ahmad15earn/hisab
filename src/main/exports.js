'use strict';

const U = require('./util');
const { fail } = U;
const { csvDocument, csvRows } = U;

/**
 * CSV exports. Every document starts with a UTF-8 BOM and uses RFC 4180 quoting
 * (CRLF line endings, quotes doubled) so Excel renders Bangla names correctly.
 */

function statusLabel(isActive) {
  return isActive ? 'Active' : 'Archived';
}

function buildEntityCsv(type, data) {
  const d = data || {};
  switch (type) {
    case 'products': {
      const rows = [
        ['ID', 'Name', 'SKU', 'Category', 'Unit', 'Purchase Price', 'Sale Price', 'Stock', 'Low Stock Level', 'Stock Status', 'Sold Qty', 'Active'],
      ];
      for (const p of d.items || []) {
        rows.push([
          p.id, p.name, p.sku || '', p.category_name || '', p.unit, p.purchase_price, p.sale_price, p.stock,
          p.low_stock_level, p.stock_status, p.sold_qty, p.is_active ? 'Yes' : 'No',
        ]);
      }
      return csvDocument(rows);
    }
    case 'sales': {
      const rows = [
        ['ID', 'Invoice No', 'Date', 'Customer', 'Phone', 'Items', 'Total Qty', 'Subtotal', 'Discount', 'Total', 'Paid', 'Due', 'Payment Method', 'Status'],
      ];
      for (const s of d.items || []) {
        rows.push([
          s.id, s.invoice_no, s.sold_at, s.customer_name || 'Walk-in Customer', s.customer_phone || '',
          s.items_count, s.total_qty, s.subtotal, s.discount, s.total, s.paid, s.due_amount, s.payment_method, s.status,
        ]);
      }
      return csvDocument(rows);
    }
    case 'purchases': {
      const rows = [
        ['ID', 'Invoice No', 'Date', 'Supplier', 'Phone', 'Items', 'Total Qty', 'Total', 'Paid', 'Due', 'Payment Method', 'Status'],
      ];
      for (const p of d.items || []) {
        rows.push([
          p.id, p.invoice_no, p.purchased_at, p.supplier_name || '', p.supplier_phone || '',
          p.items_count, p.total_qty, p.total, p.paid, p.due_amount, p.payment_method, p.status,
        ]);
      }
      return csvDocument(rows);
    }
    case 'expenses': {
      const rows = [['ID', 'Date', 'Category', 'Description', 'Method', 'Amount', 'Created At']];
      for (const e of d.items || []) {
        rows.push([e.id, e.expense_date, e.category, e.description, e.method, e.amount, e.created_at]);
      }
      return csvDocument(rows);
    }
    case 'customers':
    case 'suppliers': {
      const rows = [
        ['ID', 'Name', 'Phone', 'Address', 'Opening Due', 'Due', 'Total Spent', 'Orders', 'Last Purchase', 'Status', 'Created At'],
      ];
      for (const c of d.items || []) {
        rows.push([
          c.id, c.name, c.phone || '', c.address || '', c.opening_due, c.due, c.total_spent, c.orders_count,
          c.last_purchase || '', statusLabel(c.is_active), c.created_at,
        ]);
      }
      return csvDocument(rows);
    }
    default:
      fail('Unknown export type.');
  }
}

function money(n) {
  return U.round2(n);
}

/** Sectioned business report CSV built from the same object as reports.get. */
function buildReportCsv(report) {
  const r = report;
  const s = r.summary;
  const out = [];

  out.push(['HISAB Business Report']);
  out.push(['From', r.range.from]);
  out.push(['To', r.range.to]);
  out.push(['Days', r.range.days]);
  out.push([]);

  out.push(['Summary']);
  out.push(['Metric', 'Value']);
  out.push(['Sales Total', money(s.sales_total)]);
  out.push(['Sales Count', s.sales_count]);
  out.push(['Cost of Goods Sold', money(s.cogs)]);
  out.push(['Gross Profit', money(s.gross_profit)]);
  out.push(['Expenses', money(s.expenses_total)]);
  out.push(['Net Profit', money(s.net_profit)]);
  out.push(['Discounts', money(s.discounts)]);
  out.push(['Collected', money(s.collected)]);
  out.push(['Credit Sales', money(s.credit_sales)]);
  out.push(['Average Sale', money(s.avg_sale)]);
  out.push(['Purchases Total', money(s.purchases_total)]);
  out.push(['Payments Received', money(s.payments_received)]);
  out.push([]);

  out.push(['Sales & Expenses by Period']);
  out.push(['Period', 'Sales', 'Collected', 'Credit Due', 'COGS', 'Profit', 'Expenses']);
  for (const b of r.buckets || []) {
    out.push([b.label, money(b.sales), money(b.collected), money(b.due), money(b.cogs), money(b.profit), money(b.expenses)]);
  }
  out.push([]);

  out.push(['Payment Methods']);
  out.push(['Method', 'Total', 'Count']);
  for (const p of r.payment_methods || []) out.push([p.method, money(p.total), p.count]);
  out.push([]);

  out.push(['Top Products']);
  out.push(['Product', 'Quantity', 'Revenue', 'Cost', 'Profit']);
  for (const p of r.top_products || []) {
    out.push([p.name, p.quantity, money(p.revenue), money(p.cost), money(p.profit)]);
  }
  out.push([]);

  out.push(['Expenses by Category']);
  out.push(['Category', 'Total']);
  for (const e of r.expense_breakdown || []) out.push([e.category, money(e.total)]);
  out.push([]);

  out.push(['Customer Dues']);
  out.push(['Customer', 'Phone', 'Due']);
  for (const c of r.customer_dues || []) out.push([c.name, c.phone || '', money(c.due)]);
  out.push([]);

  out.push(['Supplier Payables']);
  out.push(['Supplier', 'Phone', 'Payable']);
  for (const p of r.supplier_dues || []) out.push([p.name, p.phone || '', money(p.due)]);
  out.push([]);

  out.push(['Low Stock']);
  out.push(['Product', 'Stock', 'Unit', 'Low Stock Level']);
  for (const p of r.low_stock || []) out.push([p.name, p.stock, p.unit, p.low_stock_level]);

  return `\uFEFF${csvRows(out)}\r\n`;
}

module.exports = { buildEntityCsv, buildReportCsv, csvDocument };
