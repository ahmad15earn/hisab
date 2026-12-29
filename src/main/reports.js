'use strict';

const U = require('./util');
const { fail } = U;

const MAX_REPORT_DAYS = 3660;

/** Validate a reports.get {from,to} range and return normalized values. */
function validateRange(from, to) {
  const f = U.requireDateStr(from, 'From date');
  const t = U.requireDateStr(to, 'To date');
  if (f > t) fail('Start date must be on or before the end date.');
  const days = U.daysBetween(f, t) + 1;
  if (days > MAX_REPORT_DAYS) fail('Date range is too long. Please choose 10 years or less.');
  return { from: f, to: t, days };
}

/**
 * Build the full reports.get payload from a raw node:sqlite connection.
 * Pure data — PDF/CSV generators consume this same object so numbers match the UI.
 */
function buildReport(conn, range) {
  const { from, to, days } = validateRange(range && range.from, range && range.to);
  const get = (sql, ...p) => conn.prepare(sql).get(...p);
  const all = (sql, ...p) => conn.prepare(sql).all(...p);

  /* ---------- summary ---------- */
  const salesRow = get(
    `SELECT COUNT(*) AS c, COALESCE(SUM(total),0) AS total, COALESCE(SUM(discount),0) AS discounts,
            COALESCE(SUM(paid),0) AS collected, COALESCE(SUM(due_amount),0) AS credit
     FROM sales WHERE status = 'completed' AND substr(sold_at,1,10) BETWEEN ? AND ?`,
    from, to
  );
  const cogsRow = get(
    `SELECT COALESCE(SUM(si.quantity * si.purchase_price),0) AS cogs
     FROM sale_items si JOIN sales s ON s.id = si.sale_id
     WHERE s.status = 'completed' AND substr(s.sold_at,1,10) BETWEEN ? AND ?`,
    from, to
  );
  const expensesTotal = get(
    'SELECT COALESCE(SUM(amount),0) AS v FROM expenses WHERE expense_date BETWEEN ? AND ?',
    from, to
  ).v;
  const purchasesTotal = get(
    `SELECT COALESCE(SUM(total),0) AS v FROM purchases
     WHERE status = 'completed' AND substr(purchased_at,1,10) BETWEEN ? AND ?`,
    from, to
  ).v;
  const paymentsReceived = get(
    'SELECT COALESCE(SUM(amount),0) AS v FROM customer_payments WHERE substr(paid_at,1,10) BETWEEN ? AND ?',
    from, to
  ).v;

  const salesTotal = U.round2(salesRow.total);
  const cogs = U.round2(cogsRow.cogs);
  const grossProfit = U.round2(salesTotal - cogs);
  const expensesR = U.round2(expensesTotal);
  const count = Number(salesRow.c);
  const summary = {
    sales_total: salesTotal,
    sales_count: count,
    cogs,
    gross_profit: grossProfit,
    expenses_total: expensesR,
    net_profit: U.round2(grossProfit - expensesR),
    discounts: U.round2(salesRow.discounts),
    collected: U.round2(salesRow.collected),
    credit_sales: U.round2(salesRow.credit),
    avg_sale: count > 0 ? U.round2(salesTotal / count) : 0,
    purchases_total: U.round2(purchasesTotal),
    payments_received: U.round2(paymentsReceived),
  };

  /* ---------- bucket primitives ---------- */
  const salesByDate = new Map();
  for (const r of all(
    `SELECT substr(sold_at,1,10) AS d, COALESCE(SUM(total),0) AS sales, COALESCE(SUM(paid),0) AS collected,
            COALESCE(SUM(due_amount),0) AS due
     FROM sales WHERE status = 'completed' AND substr(sold_at,1,10) BETWEEN ? AND ? GROUP BY d`,
    from, to
  )) salesByDate.set(r.d, r);
  const cogsByDate = new Map();
  for (const r of all(
    `SELECT substr(s.sold_at,1,10) AS d, COALESCE(SUM(si.quantity * si.purchase_price),0) AS cogs
     FROM sale_items si JOIN sales s ON s.id = si.sale_id
     WHERE s.status = 'completed' AND substr(s.sold_at,1,10) BETWEEN ? AND ? GROUP BY d`,
    from, to
  )) cogsByDate.set(r.d, r.cogs);
  const expByDate = new Map();
  for (const r of all(
    'SELECT expense_date AS d, COALESCE(SUM(amount),0) AS total FROM expenses WHERE expense_date BETWEEN ? AND ? GROUP BY d',
    from, to
  )) expByDate.set(r.d, r.total);

  const buckets = [];
  if (days <= 45) {
    for (let i = 0; i < days; i += 1) {
      const d = U.addDays(from, i);
      const [, m, dd] = d.split('-').map(Number);
      const s = salesByDate.get(d);
      const sales = U.round2(s ? s.sales : 0);
      const c = U.round2(cogsByDate.get(d) || 0);
      buckets.push({
        key: d,
        label: `${dd} ${U.MONTHS_SHORT[m - 1]}`,
        sales,
        collected: U.round2(s ? s.collected : 0),
        due: U.round2(s ? s.due : 0),
        cogs: c,
        profit: U.round2(sales - c),
        expenses: U.round2(expByDate.get(d) || 0),
      });
    }
  } else {
    // monthly buckets across the range (YYYY-MM)
    const byMonth = new Map();
    let cur = `${from.slice(0, 7)}-01`;
    const lastMonth = to.slice(0, 7);
    let guard = 0;
    while (cur.slice(0, 7) <= lastMonth && guard < 2000) {
      guard += 1;
      const ym = cur.slice(0, 7);
      const y = Number(ym.slice(0, 4));
      const m = Number(ym.slice(5, 7));
      byMonth.set(ym, {
        key: ym,
        label: `${U.MONTHS_SHORT[m - 1]} ${y}`,
        sales: 0, collected: 0, due: 0, cogs: 0, profit: 0, expenses: 0,
      });
      cur = U.addDays(U.monthRange(cur).to, 1);
    }
    for (const [d, s] of salesByDate) {
      const b = byMonth.get(d.slice(0, 7));
      if (b) { b.sales += s.sales; b.collected += s.collected; b.due += s.due; }
    }
    for (const [d, v] of cogsByDate) {
      const b = byMonth.get(d.slice(0, 7));
      if (b) b.cogs += v;
    }
    for (const [d, v] of expByDate) {
      const b = byMonth.get(d.slice(0, 7));
      if (b) b.expenses += v;
    }
    for (const b of byMonth.values()) {
      b.sales = U.round2(b.sales);
      b.collected = U.round2(b.collected);
      b.due = U.round2(b.due);
      b.cogs = U.round2(b.cogs);
      b.profit = U.round2(b.sales - b.cogs);
      b.expenses = U.round2(b.expenses);
      buckets.push(b);
    }
  }

  /* ---------- payment methods ---------- */
  const payment_methods = all(
    `SELECT payment_method AS method, COALESCE(SUM(total),0) AS total, COUNT(*) AS count
     FROM sales WHERE status = 'completed' AND substr(sold_at,1,10) BETWEEN ? AND ?
     GROUP BY payment_method ORDER BY total DESC, method ASC`,
    from, to
  ).map((r) => ({ method: r.method, total: U.round2(r.total), count: Number(r.count) }));

  /* ---------- top products ---------- */
  const top_products = all(
    `SELECT si.product_id AS product_id, COALESCE(p.name, MAX(si.product_name)) AS name,
            SUM(si.quantity) AS quantity, SUM(si.subtotal) AS revenue,
            SUM(si.quantity * si.purchase_price) AS cost
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     LEFT JOIN products p ON p.id = si.product_id
     WHERE s.status = 'completed' AND substr(s.sold_at,1,10) BETWEEN ? AND ?
     GROUP BY si.product_id
     ORDER BY revenue DESC, name ASC
     LIMIT 8`,
    from, to
  ).map((r) => {
    const revenue = U.round2(r.revenue);
    const cost = U.round2(r.cost);
    return {
      product_id: r.product_id,
      name: r.name,
      quantity: U.round6(r.quantity),
      revenue,
      cost,
      profit: U.round2(revenue - cost),
    };
  });

  /* ---------- expense breakdown ---------- */
  const expense_breakdown = all(
    `SELECT category, COALESCE(SUM(amount),0) AS total FROM expenses
     WHERE expense_date BETWEEN ? AND ? GROUP BY category ORDER BY total DESC, category ASC`,
    from, to
  ).map((r) => ({ category: r.category, total: U.round2(r.total) }));

  /* ---------- stock ---------- */
  const low_stock = all(
    `SELECT id, name, stock, unit, low_stock_level FROM products
     WHERE is_active = 1 AND stock > 0 AND stock <= low_stock_level ORDER BY stock ASC, name COLLATE NOCASE ASC`
  ).map((r) => ({ id: r.id, name: r.name, stock: U.round6(r.stock), unit: r.unit, low_stock_level: U.round6(r.low_stock_level) }));

  const productCounts = get(
    `SELECT COUNT(*) AS products,
            COALESCE(SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END),0) AS out_of_stock
     FROM products WHERE is_active = 1`
  );

  /* ---------- dues ---------- */
  const customerRows = all(
    `SELECT c.id, c.name, c.phone,
            (c.opening_due
              + COALESCE((SELECT SUM(s.due_amount) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0)
              - COALESCE((SELECT SUM(p.amount) FROM customer_payments p WHERE p.customer_id = c.id), 0)) AS due
     FROM customers c WHERE c.is_active = 1`
  );
  const customer_dues = customerRows
    .map((r) => ({ id: r.id, name: r.name, phone: r.phone || '', due: U.round2(r.due) }))
    .filter((r) => r.due > 0.005)
    .sort((a, b) => b.due - a.due || a.name.localeCompare(b.name))
    .slice(0, 10);

  const supplierRows = all(
    `SELECT s.id, s.name, s.phone,
            (s.opening_due
              + COALESCE((SELECT SUM(pu.due_amount) FROM purchases pu WHERE pu.supplier_id = s.id AND pu.status = 'completed'), 0)
              - COALESCE((SELECT SUM(p.amount) FROM supplier_payments p WHERE p.supplier_id = s.id), 0)) AS due
     FROM suppliers s WHERE s.is_active = 1`
  );
  const supplier_dues = supplierRows
    .map((r) => ({ id: r.id, name: r.name, phone: r.phone || '', due: U.round2(r.due) }))
    .filter((r) => r.due > 0.005)
    .sort((a, b) => b.due - a.due || a.name.localeCompare(b.name))
    .slice(0, 10);

  const counts = {
    products: Number(productCounts.products),
    customers: Number(get('SELECT COUNT(*) AS c FROM customers WHERE is_active = 1').c),
    suppliers: Number(get('SELECT COUNT(*) AS c FROM suppliers WHERE is_active = 1').c),
    low_stock: low_stock.length,
    out_of_stock: Number(productCounts.out_of_stock),
  };

  return {
    range: { from, to, days },
    summary,
    buckets,
    payment_methods,
    top_products,
    expense_breakdown,
    low_stock,
    customer_dues,
    supplier_dues,
    counts,
  };
}

module.exports = { buildReport, validateRange, MAX_REPORT_DAYS };
