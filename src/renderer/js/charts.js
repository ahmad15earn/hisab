// HISAB — SVG chart builders. Every chart returns a responsive SVG string.
// Hover details use data-tip (delegated tooltip in ui.js).

import { L, esc, formatMoney, formatNumber } from './i18n.js';

let uid = 0;
const nextId = (prefix) => `${prefix}${++uid}`;

const INK_MUTED = '#8B95A7';
const GRID = '#E9EEF6';
const BASELINE = '#DCE4EF';
const FONT = "'Hind Siliguri', 'Segoe UI', sans-serif";

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function niceMax(value) {
  const v = num(value);
  if (v <= 0) return 100;
  const exp = Math.floor(Math.log10(v));
  const base = 10 ** exp;
  const f = v / base;
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const pick = steps.find((s) => s >= f - 1e-9) || 10;
  return pick * base;
}

function trim1(v) {
  return Math.round(num(v) * 10) / 10;
}

function shortNum(v) {
  const r = trim1(v);
  return formatNumber(r, r % 1 === 0 ? 0 : 1);
}

/** Compact money for axis ticks: ৳ 1.2L / ৳ 1.2 লাখ / ৳ 12k. */
function shortMoney(value) {
  const v = Math.abs(num(value));
  const sign = num(value) < 0 ? '-' : '';
  if (v >= 1e7) {
    return `${sign}৳ ${shortNum(v / 1e7)} ${L('Cr', 'কোটি')}`;
  }
  if (v >= 1e5) {
    return `${sign}৳ ${shortNum(v / 1e5)} ${L('L', 'লাখ')}`;
  }
  if (v >= 1000) {
    return `${sign}৳ ${shortNum(v / 1000)}k`;
  }
  return `${sign}${formatMoney(v, 0)}`;
}

