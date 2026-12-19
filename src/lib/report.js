/**
 * Mesin laporan Excel (template: Rekap Stock Opname & November Actual Sales).
 *
 * Dibagi 2 lapisan supaya mudah diuji:
 *  1. build*Sheets()  → fungsi murni: data → "spec" sheet (nilai, rumus, merge, style)
 *  2. makeWorkbookBlob() → adapter tipis: spec → file .xlsx lewat ExcelJS
 */

export const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

import { round3, sizeSuffix, parseBulk, skuToKg } from './sku.js';
export { sizeSuffix, parseBulk, skuToKg };

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DASH = '\u2013';                 // "–" = SKU ukuran ini tidak ada (sama dengan template)
const KG_FMT = '#,##0.00" KG"';

/* ───────── Tanggal ───────── */

const pad = n => String(n).padStart(2, '0');

// Tanggal LOKAL (bukan UTC) → "YYYY-MM-DD". Penting supaya jam 05.00 WIB tidak jadi "kemarin".
export function localDateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function formatDateID(s) {
  const [y, m, d] = s.split('-').map(Number);
  return `${d} ${MONTHS_ID[m - 1]} ${y}`;
}
export function stockFileName(s) {
  const [y, m, d] = s.split('-').map(Number);
  return `Rekap_Stock_Opname_${d}_${MONTHS_ID[m - 1]}_${y}.xlsx`;
}
export function salesFileName(year, month) {
  return `${MONTHS_ID[month - 1]}_${year}_actual_sales.xlsx`;
}

/* ───────── Ukuran SKU ───────── */

const SIZE_COLS   = ['100G', '200G', '250G', '500G', '1KG', '5KG', '20KG'];
const SIZE_LABELS = ['100 g', '200 g', '250 g', '500 g', '1 kg', '5 kg', '20 kg'];
const SIZE_KG     = [0.1, 0.2, 0.25, 0.5, 1, 5, 20];

const byName = (a, b) => {
  const x = a.toLowerCase(), y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
};
const colL = n => {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
};

/* ───────── Style (meniru template) ───────── */

export const STYLES = {
  stockTitle: { font: { size: 14, bold: true }, align: { h: 'center' } },
  stockHead:  { font: { bold: true }, align: { h: 'center' } },
  stockNum:   { align: { h: 'center' } },
  stockName:  { align: { h: 'left' } },

  salesTitle: { align: { h: 'center', v: 'center' } },
  salesHead:  { font: { size: 10 }, fill: 'FFB6D7A8', border: true, align: { h: 'center', v: 'center', wrap: true } },
  salesDate:  { font: { size: 10 }, fill: 'FFB6D7A8', border: true, align: { h: 'center', v: 'center' }, numFmt: 'd-mmm' },
  salesNo:    { font: { size: 10 }, align: { h: 'center', v: 'center' } },
  salesName:  { align: { v: 'center' } },
  salesQty:   { align: { h: 'center', v: 'center' }, numFmt: KG_FMT },
  salesLabel: { align: { h: 'center', v: 'center' } },

  rekapHead:  { fill: 'FFB6D7A8', border: true },
  rekapHeadC: { fill: 'FFB6D7A8', border: true, align: { h: 'center' } },
  rekapNo:    { font: { size: 10 }, align: { h: 'center', v: 'center' } },
  rekapName:  { align: { v: 'center' } },
  rekapQty:   { border: true, align: { h: 'center' }, numFmt: KG_FMT },
};

/* ═════════════ REKAP STOCK ═════════════ */

// Produk (hasil fetchProducts) → baris datar. Format yang sama dipakai untuk snapshot.
export function stockRowsFromProducts(products) {
  return products.flatMap(p => {
    const base = { product_name: p.name, kind: p.kind ?? 'chemical' };
    if (!p.skus || p.skus.length === 0) {
      return [{ ...base, sku_code: null, label: null, qty: 0, is_bulk: false }];
    }
    return p.skus.map(s => ({
      ...base, sku_code: s.sku_code, label: s.label, qty: Number(s.qty ?? 0), is_bulk: !!s.is_bulk,
    }));
  });
}

