// HISAB — inline stroke icon set (24x24 grid, currentColor). No external assets.

const DOT = (cx, cy, r = 1.25) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" stroke="none"/>`;

const ICONS = {
  overview: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  cart: '<path d="M2.8 4h2.3l2.1 10.3a1.7 1.7 0 0 0 1.65 1.35h8.4a1.7 1.7 0 0 0 1.64-1.3L20.7 8H6.1"/>' + DOT(9.6, 19.6, 1.15) + DOT(17.2, 19.6, 1.15),
  box: '<path d="M3.5 7.6 12 3l8.5 4.6v8.8L12 21l-8.5-4.6V7.6Z"/><path d="M3.5 7.6 12 12l8.5-4.4"/><path d="M12 12v9"/>',
  truck: '<path d="M2.8 6.5h10.4v9.8H2.8z" transform="translate(0 .2)"/><path d="M13.2 9.6h3.6l3.4 3.5v3.2h-1.8"/><path d="M10.8 16.3H8"/>' + DOT(6.4, 17.6, 1.9) + DOT(16.6, 17.6, 1.9),
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M2.8 20c.6-3.4 3.1-5.2 6.2-5.2s5.6 1.8 6.2 5.2"/><path d="M15.8 5.3a3.1 3.1 0 0 1 0 5.9"/><path d="M17.6 14.9c2 .6 3.3 2.2 3.7 4.6"/>',
  supplier: '<path d="M3.2 9.6 4.4 4.9a1.5 1.5 0 0 1 1.45-1.1h12.3a1.5 1.5 0 0 1 1.45 1.1l1.2 4.7"/><path d="M3.2 9.5a2.9 2.9 0 0 0 5.8 0 2.9 2.9 0 0 0 5.8 0 2.9 2.9 0 0 0 5.8 0"/><path d="M5 11.6v8.2h14v-8.2"/><path d="M9.6 19.8v-5h4.8v5"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="3.2"/><path d="M3 10.2h18"/><path d="M7 15.4h4"/>' + DOT(16.8, 15.4, 1.05),
  chart: '<path d="M4 20h16"/><path d="M7.2 16.5V11"/><path d="M12 16.5V5.5"/><path d="M16.8 16.5V9"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.6v2.7M12 18.7v2.7M2.6 12h2.7M18.7 12h2.7M5.4 5.4l1.9 1.9M16.7 16.7l1.9 1.9M18.6 5.4l-1.9 1.9M7.3 16.7l-1.9 1.9"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9.3a2.8 2.8 0 0 1 5.4 1c0 1.8-2.7 2.2-2.7 4"/>' + DOT(12, 17.3, 1.1),
  search: '<circle cx="11" cy="11" r="7"/><path d="M20.5 20.5 16.2 16.2"/>',
  bell: '<path d="M18 8.6a6 6 0 0 0-12 0c0 6-2.4 7.4-2.4 7.4h16.8S18 14.6 18 8.6Z"/><path d="M10 19.6a2.2 2.2 0 0 0 4 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="M5 12.6l4.5 4.5L19 7.6"/>',
  chevronDown: '<path d="M6 9.2l6 6 6-6"/>',
  chevronRight: '<path d="M9.2 6l6 6-6 6"/>',
  chevronLeft: '<path d="M14.8 6l-6 6 6 6"/>',
  arrowUpRight: '<path d="M7 17 17 7"/><path d="M8.5 7H17v8.5"/>',
  arrowRight: '<path d="M4.5 12h15"/><path d="M13 5.5l6.5 6.5-6.5 6.5"/>',
  arrowLeft: '<path d="M19.5 12h-15"/><path d="M11 5.5 4.5 12 11 18.5"/>',
  edit: '<path d="M4 20l1-4.2L16.6 4.2a2.1 2.1 0 0 1 3 3L8 18.8 4 20Z"/><path d="M14.6 6.2l3.2 3.2"/>',
  trash: '<path d="M4 7h16"/><path d="M9.5 7V4.8h5V7"/><path d="M6.3 7l.9 12.2A1.8 1.8 0 0 0 9 21h6a1.8 1.8 0 0 0 1.8-1.8L17.7 7"/><path d="M10 11v6M14 11v6"/>',
  download: '<path d="M12 4v11"/><path d="M7.5 10.8 12 15.3l4.5-4.5"/><path d="M4.5 19.5h15"/>',
  upload: '<path d="M12 15.5v-11"/><path d="M7.5 8.8 12 4.3l4.5 4.5"/><path d="M4.5 19.5h15"/>',
  printer: '<path d="M7 8.5V4h10v4.5"/><path d="M7 16.5H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="7" y="13.5" width="10" height="6.5" rx="1.2"/>' + DOT(17.2, 11, 0.75),
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17"/><path d="M8 3v4M16 3v4"/>',
  filter: '<path d="M4 5.5h16l-6.2 7.4v5.3l-3.6 1.8v-7.1L4 5.5Z"/>',
  refresh: '<path d="M20 11.5a8 8 0 0 0-14.6-3.4L4 10"/><path d="M4 5v5h5"/><path d="M4 12.5a8 8 0 0 0 14.6 3.4L20 14"/><path d="M20 19v-5h-5"/>',
  shield: '<path d="M12 3l7.5 3v5.4c0 4.6-3 8-7.5 9.6-4.5-1.6-7.5-5-7.5-9.6V6L12 3Z"/><path d="M9 12l2.2 2.2L15.3 10"/>',
  database: '<ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/><path d="M4.5 11.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/>',
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.3h7a2 2 0 0 1 2 2v7.7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5Z"/>',
  alert: '<path d="M12 3.5 21.5 20h-19L12 3.5Z"/><path d="M12 9.5v4.5"/>' + DOT(12, 17.1, 1.05),
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/>' + DOT(12, 7.9, 1.05),
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.2V12l3.2 2"/>',
  phone: '<path d="M6.8 3.5h2.8l1.4 3.8-1.9 1.4a12.5 12.5 0 0 0 5.2 5.2l1.4-1.9 3.8 1.4v2.8a2 2 0 0 1-2.2 2A15.6 15.6 0 0 1 4.8 5.7a2 2 0 0 1 2-2.2Z"/>',
  mapPin: '<path d="M12 21s7-5.5 7-11a7 7 0 0 0-14 0c0 5.5 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/>',
  tag: '<path d="M3.5 11.5V4.5h7l9.5 9.5-7 7-9.5-9.5Z"/>' + DOT(8, 8, 1.2),
  layers: '<path d="M12 3.5 3.5 8l8.5 4.5L20.5 8 12 3.5Z"/><path d="M3.5 12.2 12 16.7l8.5-4.5"/><path d="M3.5 16.2 12 20.7l8.5-4.5"/>',
  creditCard: '<rect x="3" y="5.5" width="18" height="13" rx="3"/><path d="M3 10h18"/><path d="M7 14.6h3"/>',
  banknote: '<rect x="3" y="6" width="18" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.5"/>' + DOT(6.3, 12, 0.95) + DOT(17.7, 12, 0.95),
  more: DOT(5.5, 12, 1.45) + DOT(12, 12, 1.45) + DOT(18.5, 12, 1.45),
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  archive: '<rect x="3.5" y="4" width="17" height="4.5" rx="1.5"/><path d="M5.5 8.5v9.3a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.5"/><path d="M10 12.5h4"/>',
  restore: '<path d="M4 4.5V10h5.5"/><path d="M4 10a8 8 0 1 1 2.2 6.4"/>',
  trendUp: '<path d="M3.5 16.5 9 11l3.5 3.5 8-8"/><path d="M15 6.5h5.5V12"/>',
  trendDown: '<path d="M3.5 7.5 9 13l3.5-3.5 8 8"/><path d="M15 17.5h5.5V12"/>',
  sparkles: '<path d="M10.5 3.5 12.3 8.7l5.2 1.8-5.2 1.8-1.8 5.2-1.8-5.2L3.5 10.5l5.2-1.8L10.5 3.5Z"/><path d="M18.5 14.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z"/>',
  logout: '<path d="M9.5 4.5h-4A1.5 1.5 0 0 0 4 6v12a1.5 1.5 0 0 0 1.5 1.5h4"/><path d="M14.5 8l4 4-4 4"/><path d="M18.5 12H9"/>',
  save: '<path d="M5 4.5h11l3.5 3.5v11.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-14a1 1 0 0 1 1-1Z"/><path d="M8 4.5v5h7v-5"/><path d="M7.5 20.5V14h9v6.5"/>',
  fileText: '<path d="M6 3.5h8l4.5 4.5v11.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z"/><path d="M14 3.5V8h4.5"/><path d="M8.5 12.5h7M8.5 16h5"/>',
  shoppingBag: '<path d="M5.5 8.5h13l-1 10.7a1.8 1.8 0 0 1-1.8 1.6H8.3a1.8 1.8 0 0 1-1.8-1.6l-1-10.7Z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>',
  userPlus: '<circle cx="9.5" cy="8" r="3.4"/><path d="M3 20c.6-3.5 3.2-5.4 6.5-5.4 1.5 0 2.9.4 4 1"/><path d="M18.5 8v6M15.5 11h6"/>',
  packagePlus: '<path d="M20 11V7.6L12 3 3.5 7.6v8.8L12 21l3.8-2.1"/><path d="M3.5 7.6 12 12l8-4.2"/><path d="M12 12v9"/><path d="M19 15v6M16 18h6"/>',
  barcode: '<path d="M4 6v12M7.2 6v12M10.4 6v12M13.6 6v12M16.8 6v12M20 6v12"/>',
  undo: '<path d="M8.5 5 4 9.5 8.5 14"/><path d="M4 9.5h9.5a5.5 5.5 0 0 1 5.5 5.5v0a5 5 0 0 1-5 5H10"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.8 2.8 5.4-5.6"/>',
  xCircle: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
  external: '<path d="M13.5 4.5h6v6"/><path d="M19.5 4.5 11 13"/><path d="M9.5 5.5H6A1.5 1.5 0 0 0 4.5 7v11A1.5 1.5 0 0 0 6 19.5h11a1.5 1.5 0 0 0 1.5-1.5v-3.5"/>',
  sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.8v2.2M12 19v2.2M2.8 12H5M19 12h2.2M5.5 5.5l1.6 1.6M16.9 16.9l1.6 1.6M18.5 5.5l-1.6 1.6M7.1 16.9l-1.6 1.6"/>',
  moon: '<path d="M20 14.2A8.3 8.3 0 1 1 9.8 4a6.6 6.6 0 0 0 10.2 10.2Z"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="8.5" cy="17" r="2"/>',
  receipt: '<path d="M6 3.5h12v17l-2.5-1.5L13 20.5 12 19l-1 1.5-2.5-1.5L6 20.5v-17Z"/><path d="M9 8.5h6M9 12h6M9 15.5h3.5"/>'
};

function safeClass(className) {
  return String(className ?? '').replace(/[^a-zA-Z0-9 _-]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function icon(name, size = 20, strokeWidth = 1.8, className = '') {
  const body = ICONS[name] || ICONS.info;
  const px = Number(size) > 0 ? Number(size) : 20;
  const sw = Number(strokeWidth) > 0 ? Number(strokeWidth) : 1.8;
  const cls = ('icon ' + safeClass(className)).trim();
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" width="${px}" height="${px}" stroke-width="${sw}" class="${cls}" aria-hidden="true" focusable="false">${body}</svg>`;
}

export function logoMark(size = 32) {
  const px = Number(size) > 0 ? Number(size) : 32;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" width="${px}" height="${px}" stroke-width="1.9" class="logo-mark" aria-hidden="true" focusable="false"><path d="M5.3 8.4h13.4l-1 10.6a1.9 1.9 0 0 1-1.9 1.7H8.2a1.9 1.9 0 0 1-1.9-1.7l-1-10.6Z"/><path d="M8.9 8.4V7a3.1 3.1 0 0 1 6.2 0v1.4"/><path d="M9.2 13.9l2.1 2.1 3.9-4.2"/></svg>`;
}

export const ICON_NAMES = Object.keys(ICONS);