function hexToRgba(hex, alpha = 1) {
  const m = String(hex || '').trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return `rgba(47,139,255,${alpha})`;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Rounded-top bar path (flat bottom). */
function topRoundedPath(x, top, w, bottom, radius) {
  const h = bottom - top;
  if (h <= 0.05) return '';
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const b = bottom;
  const t = top;
  return (
    `M ${x.toFixed(2)} ${b.toFixed(2)} ` +
    `L ${x.toFixed(2)} ${(t + r).toFixed(2)} ` +
    `Q ${x.toFixed(2)} ${t.toFixed(2)} ${(x + r).toFixed(2)} ${t.toFixed(2)} ` +
    `L ${(x + w - r).toFixed(2)} ${t.toFixed(2)} ` +
    `Q ${(x + w).toFixed(2)} ${t.toFixed(2)} ${(x + w).toFixed(2)} ${(t + r).toFixed(2)} ` +
    `L ${(x + w).toFixed(2)} ${b.toFixed(2)} Z`
  );
}

function emptyChartSvg(W, H, label) {
  return (
    `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" xmlns="http://www.w3.org/2000/svg">` +
    `<title>${esc(label)}</title>` +
    `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-family="${FONT}" font-size="12" fill="${INK_MUTED}">${esc(L('No data yet', 'এখনও কোনো তথ্য নেই'))}</text>` +
    `</svg>`
  );
}

/* ------------------------------------------------------- stackedBarChart */

export function stackedBarChart({ buckets = [], height = 250, width = 900 } = {}) {
  const W = Math.max(320, num(width) || 900);
  const H = Math.max(160, num(height) || 250);
  const list = Array.isArray(buckets) ? buckets : [];
  const titleText = L('Collected and due sales by period', 'সময় অনুযায়ী আদায় ও বাকি বিক্রয়');
  if (!list.length) return emptyChartSvg(W, H, titleText);

  const id = nextId('sb');
  const pad = { l: 62, r: 10, t: 16, b: 30 };
  const baseY = H - pad.b;
  const plotW = W - pad.l - pad.r;
  const plotH = baseY - pad.t;

  const rows = list.map((b) => ({
    label: String(b?.label ?? ''),
    weekday: b?.weekday || '',
    collected: Math.max(0, num(b?.collected)),
    due: Math.max(0, num(b?.due)),
    tip: b?.tip || ''
  }));
  const maxTotal = Math.max(...rows.map((r) => r.collected + r.due), 0);
  const maxV = niceMax(maxTotal);
  const colW = plotW / rows.length;
  const barW = Math.max(8, Math.min(44, colW * 0.46));

  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const y = baseY - (plotH * i) / 4;
    const val = (maxV * i) / 4;
    grid += `<line x1="${pad.l}" y1="${y.toFixed(2)}" x2="${W - pad.r}" y2="${y.toFixed(2)}" stroke="${i === 0 ? BASELINE : GRID}" stroke-width="1"/>`;
    grid += `<text x="${pad.l - 10}" y="${(y + 0.5).toFixed(2)}" text-anchor="end" dominant-baseline="middle" font-family="${FONT}" font-size="10.5" fill="${INK_MUTED}">${esc(shortMoney(val))}</text>`;
  }

  let cols = '';
  rows.forEach((r, i) => {
    const cx = pad.l + colW * (i + 0.5);
    const x = cx - barW / 2;
    const total = r.collected + r.due;
    const hA = (r.collected / maxV) * plotH;
    const hB = (r.due / maxV) * plotH;

    let bars = '';
    if (total <= 0.005) {
      bars = `<rect x="${x.toFixed(2)}" y="${(baseY - 4).toFixed(2)}" width="${barW.toFixed(2)}" height="4" rx="2" fill="#DCE7F6"/>`;
    } else {
      if (hA > 0.4) {
        const topA = baseY - hA;
        if (hB > 0.4) {
          bars += `<rect x="${x.toFixed(2)}" y="${topA.toFixed(2)}" width="${barW.toFixed(2)}" height="${Math.max(0.1, hA).toFixed(2)}" fill="url(#${id}-g)"/>`;
        } else {
          bars += `<path d="${topRoundedPath(x, topA, barW, baseY, 8)}" fill="url(#${id}-g)"/>`;
        }
      }
      if (hB > 0.4) {
        const topB = baseY - hA - hB;
        const bottomB = baseY - hA;
        bars += `<path d="${topRoundedPath(x, topB, barW, bottomB, 8)}" fill="url(#${id}-stripe)"/>`;
      }
    }

    const tipHtml =
      r.tip ||
      `<span class="tt-label">${esc(r.label)}</span><br>` +
        `${esc(L('Collected', 'আদায়'))} ${esc(formatMoney(r.collected))}<br>` +
        `${esc(L('Due', 'বাকি'))} ${esc(formatMoney(r.due))}<br>` +
        `<b>${esc(L('Sales', 'বিক্রয়'))} ${esc(formatMoney(total))}</b>`;

    cols +=
      `<g class="chart-col" data-tip="${esc(tipHtml)}">` +
      `<rect class="chart-hit" x="${(pad.l + colW * i + 3).toFixed(2)}" y="${pad.t - 10}" width="${Math.max(4, colW - 6).toFixed(2)}" height="${(plotH + pad.b - 2).toFixed(2)}" rx="12"/>` +
      `<g class="bar-rise" style="--d:${i * 42}ms">${bars}</g>` +
      `<text x="${cx.toFixed(2)}" y="${(baseY + 19).toFixed(2)}" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="500" fill="${INK_MUTED}">${esc(r.label)}</text>` +
      `</g>`;
  });

  const svg =
    `<svg class="chart-svg stacked-bar-chart" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" xmlns="http://www.w3.org/2000/svg">` +
    `<title>${esc(titleText)}</title>` +
    `<defs>` +
    `<linearGradient id="${id}-g" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="#5CB1FF"/><stop offset="100%" stop-color="#1F7CFF"/>` +
    `</linearGradient>` +
    `<pattern id="${id}-stripe" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
    `<rect width="6" height="6" fill="#E4F0FF"/>` +
    `<rect width="2.1" height="6" fill="#9CC8FF"/>` +
    `</pattern>` +
    `</defs>` +
    grid +
    cols +
    `</svg>`;
  return svg;
}

/* ------------------------------------------------------------ donutChart */

export function donutChart({ segments = [], centerValue = '', centerLabel = '', size = 200, thickness = 22 } = {}) {
  const S = Math.max(80, num(size) || 200);
  const T = Math.max(6, Math.min(num(thickness) || 22, S / 2 - 6));
  const cx = S / 2;
  const cy = S / 2;
  const r = S / 2 - T / 2 - 1;
  const C = 2 * Math.PI * r;
  const list = (Array.isArray(segments) ? segments : [])
    .map((s) => ({ label: String(s?.label ?? ''), value: Math.max(0, num(s?.value)), color: s?.color || '#2F8BFF' }))
    .filter((s) => s.value > 0);
  const total = list.reduce((sum, s) => sum + s.value, 0);

  let arcs = '';
  if (total > 0) {
    let cum = 0;
    const gapV = 7;
    list.forEach((s) => {
      const raw = (s.value / total) * C;
      const small = raw < T + gapV + 3;
      const len = small ? Math.max(raw - 4, 0.6) : raw - gapV - T;
      const center = cum + raw / 2;
      const offset = -(center - len / 2);
      const pct = formatNumber((s.value / total) * 100, (s.value / total * 100) % 1 === 0 ? 0 : 1);
      const tip =
        `<span class="tt-label">${esc(s.label)}</span><br>` +
        `<b>${esc(formatMoney(s.value))}</b> · ${esc(pct)}%`;
      arcs +=
        `<circle class="donut-seg" cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" fill="none" stroke="${esc(s.color)}" stroke-width="${T.toFixed(2)}" ` +
        `stroke-linecap="${small ? 'butt' : 'round'}" ` +
        `stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" ` +
        `stroke-dashoffset="${offset.toFixed(2)}" ` +
        `transform="rotate(-90 ${cx} ${cy})" data-tip="${esc(tip)}"/>`;
      cum += raw;
    });
  }

  const valText = String(centerValue ?? '');
  const valSize = valText.length > 10 ? S * 0.1 : valText.length > 7 ? S * 0.125 : S * 0.155;
  const hasLabel = !!centerLabel;
  const valY = cy + (hasLabel ? S * 0.02 : S * 0.055);
  const labelY = cy + S * 0.145;

  const titleText =
    list.length > 0
      ? list
          .map((s) => `${s.label} ${formatNumber((s.value / total) * 100, 0)}%`)
          .join(', ')
      : L('No sales yet', 'এখনও কোনো বিক্রয় হয়নি');

  const center =
    (valText
      ? `<text x="${cx}" y="${valY.toFixed(2)}" text-anchor="middle" font-family="${FONT}" font-size="${valSize.toFixed(1)}" font-weight="600" fill="#101114" letter-spacing="-0.02em">${esc(valText)}</text>`
      : '') +
    (hasLabel
      ? `<text x="${cx}" y="${labelY.toFixed(2)}" text-anchor="middle" font-family="${FONT}" font-size="${Math.max(10, S * 0.056).toFixed(1)}" font-weight="500" fill="${INK_MUTED}">${esc(centerLabel)}</text>`
      : '');

  return (
    `<svg class="chart-svg donut-chart" viewBox="0 0 ${S} ${S}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" xmlns="http://www.w3.org/2000/svg">` +
    `<title>${esc(titleText)}</title>` +
    `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(2)}" fill="none" stroke="#EEF2F7" stroke-width="${T.toFixed(2)}"/>` +
    arcs +
    center +
    `</svg>`
  );
}