function stockSheet(products, dateStr) {
  const cells = [];
  cells.push(['A1', `Rekap Stock Opname AMS Kimia \u2014 ${formatDateID(dateStr)}`, 'stockTitle']);
  ['No.', 'Produk', ...SIZE_LABELS, 'Total pcs', 'Total KG', 'Bulk', 'Rincian Bulk (wadah × kg)']
    .forEach((h, i) => cells.push([`${colL(i + 1)}3`, h, 'stockHead']));

  products.forEach((p, i) => {
    const r = 4 + i;
    let pcs = 0, kg = 0;
    cells.push([`A${r}`, i + 1, 'stockNum']);
    cells.push([`B${r}`, p.name, 'stockName']);
    p.sizes.forEach((q, j) => {
      cells.push([`${colL(3 + j)}${r}`, q === null ? DASH : q, 'stockNum']);
      if (q !== null) { pcs += q; kg += q * SIZE_KG[j]; }
    });
    const kgFormula = SIZE_KG.map((w, j) => `N(${colL(3 + j)}${r})*${w}`).join('+');
    cells.push([`J${r}`, { f: `SUM(C${r}:I${r})`, r: pcs }, 'stockNum']);
    cells.push([`K${r}`, { f: kgFormula, r: round3(kg) }, 'stockNum']);
    cells.push([`L${r}`, round3(p.bulk), 'stockNum']);
    cells.push([`M${r}`, p.bulkNotes.join('; ') || null, 'stockName']);
  });

  return {
    name: 'Rekap Stock',
    widths: { A: 7, B: 32, C: 10, D: 10, E: 10, F: 10, G: 10, H: 10, I: 10, J: 12, K: 12, L: 10, M: 28 },
    merges: ['A1:M1'],
    freeze: { x: 2, y: 3 },
    cells,
  };
}

const KIND_SHEETS = {
  bottle: { name: 'Stock Kemasan', title: 'Stock Kemasan AMS Kimia', total: true },
  supply: { name: 'Stock Packing', title: 'Stock Perlengkapan Packing AMS Kimia', total: false },
};

// Sheet sederhana untuk kelompok non-kimia: No | Produk | Varian | Kode SKU | Qty
function itemSheet(rows, dateStr, cfg) {
  const sorted = [...rows].sort((a, b) =>
    byName(a.product_name, b.product_name) ||
    (skuToKg(a.sku_code) ?? 1e9) - (skuToKg(b.sku_code) ?? 1e9) ||
    byName(a.sku_code, b.sku_code));
  const cells = [['A1', `${cfg.title} \u2014 ${formatDateID(dateStr)}`, 'stockTitle']];
  ['No.', 'Produk', 'Varian', 'Kode SKU', 'Qty'].forEach((h, i) => cells.push([`${colL(i + 1)}3`, h, 'stockHead']));
  let total = 0;
  sorted.forEach((r, i) => {
    const n = 4 + i, q = Number(r.qty) || 0;
    total += q;
    cells.push([`A${n}`, i + 1, 'stockNum'], [`B${n}`, r.product_name, 'stockName'], [`C${n}`, r.label ?? '', 'stockNum'],
               [`D${n}`, r.sku_code, 'stockNum'], [`E${n}`, q, 'stockNum']);
  });
  const merges = ['A1:E1'];
  if (cfg.total) {
    const t = 4 + sorted.length;
    cells.push([`A${t}`, 'TOTAL', 'stockHead'], [`E${t}`, { f: `SUM(E4:E${t - 1})`, r: total }, 'stockHead']);
    merges.push(`A${t}:D${t}`);
  }
  return { name: cfg.name, widths: { A: 7, B: 28, C: 16, D: 18, E: 10 }, merges, freeze: null, cells };
}

function otherSheet(items, dateStr) {
  const cells = [['A1', `SKU di luar kolom template \u2014 ${formatDateID(dateStr)}`, 'stockTitle']];
  ['Produk', 'Kode SKU', 'Ukuran', 'Qty'].forEach((h, i) => cells.push([`${colL(i + 1)}3`, h, 'stockHead']));
  items.forEach((it, i) => {
    const n = 4 + i;
    cells.push([`A${n}`, it.product, 'stockName'], [`B${n}`, it.sku, 'stockNum'],
               [`C${n}`, it.label, 'stockNum'], [`D${n}`, it.qty, 'stockNum']);
  });
  return { name: 'SKU Lain', widths: { A: 32, B: 20, C: 14, D: 10 }, merges: ['A1:D1'], freeze: null, cells };
}

export function buildStockSheets(rows, dateStr) {
  const chem = new Map();
  const extra = { bottle: [], supply: [] };
  const others = [];

  for (const r of rows) {
    if (r.kind === 'bottle' || r.kind === 'supply') { if (r.sku_code) extra[r.kind].push(r); continue; }
    let p = chem.get(r.product_name);
    if (!p) {
      p = { name: r.product_name, sizes: Array(SIZE_COLS.length).fill(null), bulk: 0, bulkNotes: [] };
      chem.set(r.product_name, p);
    }
    if (!r.sku_code) continue;
    const qty = Number(r.qty) || 0;
    const suf = sizeSuffix(r.sku_code);
    const idx = SIZE_COLS.indexOf(suf);
    const bulk = parseBulk(r.sku_code);
    if (bulk) {
      p.bulk += qty * (bulk.kg ?? 1);                 // wadah × kg/wadah (bulk lama: 1:1)
      if (bulk.kg && qty > 0) p.bulkNotes.push(`${round3(qty)} × ${bulk.kg} kg`);
    }
    else if (idx >= 0) p.sizes[idx] = (p.sizes[idx] ?? 0) + qty;
    else if (qty > 0) others.push({ product: r.product_name, sku: r.sku_code, label: r.label ?? '', qty });
  }

  const products = [...chem.values()].sort((a, b) => byName(a.name, b.name));
  const sheets = [stockSheet(products, dateStr)];
  for (const kind of ['bottle', 'supply']) {
    if (extra[kind].length) sheets.push(itemSheet(extra[kind], dateStr, KIND_SHEETS[kind]));
  }
  if (others.length) sheets.push(otherSheet(others, dateStr));
  return {
    sheets,
    meta: { products: products.length, bottles: extra.bottle.length, supplies: extra.supply.length, others: others.length },
  };
}

/* ═════════════ ACTUAL SALES ═════════════ */

// Urutan baris persis seperti template. Produk lain yang terjual ditambahkan di bawahnya.
export const SALES_ROWS = [
  'Parafin Wax / Lilin', 'Hydrogen Fluoride (HF)', 'Soda Api (Flakes)', 'Kaporit Granular',
  'Kaporit Besar (Tablet)', 'Castor Oil', 'Potassium Sorbate', 'Pupuk NPK', 'Gandapura Liquid',
  'Texapon Pasta', 'Kaporit Kecil (Tablet)', 'White Oil', 'Soda Kue', 'MSG', 'Nitric Acid / HNO3',
  'HCL Liquid', 'Pelet Ikan', 'Solvent / Aseton Pembersih Kuku', 'Cuka Dapur', 'Sodium Benzoat',
  'Xanthan Gum', 'Kaporit Cair', 'Citric acid', 'Eucalyptus oil', 'Kaporit Powder',
];

// Nama di aplikasi → nama baris di template (kunci = nama dinormalisasi: huruf kecil tanpa simbol)
export const SALES_ALIAS = {
  pembersihfreonhf: 'Hydrogen Fluoride (HF)',
  eucalyptus: 'Eucalyptus oil',
};

const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