/* -------------------------------------------------------------- lineChart */

function smoothLine(pts, topLimit, bottomLimit) {
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  const clamp = (v) => Math.max(topLimit, Math.min(bottomLimit, v));
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = clamp(p1.y + (p2.y - p0.y) / 6);
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = clamp(p2.y - (p3.y - p1.y) / 6);
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

export function lineChart({
  points = [],
  height = 88,
  stroke = '#FFFFFF',
  fill = 'rgba(255,255,255,.22)',
  marker = true,
  width = 300,
  labelColor = 'rgba(16,17,20,.5)'
} = {}) {
  const W = Math.max(180, num(width) || 300);
  const H = Math.max(56, num(height) || 88);
  const list = (Array.isArray(points) ? points : []).map((p) => ({
    label: String(p?.label ?? ''),
    value: Math.max(0, num(p?.value))
  }));
  const titleText = L('Sales trend', 'বিক্রয়ের ধারা');
  if (!list.length) return emptyChartSvg(W, H, titleText);

  const pad = { l: 8, r: 8, t: 10, b: 21 };
  const baseY = H - pad.b;
  const topY = pad.t;
  const innerW = W - pad.l - pad.r;
  const innerH = baseY - topY;
  const n = list.length;
  const maxV = Math.max(...list.map((p) => p.value), 0);
  const scaleMax = maxV > 0 ? maxV * 1.12 : 1;

  const pts = list.map((p, i) => {
    const x = n === 1 ? W / 2 : pad.l + (i / (n - 1)) * innerW;
    const y = maxV > 0 ? baseY - (p.value / scaleMax) * innerH : baseY - innerH * 0.06;
    return { x, y, ...p };
  });

  const linePath = n === 1 ? `M ${(pts[0].x - 0.01).toFixed(2)} ${pts[0].y.toFixed(2)} L ${(pts[0].x + 0.01).toFixed(2)} ${pts[0].y.toFixed(2)}` : smoothLine(pts, topY - 4, baseY);
  const areaPath = `${linePath} L ${pts[n - 1].x.toFixed(2)} ${baseY.toFixed(2)} L ${pts[0].x.toFixed(2)} ${baseY.toFixed(2)} Z`;

  const step = n <= 7 ? 1 : Math.ceil(n / 7);
  let labels = '';
  list.forEach((p, i) => {
    const show = i === 0 || i === n - 1 || i % step === 0;
    if (!show) return;
    const x = pts[i].x;
    let anchor = 'middle';
    if (n > 1 && i === 0) anchor = 'start';
    if (n > 1 && i === n - 1) anchor = 'end';
    const lx = anchor === 'start' ? pad.l : anchor === 'end' ? W - pad.r : x;
    labels += `<text x="${lx.toFixed(2)}" y="${(H - 5).toFixed(2)}" text-anchor="${anchor}" font-family="${FONT}" font-size="9.5" font-weight="500" fill="${esc(labelColor)}">${esc(p.label)}</text>`;
  });

  let dots = '';
  if (marker) {
    pts.forEach((p, i) => {
      const isLast = i === n - 1 && n > 1;
      if (isLast) {
        dots += `<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="5.4" fill="${esc(stroke)}" opacity=".14"/>`;
        dots += `<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="3.4" fill="${esc(stroke)}" stroke="#FFFFFF" stroke-width="1.8"/>`;
      } else {
        dots += `<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="2.4" fill="${esc(stroke)}" stroke="#FFFFFF" stroke-width="1.4"/>`;
      }
    });
  }

  const colW = innerW / n;
  let hits = '';
  list.forEach((p, i) => {
    const x0 = Math.max(0, pts[i].x - colW / 2 - 1);
    const x1 = Math.min(W, pts[i].x + colW / 2 + 1);
    const tip = `<span class="tt-label">${esc(p.label)}</span><br><b>${esc(formatMoney(p.value))}</b>`;
    hits += `<rect class="chart-hit" x="${x0.toFixed(2)}" y="0" width="${(x1 - x0).toFixed(2)}" height="${(H - 2).toFixed(2)}" data-tip="${esc(tip)}"/>`;
  });

  return (
    `<svg class="chart-svg line-chart" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" xmlns="http://www.w3.org/2000/svg">` +
    `<title>${esc(titleText)}</title>` +
    `<line x1="${pad.l}" y1="${baseY.toFixed(2)}" x2="${W - pad.r}" y2="${baseY.toFixed(2)}" stroke="${esc(fill)}" stroke-width="1"/>` +
    `<path d="${areaPath}" fill="${esc(fill)}"/>` +
    `<path d="${linePath}" fill="none" stroke="${esc(stroke)}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` +
    dots +
    labels +
    `<g class="chart-hits">${hits}</g>` +
    `</svg>`
  );
}

/* --------------------------------------------------------------- miniBars */

export function miniBars({ points = [], height = 84, barClass = 'mini-bar', width = 300 } = {}) {
  const W = Math.max(180, num(width) || 300);
  const H = Math.max(52, num(height) || 84);
  const list = (Array.isArray(points) ? points : []).map((p) => ({
    label: String(p?.label ?? ''),
    value: Math.max(0, num(p?.value))
  }));
  const titleText = L('Collected sales', 'আদায়কৃত বিক্রয়');
  if (!list.length) return emptyChartSvg(W, H, titleText);

  const pad = { l: 2, r: 2, t: 10, b: 19 };
  const baseY = H - pad.b;
  const plotH = baseY - pad.t;
  const innerW = W - pad.l - pad.r;
  const n = list.length;
  const maxV = Math.max(...list.map((p) => p.value), 0);
  const colW = innerW / n;
  const barW = Math.max(4, Math.min(22, colW * 0.54));

  let cols = '';
  list.forEach((p, i) => {
    const cx = pad.l + colW * (i + 0.5);
    const x = cx - barW / 2;
    const hasVal = maxV > 0 && p.value > 0;
    const h = hasVal ? Math.max(4, (p.value / maxV) * plotH) : 3.5;
    const y = baseY - h;
    const opacity = hasVal ? 0.55 + 0.45 * (p.value / maxV) : 0.32;
    const r = Math.min(5, barW / 2, h / 2);
    const tip = `<span class="tt-label">${esc(p.label)}</span><br><b>${esc(formatMoney(p.value))}</b>`;
    cols +=
      `<g class="mini-col" data-tip="${esc(tip)}">` +
      `<rect class="chart-hit" x="${(pad.l + colW * i + 0.5).toFixed(2)}" y="0" width="${Math.max(3, colW - 1).toFixed(2)}" height="${(baseY + 2).toFixed(2)}" rx="6"/>` +
      `<g class="bar-rise" style="--d:${i * 40}ms">` +
      `<rect class="${esc(barClass)}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" rx="${r.toFixed(2)}" fill="#FFFFFF" opacity="${opacity.toFixed(2)}"/>` +
      `</g>` +
      `</g>`;
  });

  const step = n > 8 ? 2 : 1;
  let labels = '';
  list.forEach((p, i) => {
    if (i % step !== 0) return;
    // Skip an awkward second-to-last label next to the final bucket when crowded.
    if (n > 8 && i === n - 2) return;
    const cx = pad.l + colW * (i + 0.5);
    let anchor = 'middle';
    let lx = cx;
    if (i === 0) {
      anchor = 'start';
      lx = pad.l + 1;
    }
    labels += `<text x="${lx.toFixed(2)}" y="${(H - 4).toFixed(2)}" text-anchor="${anchor}" font-family="${FONT}" font-size="9.5" font-weight="500" fill="rgba(255,255,255,.8)">${esc(p.label)}</text>`;
  });

  return (
    `<svg class="chart-svg mini-bars-chart" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" xmlns="http://www.w3.org/2000/svg">` +
    `<title>${esc(titleText)}</title>` +
    `<line x1="${pad.l}" y1="${baseY.toFixed(2)}" x2="${W - pad.r}" y2="${baseY.toFixed(2)}" stroke="rgba(255,255,255,.28)" stroke-width="1"/>` +
    cols +
    labels +
    `</svg>`
  );
}

/* --------------------------------------------------------------- barChart */

export function barChart({ points = [], height = 230, color = '#2F8BFF', striped = true, width = 760 } = {}) {
  const W = Math.max(320, num(width) || 760);
  const H = Math.max(150, num(height) || 230);
  const list = (Array.isArray(points) ? points : []).map((p) => ({
    label: String(p?.label ?? ''),
    value: Math.max(0, num(p?.value)),
    tip: p?.tip || ''
  }));
  const titleText = L('Bar chart', 'বার চার্ট');
  if (!list.length) return emptyChartSvg(W, H, titleText);

  const id = nextId('bc');
  const pad = { l: 62, r: 10, t: 20, b: 30 };
  const baseY = H - pad.b;
  const plotW = W - pad.l - pad.r;
  const plotH = baseY - pad.t;
  const maxV = niceMax(Math.max(...list.map((p) => p.value), 0));
  const n = list.length;
  const colW = plotW / n;
  const barW = Math.max(8, Math.min(40, colW * 0.5));
  const showValues = n <= 8;

  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const y = baseY - (plotH * i) / 4;
    const val = (maxV * i) / 4;
    grid += `<line x1="${pad.l}" y1="${y.toFixed(2)}" x2="${W - pad.r}" y2="${y.toFixed(2)}" stroke="${i === 0 ? BASELINE : GRID}" stroke-width="1"/>`;
    grid += `<text x="${pad.l - 10}" y="${(y + 0.5).toFixed(2)}" text-anchor="end" dominant-baseline="middle" font-family="${FONT}" font-size="10.5" fill="${INK_MUTED}">${esc(shortMoney(val))}</text>`;
  }

  const safeColor = /^#[0-9a-fA-F]{3,6}$/.test(String(color)) ? String(color) : '#2F8BFF';
  const defs = striped
    ? `<pattern id="${id}-fill" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
      `<rect width="7" height="7" fill="${hexToRgba(safeColor, 0.14)}"/>` +
      `<rect width="2.6" height="7" fill="${safeColor}" opacity=".92"/>` +
      `</pattern>`
    : `<linearGradient id="${id}-fill" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0%" stop-color="${safeColor}" stop-opacity=".95"/>` +
      `<stop offset="100%" stop-color="${safeColor}" stop-opacity=".72"/>` +
      `</linearGradient>`;

  let cols = '';
  list.forEach((p, i) => {
    const cx = pad.l + colW * (i + 0.5);
    const x = cx - barW / 2;
    const h = p.value > 0 ? Math.max(2, (p.value / maxV) * plotH) : 0;
    const bar =
      h > 0
        ? `<path d="${topRoundedPath(x, baseY - h, barW, baseY, 8)}" fill="url(#${id}-fill)"/>`
        : `<rect x="${x.toFixed(2)}" y="${(baseY - 4).toFixed(2)}" width="${barW.toFixed(2)}" height="4" rx="2" fill="#DCE7F6"/>`;
    const valueLabel =
      showValues && h > 0
        ? `<text x="${cx.toFixed(2)}" y="${(baseY - h - 7).toFixed(2)}" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="600" fill="#4B5565">${esc(shortMoney(p.value))}</text>`
        : '';
    const tip = p.tip || `<span class="tt-label">${esc(p.label)}</span><br><b>${esc(formatMoney(p.value))}</b>`;
    const showXLabel = n <= 14 || i % 2 === 0 || i === n - 1;
    cols +=
      `<g class="chart-col" data-tip="${esc(tip)}">` +
      `<rect class="chart-hit" x="${(pad.l + colW * i + 3).toFixed(2)}" y="${pad.t - 12}" width="${Math.max(4, colW - 6).toFixed(2)}" height="${(plotH + pad.b + 4).toFixed(2)}" rx="12"/>` +
      `<g class="bar-rise" style="--d:${i * 32}ms">${bar}${valueLabel}</g>` +
      (showXLabel
        ? `<text x="${cx.toFixed(2)}" y="${(baseY + 19).toFixed(2)}" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="500" fill="${INK_MUTED}">${esc(p.label)}</text>`
        : '') +
      `</g>`;
  });

  return (
    `<svg class="chart-svg bar-chart" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" xmlns="http://www.w3.org/2000/svg">` +
    `<title>${esc(titleText)}</title>` +
    `<defs>${defs}</defs>` +
    grid +
    cols +
    `</svg>`
  );
}