function salesWeekSheet(wi, week, rowNames, grid, year, month, monthUpper) {
  const k = week.end - week.start + 1;
  const lastDay = colL(2 + k);
  const totalCol = colL(3 + k);
  const n = rowNames.length;
  const gt = 4 + n;
  const cells = [];
  const rowTotals = [];

  cells.push(['A1', `${monthUpper} ACTUAL SALES BISNIS ONLINE`, 'salesTitle']);
  cells.push(['A2', 'No', 'salesHead'], ['B2', 'Product Name', 'salesHead'], ['C2', 'QTY', 'salesHead']);
  cells.push([`${totalCol}2`, `YTD ${monthUpper} ${year}`, 'salesHead']);
  for (let j = 0; j < k; j++) {
    const d = week.start + j;
    cells.push([`${colL(3 + j)}3`, { date: `${year}-${pad(month)}-${pad(d)}` }, 'salesDate']);
  }

  const colSums = Array(k).fill(0);
  rowNames.forEach((name, i) => {
    const r = 4 + i;
    cells.push([`A${r}`, i + 1, 'salesNo'], [`B${r}`, name, 'salesName']);
    let sum = 0;
    for (let j = 0; j < k; j++) {
      const v = grid.has(name) ? round3(grid.get(name)[week.start - 1 + j]) : 0;
      cells.push([`${colL(3 + j)}${r}`, v > 0 ? v : null, 'salesQty']);
      sum += v; colSums[j] += v;
    }
    sum = round3(sum);
    rowTotals.push(sum);
    cells.push([`${totalCol}${r}`, { f: `SUM(C${r}:${lastDay}${r})`, r: sum }, 'salesQty']);
  });

  cells.push([`A${gt}`, 'GRAND TOTAL', 'salesLabel']);
  let grand = 0;
  for (let j = 0; j < k; j++) {
    const c = colL(3 + j);
    cells.push([`${c}${gt}`, { f: `SUM(${c}4:${c}${gt - 1})`, r: round3(colSums[j]) }, 'salesQty']);
    grand += colSums[j];
  }
  cells.push([`${totalCol}${gt}`, { f: `SUM(C${gt}:${lastDay}${gt})`, r: round3(grand) }, 'salesQty']);

  const widths = { B: 31.66 };
  for (let j = 0; j < k; j++) widths[colL(3 + j)] = 12.66;
  widths[totalCol] = 13.66;

  return {
    totalCol, rowTotals,
    sheet: {
      name: `Minggu ${wi + 1}`,
      widths,
      merges: [`A1:${totalCol}1`, 'A2:A3', 'B2:B3', `C2:${lastDay}2`, `${totalCol}2:${totalCol}3`, `A${gt}:B${gt}`],
      freeze: null,
      cells,
    },
  };
}

export function buildSalesSheets(movements, year, month) {
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthUpper = MONTHS_ID[month - 1].toUpperCase();
  const known = new Map(SALES_ROWS.map(n => [norm(n), n]));
  const grid = new Map();
  const meta = { transactions: 0, totalKg: 0, skippedTransfer: 0, skippedBottle: 0 };
  const badSizes = new Set();
  const legacyBulk = new Set();

  for (const m of movements) {
    if ((m.note ?? '').startsWith('Transfer')) { meta.skippedTransfer++; continue; } // bulk→retail bukan penjualan
    const sku = m.skus;
    if (!sku) continue;
    if (sku.products?.kind && sku.products.kind !== 'chemical') { meta.skippedBottle++; continue; } // kemasan/packing bukan penjualan
    const kg = skuToKg(sku.sku_code);
    if (kg === null) { badSizes.add(sku.sku_code); continue; }
    if (parseBulk(sku.sku_code)?.kg === null) legacyBulk.add(sku.sku_code);
    const d = new Date(m.created_at);
    if (d.getFullYear() !== year || d.getMonth() + 1 !== month) continue;

    const pname = sku.products?.name ?? sku.sku_code;
    const key = norm(pname);
    const rowName = known.get(key) ?? known.get(norm(SALES_ALIAS[key] ?? '')) ?? pname;
    if (!grid.has(rowName)) grid.set(rowName, Array(daysInMonth).fill(0));
    const amt = Number(m.qty) * kg;
    grid.get(rowName)[d.getDate() - 1] += amt;
    meta.transactions++;
    meta.totalKg += amt;
  }

  const extras = [...grid.keys()].filter(n => !SALES_ROWS.includes(n)).sort(byName);
  const rowNames = [...SALES_ROWS, ...extras];

  const weeks = [];
  for (let s = 1; s <= daysInMonth; s += 7) weeks.push({ start: s, end: Math.min(s + 6, daysInMonth) });

  const built = weeks.map((w, i) => salesWeekSheet(i, w, rowNames, grid, year, month, monthUpper));

  // REKAP SEMUA: jumlah semua minggu per produk
  const rekap = [['A1', 'No', 'rekapHead'], ['B1', 'Nama Produk', 'rekapHead'], ['C1', 'Qty', 'rekapHeadC']];
  rowNames.forEach((name, i) => {
    const r = 4 + i;
    const refs = built.map((b, wi) => `'Minggu ${wi + 1}'!${b.totalCol}${r}`).join(',');
    const total = round3(built.reduce((s, b) => s + b.rowTotals[i], 0));
    rekap.push([`A${i + 2}`, i + 1, 'rekapNo'], [`B${i + 2}`, name, 'rekapName'],
               [`C${i + 2}`, { f: `SUM(${refs})`, r: total }, 'rekapQty']);
  });
  const rekapSheet = { name: 'REKAP SEMUA', widths: { B: 28.1, C: 42.66 }, merges: [], freeze: null, cells: rekap };

  const warnings = [];
  if (badSizes.size) {
    warnings.push(`Dilewati karena ukuran SKU tidak terbaca: ${[...badSizes].join(', ')} (kode SKU harus berakhiran ukuran, mis. -1KG, -500G, -BULK).`);
  }
  if (legacyBulk.size) {
    warnings.push(`SKU bulk tanpa berat dihitung 1 KG per unit: ${[...legacyBulk].join(', ')} — isi beratnya di Kelola → Berat Bulk.`);
  }
  return {
    sheets: [...built.map(b => b.sheet), rekapSheet],
    warnings,
    meta: { ...meta, totalKg: round3(meta.totalKg), rows: rowNames.length, extras, weeks: weeks.length },
  };
}

/* ═════════════ Adapter ExcelJS + unduh/bagikan ═════════════ */

function applyStyle(cell, s) {
  cell.font = { name: 'Calibri', size: s?.font?.size ?? 11, bold: !!s?.font?.bold };
  if (!s) return;
  if (s.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: s.fill } };
  if (s.border) {
    const b = { style: 'thin' };
    cell.border = { top: b, left: b, bottom: b, right: b };
  }
  if (s.align) {
    cell.alignment = { horizontal: s.align.h, vertical: s.align.v, wrapText: !!s.align.wrap };
  }
  if (s.numFmt) cell.numFmt = s.numFmt;
}

export async function makeWorkbookBlob(sheets) {
  const mod = await import('exceljs');
  const ExcelJS = mod.default ?? mod;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'AMS Kimia Stock';

  for (const sp of sheets) {
    const ws = wb.addWorksheet(sp.name);
    for (const [col, w] of Object.entries(sp.widths)) ws.getColumn(col).width = w;
    for (const [addr, value, styleKey] of sp.cells) {
      const cell = ws.getCell(addr);
      if (value && typeof value === 'object' && 'f' in value) {
        cell.value = { formula: value.f, result: value.r };
      } else if (value && typeof value === 'object' && 'date' in value) {
        const [y, m, d] = value.date.split('-').map(Number);
        cell.value = new Date(Date.UTC(y, m - 1, d));   // UTC supaya tanggal tidak geser zona waktu
      } else if (value !== null && value !== undefined) {
        cell.value = value;
      }
      applyStyle(cell, STYLES[styleKey]);
    }
    sp.merges.forEach(m => ws.mergeCells(m));
    if (sp.freeze) ws.views = [{ state: 'frozen', xSplit: sp.freeze.x, ySplit: sp.freeze.y }];
  }

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: XLSX_MIME });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function canShareFiles() {
  try {
    if (typeof navigator === 'undefined' || !navigator.canShare || !navigator.share) return false;
    const f = new File([new Uint8Array(1)], 'x.xlsx', { type: XLSX_MIME });
    return !!navigator.canShare({ files: [f] });
  } catch { return false; }
}

// true = berhasil dibagikan; false = perangkat tidak mendukung (pemanggil lanjut ke unduh biasa)
export async function shareBlob(blob, filename) {
  const file = new File([blob], filename, { type: XLSX_MIME });
  if (!navigator.canShare || !navigator.canShare({ files: [file] })) return false;
  await navigator.share({ files: [file], title: filename });
  return true;
}

// Tombol "Export Excel" di tab Stock: stok SEKARANG → langsung terunduh
export async function downloadStockNow(products) {
  const d = localDateStr();
  const { sheets } = buildStockSheets(stockRowsFromProducts(products), d);
  downloadBlob(await makeWorkbookBlob(sheets), stockFileName(d));
}

/* ═════════════ Panduan WA untuk karyawan ═════════════ */

const KIND_TITLES = [['chemical', 'PRODUK KIMIA'], ['bottle', 'KEMASAN (BOTOL / TOPLES)'], ['supply', 'PERLENGKAPAN PACKING']];

export function buildSkuListText(products) {
  const out = [];
  for (const [kind, title] of KIND_TITLES) {
    const list = products.filter(p => (p.kind ?? 'chemical') === kind).sort((a, b) => byName(a.name, b.name));
    if (!list.length) continue;
    out.push('', `*${title}*`);
    list.forEach((p, i) => {
      const skus = [...p.skus].sort((a, b) =>
        (skuToKg(a.sku_code) ?? 1e9) - (skuToKg(b.sku_code) ?? 1e9) || byName(a.sku_code, b.sku_code));
      out.push(`${i + 1}. ${p.name}`);
      out.push(skus.length ? `   ${skus.map(s => s.sku_code).join(', ')}` : '   (belum ada SKU)');
    });
  }
  return out.join('\n').trim();
}

export function buildWaGuide(products) {
  return [
    '\ud83d\udccc *PANDUAN CAPTION RESI \u2014 AMS KIMIA*',
    '',
    'Setiap kirim label pesanan, WAJIB sertakan caption ini di bawah foto/file label:',
    '',
    '```Product: [nama produk]',
    'SKU: [kode SKU dari daftar]',
    'Qty: [jumlah, angka bulat]```',
    '',
    'Contoh:',
    '```Product: White Oil',
    'SKU: COS-WOIL-250G',
    'Qty: 3```',
    '',
    'Lebih dari 1 produk \u2192 pisahkan dengan baris kosong.',
    '',
    '*ATURAN*',
    '\u2705 Qty angka bulat (1, 2, 5) \u2014 bukan 0.5',
    '\u2705 Kode SKU persis seperti daftar (huruf kapital)',
    '\u2705 Caption dikirim bersamaan dengan label',
    '\u274c Jangan singkat nama / ubah urutan baris / kirim label tanpa caption',
    '',
    '*KHUSUS BULK (pail / drum)*',
    '\u2022 Angka di kode = berat 1 wadah. Contoh: IND-NA-BULK35KG = 1 pail isi 35 kg.',
    '\u2022 Qty = JUMLAH WADAH, bukan kg. Jual 1 pail \u2192 Qty: 1 (sistem otomatis hitung 35 kg).',
    '\u2022 Jual eceran (mis. 1 kg)? Pakai SKU ukuran kecil (IND-NA-1KG), BUKAN SKU bulk.',
    '',
    '*DAFTAR SKU*',
    buildSkuListText(products),
  ].join('\n');
}
