/**
 * Mesin laporan Excel V9 — 100% selaras dengan template:
 *   1. Stock Opname AMS Kimia (KPI Cards + 7 Kolom Eceran 100g..20kg + Bulk KG + Catatan Mutasi Harian)
 *   2. Actual Sales Bulanan (Minggu 1..5 + KPI Resi Harian + REKAP SEMUA + Kontribusi % + YTD)
 *
 * Dibagi 2 lapisan:
 *   - build*Sheets()     : fungsi murni (data -> spec sheet)
 *   - makeWorkbookBlob() : adapter ExcelJS (spec -> .xlsx Blob)
 */

import { round3, sizeSuffix, parseBulk, bulkWeight, skuToKg, formatKgCompact, formatKgFixed } from './sku.js';
export { sizeSuffix, parseBulk, bulkWeight, skuToKg };

export const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];
export const MONTHS_SHORT_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des',
];
export const DAYS_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/* ───────── Tanggal ───────── */

const pad = n => String(n).padStart(2, '0');

export function localDateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function formatDateID(s) {
  const [y, m, d] = s.split('-').map(Number);
  return `${d} ${MONTHS_ID[m - 1]} ${y}`;
}
export function formatDateLongID(s) {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${DAYS_ID[dt.getDay()]}, ${d} ${MONTHS_ID[m - 1]} ${y}`;
}
export function formatDateShortID(s) {
  const [y, m, d] = s.split('-').map(Number);
  return `${d} ${MONTHS_SHORT_ID[m - 1]} ${y}`;
}
export function stockFileName(s) {
  const [y, m, d] = s.split('-').map(Number);
  return `Stock_Opname_AMS_Kimia_${d}_${MONTHS_SHORT_ID[m - 1]}_${y}.xlsx`;
}
export function stockRangeFileName(fromDate, toDate) {
  const [y1, m1, d1] = fromDate.split('-').map(Number);
  const [y2, m2, d2] = toDate.split('-').map(Number);
  if (y1 === y2 && m1 === m2) {
    return `Stock_Opname_AMS_Kimia_(${d1}-${d2}_${MONTHS_SHORT_ID[m1 - 1]}_${y1}).xlsx`;
  }
  return `Stock_Opname_AMS_Kimia_(${d1}_${MONTHS_SHORT_ID[m1 - 1]}_${y1}_sd_${d2}_${MONTHS_SHORT_ID[m2 - 1]}_${y2}).xlsx`;
}
export function salesFileName(year, month) {
  return `${MONTHS_ID[month - 1]}_Actual_Sales_${year}.xlsx`;
}

/* ───────── Helper Kolom & Urutan ───────── */

// 7 kolom eceran persis sesuai template (tanpa 20g)
const SIZE_COLS   = ['100G', '200G', '250G', '500G', '1KG', '5KG', '20KG'];
const SIZE_LABELS = ['100 g', '200 g', '250 g', '500 g', '1 kg', '5 kg', '20 kg'];
const SIZE_KG     = [0.1, 0.2, 0.25, 0.5, 1, 5, 20];

const byName = (a, b) => {
  const x = String(a).toLowerCase(), y = String(b).toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
};
const colL = n => {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
};
const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/* ───────── Style Palette (persis template Excel AMS Kimia) ───────── */

export const STYLES = {
  // Stock Opname styles
  soTitle:    { font: { size: 14, bold: true, color: 'FFFFFFFF' }, fill: 'FF1B365D', align: { h: 'center', v: 'center' } },
  soSub:      { font: { size: 10, color: 'FF1E293B' }, fill: 'FFE2E8F0', align: { h: 'center', v: 'center' } },
  soKpiLbl:   { font: { size: 8.5, bold: true, color: 'FF475569' }, fill: 'FFF1F5F9', border: true, align: { h: 'center', v: 'center' } },
  soKpiItem:  { font: { size: 11, bold: true, color: 'FF0F172A' }, fill: 'FFE6EEF8', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0" Item"' },
  soKpiPcs:   { font: { size: 11, bold: true, color: 'FF0F172A' }, fill: 'FFE6EEF8', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0" pcs"' },
  soKpiKg:    { font: { size: 11, bold: true, color: 'FF0F172A' }, fill: 'FFE6EEF8', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0.00" KG"' },
  soGrpDark:  { font: { size: 9.5, bold: true, color: 'FFFFFFFF' }, fill: 'FF1B365D', border: true, align: { h: 'center', v: 'center' } },
  soGrpMid:   { font: { size: 9.5, bold: true, color: 'FFFFFFFF' }, fill: 'FF2C4A70', border: true, align: { h: 'center', v: 'center' } },
  soHead:     { font: { size: 10, bold: true, color: 'FFFFFFFF' }, fill: 'FF1B365D', border: true, align: { h: 'center', v: 'center', wrap: true } },
  soNo:       { font: { size: 10, color: 'FF1E293B' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' } },
  soName:     { font: { size: 10, color: 'FF1E293B' }, fill: 'FFFFFFFF', border: true, align: { h: 'left', v: 'center' } },
  soDash:     { font: { size: 10, color: 'FF94A3B8' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' } },
  soInt:      { font: { size: 10, color: 'FF1E293B' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0' },
  soSubPcs:   { font: { size: 10, bold: true, color: 'FF0F172A' }, fill: 'FFEEF2F6', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0' },
  soSubKg:    { font: { size: 10, bold: true, color: 'FF0F172A' }, fill: 'FFEEF2F6', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0.00' },
  soBulkKg:   { font: { size: 10, color: 'FF1E293B' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0.00' },
  soGrandKg:  { font: { size: 10, bold: true, color: 'FF0F172A' }, fill: 'FFE6EEF8', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0.00' },
  soTotLbl:   { font: { size: 10, bold: true, color: 'FF0F172A' }, fill: 'FFDCE6F1', border: true, align: { h: 'center', v: 'center' } },
  soTotInt:   { font: { size: 10, bold: true, color: 'FF0F172A' }, fill: 'FFDCE6F1', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0' },
  soTotKg:    { font: { size: 10, bold: true, color: 'FF0F172A' }, fill: 'FFDCE6F1', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0.00' },
  soMutTitle: { font: { size: 10, bold: true, color: 'FFFFFFFF' }, fill: 'FF1E3A5F', border: true, align: { h: 'left', v: 'center' } },
  soMutHead:  { font: { size: 9.5, bold: true, color: 'FF0F172A' }, fill: 'FFE2E8F0', border: true, align: { h: 'center', v: 'center' } },
  soMutCell:  { font: { size: 9.5, color: 'FF1E293B' }, fill: 'FFFFFFFF', border: true, align: { h: 'left', v: 'center', wrap: true } },
  soMutNo:    { font: { size: 9.5, color: 'FF1E293B' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' } },

  // Actual Sales styles
  asTitle:    { font: { size: 13, bold: true, color: 'FFFFFFFF' }, fill: 'FF1E3A5F', align: { h: 'center', v: 'center' } },
  asSub:      { font: { size: 9, color: 'FF334155' }, fill: 'FFE2E8F0', align: { h: 'center', v: 'center' } },
  asHead:     { font: { size: 10, bold: true, color: 'FFFFFFFF' }, fill: 'FF2B4C7E', border: true, align: { h: 'center', v: 'center', wrap: true } },
  asDate:     { font: { size: 10, bold: true, color: 'FF1E293B' }, fill: 'FFCBD5E1', border: true, align: { h: 'center', v: 'center' } },
  asNo:       { font: { size: 10, color: 'FF0F172A' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' } },
  asName:     { font: { size: 10, color: 'FF0F172A' }, fill: 'FFFFFFFF', border: true, align: { h: 'left', v: 'center' } },
  asNum:      { font: { size: 10, color: 'FF0F172A' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0.00' },
  asTotCol:   { font: { size: 10, bold: true, color: 'FF1E3A5F' }, fill: 'FFEFF6FF', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0.00' },
  asPrevCol:  { font: { size: 10, color: 'FF0F172A' }, fill: 'FFF1F5F9', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0.00' },
  asPct:      { font: { size: 10, color: 'FF0F172A' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' }, numFmt: '0.0%' },
  asGrandLbl: { font: { size: 10, bold: true, color: 'FFFFFFFF' }, fill: 'FF1E3A5F', border: true, align: { h: 'left', v: 'center' } },
  asGrandNum: { font: { size: 10, bold: true, color: 'FFFFFFFF' }, fill: 'FF1E3A5F', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0.00' },
  asGrandPct: { font: { size: 10, bold: true, color: 'FFFFFFFF' }, fill: 'FF1E3A5F', border: true, align: { h: 'center', v: 'center' }, numFmt: '0.0%' },
  asMetLbl:   { font: { size: 10, bold: true, color: 'FF1E293B' }, fill: 'FFE2E8F0', border: true, align: { h: 'left', v: 'center' } },
  asMetInt:   { font: { size: 10, color: 'FF0F172A' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0' },
  asMetAvg:   { font: { size: 10, bold: true, color: 'FF1E3A5F' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0.00' },
  asMetAct:   { font: { size: 10, bold: true, color: 'FF1E3A5F' }, fill: 'FFFFFFFF', border: true, align: { h: 'center', v: 'center' }, numFmt: '#,##0' },
};

/* ═════════════ 1. REKAP STOCK OPNAME HARIAN ═════════════ */

export function stockRowsFromProducts(products) {
  return products.flatMap(p => {
    const base = { product_name: p.name, kind: p.kind ?? 'chemical' };
    if (!p.skus || p.skus.length === 0) {
      return [{ ...base, sku_code: null, label: null, qty: 0, open_kg: 0, bulk_kg: null, is_bulk: false }];
    }
    return p.skus.map(s => ({
      ...base,
      sku_code: s.sku_code,
      label: s.label,
      qty: Number(s.qty ?? 0),
      open_kg: Number(s.open_kg ?? 0),
      bulk_kg: s.bulk_kg != null ? Number(s.bulk_kg) : null,
      is_bulk: !!s.is_bulk,
    }));
  });
}

function formatUnitCompact(kg) {
  if (kg >= 1) return `${formatKgCompact(kg)} kg`;
  return `${Math.round(kg * 1000)} g`;
}

/** Ringkas mutasi harian (penjualan, restock/pecah, penyesuaian bulk) per produk untuk Catatan Mutasi Excel. */
export function summarizeDailyMutations(movements = []) {
  const byProd = new Map();
  const ensure = name => {
    if (!byProd.has(name)) {
      byProd.set(name, { name, sales: new Map(), salesKg: 0, restocks: new Map(), bulkDeltaKg: 0, notes: [] });
    }
    return byProd.get(name);
  };

  for (const m of movements) {
    const sku = m.skus;
    if (!sku) continue;
    if (sku.products?.kind && sku.products.kind !== 'chemical') continue;
    const pname = sku.products?.name ?? sku.sku_code;
    const note = String(m.note ?? '');
    const isTransfer = note.startsWith('Transfer');
    const isBulk = !!parseBulk(sku);
    const unitKg = skuToKg(sku) ?? 1;
    const qty = Number(m.qty) || 0;
    const totalKg = round3(qty * unitKg);
    const p = ensure(pname);

    if (m.type === 'out' && !isTransfer) {
      const key = isBulk ? `BULK:${unitKg}` : `RET:${unitKg}`;
      const prev = p.sales.get(key) ?? { qty: 0, kg: unitKg, isBulk };
      prev.qty = round3(prev.qty + qty);
      p.sales.set(key, prev);
      p.salesKg = round3(p.salesKg + totalKg);
      if (isBulk) p.bulkDeltaKg = round3(p.bulkDeltaKg - totalKg);
    } else if (m.type === 'out' && isTransfer && isBulk) {
      // Ambil angka kg dari catatan "Transfer ke retail: X kg ..." jika ada
      const mk = note.match(/:\s*([0-9]+(?:[.,][0-9]+)?)\s*kg/i);
      const consumed = mk ? Number(mk[1].replace(',', '.')) : totalKg;
      p.bulkDeltaKg = round3(p.bulkDeltaKg - consumed);
      p.notes.push(note);
    } else if (m.type === 'in') {
      const key = isBulk ? `BULK:${unitKg}` : `RET:${unitKg}`;
      const prev = p.restocks.get(key) ?? { qty: 0, kg: unitKg, isBulk };
      prev.qty = round3(prev.qty + qty);
      p.restocks.set(key, prev);
      if (isBulk) p.bulkDeltaKg = round3(p.bulkDeltaKg + totalKg);
    }
  }

  return [...byProd.values()]
    .filter(p => p.sales.size > 0 || p.restocks.size > 0 || Math.abs(p.bulkDeltaKg) > 1e-9)
    .sort((a, b) => b.salesKg - a.salesKg || byName(a.name, b.name))
    .map(p => {
      const salesList = [...p.sales.values()].sort((a, b) => (b.isBulk - a.isBulk) || (b.kg - a.kg));
      const salesText = salesList.length
        ? salesList.map(it => it.isBulk ? `${formatKgCompact(round3(it.qty * it.kg))} kg (Bulk)` : `${it.qty}x${formatUnitCompact(it.kg)}`).join(', ')
          + ` (${formatKgFixed(p.salesKg)} kg)`
        : '-';

      const resList = [...p.restocks.values()].sort((a, b) => (b.isBulk - a.isBulk) || (b.kg - a.kg));
      const restockText = resList.length
        ? resList.map(it => it.isBulk ? `+${it.qty} wadah Bulk (+${formatKgFixed(round3(it.qty * it.kg))} kg)` : `+${it.qty} pcs (${formatUnitCompact(it.kg)})`).join(', ')
        : '-';

      const bulkText = Math.abs(p.bulkDeltaKg) > 1e-9
        ? `${p.bulkDeltaKg > 0 ? '+' : ''}${formatKgFixed(p.bulkDeltaKg)} kg`
        : '-';

      const ketParts = [];
      if (p.salesKg > 0) ketParts.push(`Keluar ${formatKgFixed(p.salesKg)} kg`);
      if (resList.length) {
        const resKg = round3(resList.reduce((s, it) => s + it.qty * it.kg, 0));
        ketParts.push(`Masuk ${formatKgFixed(resKg)} kg`);
      }
      return {
        name: p.name,
        salesText,
        restockText,
        bulkText,
        ketText: ketParts.join('; ') || '-',
      };
    });
}

function buildOneStockSheet(products, dateStr, sheetName, mutations = []) {
  const cells = [];
  const merges = [];
  const startRow = 9;
  const lastRow = startRow + products.length - 1;
  const totRow = lastRow + 1;

  // Title & Subtitle
  cells.push(['A1', 'AMS KIMIA \u2014 REKAP STOCK OPNAME HARIAN', 'soTitle']);
  cells.push(['A2', `Divisi Online \u2022 ${formatDateLongID(dateStr)} (Aktual Setelah Penjualan & Restock)`, 'soSub']);
  merges.push('A1:M1', 'A2:M2');

  // KPI Summary Cards (R4:R5)
  cells.push(
    ['A4', 'TOTAL ITEM PRODUK', 'soKpiLbl'],
    ['C4', 'TOTAL KEMASAN ECERAN', 'soKpiLbl'],
    ['F4', 'TOTAL BERAT ECERAN', 'soKpiLbl'],
    ['I4', 'TOTAL STOK BULK', 'soKpiLbl'],
    ['L4', 'GRAND TOTAL STOK FISIK', 'soKpiLbl'],
  );
  merges.push('A4:B4', 'C4:E4', 'F4:H4', 'I4:K4', 'L4:M4');

  let sumPcs = 0, sumRetailKg = 0, sumBulkKg = 0;
  const colSums = Array(SIZE_COLS.length).fill(0);

  products.forEach((p, i) => {
    const r = startRow + i;
    let pcs = 0, kg = 0;
    cells.push([`A${r}`, i + 1, 'soNo']);
    cells.push([`B${r}`, p.name, 'soName']);

    p.sizes.forEach((q, j) => {
      const col = colL(3 + j);
      if (q === null) {
        cells.push([`${col}${r}`, '-', 'soDash']);
      } else {
        cells.push([`${col}${r}`, q, 'soInt']);
        pcs += q;
        kg += q * SIZE_KG[j];
        colSums[j] += q;
      }
    });

    kg = round3(kg);
    const bulkKg = round3(p.bulk);
    const grandKg = round3(kg + bulkKg);
    sumPcs += pcs;
    sumRetailKg = round3(sumRetailKg + kg);
    sumBulkKg = round3(sumBulkKg + bulkKg);

    const kFormula = `SUM(C${r})*0.1+SUM(D${r})*0.2+SUM(E${r})*0.25+SUM(F${r})*0.5+SUM(G${r})*1+SUM(H${r})*5+SUM(I${r})*20`;
    cells.push(
      [`J${r}`, { f: `SUM(C${r}:I${r})`, r: pcs }, 'soSubPcs'],
      [`K${r}`, { f: kFormula, r: kg }, 'soSubKg'],
      [`L${r}`, bulkKg, 'soBulkKg'],
      [`M${r}`, { f: `K${r}+L${r}`, r: grandKg }, 'soGrandKg'],
    );
  });

  const sumGrandKg = round3(sumRetailKg + sumBulkKg);

  // KPI Formula Values (Row 5)
  cells.push(
    ['A5', { f: `COUNTA(B${startRow}:B${lastRow})`, r: products.length }, 'soKpiItem'],
    ['C5', { f: `J${totRow}`, r: sumPcs }, 'soKpiPcs'],
    ['F5', { f: `K${totRow}`, r: sumRetailKg }, 'soKpiKg'],
    ['I5', { f: `L${totRow}`, r: sumBulkKg }, 'soKpiKg'],
    ['L5', { f: `M${totRow}`, r: sumGrandKg }, 'soKpiKg'],
  );
  merges.push('A5:B5', 'C5:E5', 'F5:H5', 'I5:K5', 'L5:M5');

  // Group headers (Row 7) & Column headers (Row 8)
  cells.push(
    ['A7', 'IDENTITAS PRODUK', 'soGrpDark'],
    ['C7', 'RINCIAN STOK KEMASAN ECERAN (PCS)', 'soGrpMid'],
    ['J7', 'REKAPITULASI TOTAL STOK', 'soGrpDark'],
  );
  merges.push('A7:B7', 'C7:I7', 'J7:M7');

  ['No', 'Nama Produk', ...SIZE_LABELS, 'Total Eceran (pcs)', 'Total Eceran (KG)', 'Stok Bulk (KG)', 'Grand Total (KG)']
    .forEach((h, i) => cells.push([`${colL(i + 1)}8`, h, 'soHead']));

  // TOTAL KESELURUHAN row
  cells.push([`A${totRow}`, 'TOTAL KESELURUHAN', 'soTotLbl']);
  merges.push(`A${totRow}:B${totRow}`);
  SIZE_COLS.forEach((_, j) => {
    const col = colL(3 + j);
    cells.push([`${col}${totRow}`, { f: `SUM(${col}${startRow}:${col}${lastRow})`, r: colSums[j] }, 'soTotInt']);
  });
  cells.push(
    [`J${totRow}`, { f: `SUM(J${startRow}:J${lastRow})`, r: sumPcs }, 'soTotInt'],
    [`K${totRow}`, { f: `SUM(K${startRow}:K${lastRow})`, r: sumRetailKg }, 'soTotKg'],
    [`L${totRow}`, { f: `SUM(L${startRow}:L${lastRow})`, r: sumBulkKg }, 'soTotKg'],
    [`M${totRow}`, { f: `SUM(M${startRow}:M${lastRow})`, r: sumGrandKg }, 'soTotKg'],
  );

  // CATATAN MUTASI PENJUALAN & RESTOCK HARIAN
  if (mutations.length > 0) {
    const mTitleRow = totRow + 2;
    const mHeadRow  = mTitleRow + 1;
    cells.push([`A${mTitleRow}`, 'CATATAN MUTASI PENJUALAN & RESTOCK HARIAN', 'soMutTitle']);
    merges.push(`A${mTitleRow}:M${mTitleRow}`);

    cells.push(
      [`A${mHeadRow}`, 'No', 'soMutHead'],
      [`B${mHeadRow}`, 'Produk', 'soMutHead'],
      [`C${mHeadRow}`, 'Penjualan Keluar', 'soMutHead'],
      [`F${mHeadRow}`, 'Restock / Pecah Kemasan', 'soMutHead'],
      [`I${mHeadRow}`, 'Penyesuaian Bulk', 'soMutHead'],
      [`K${mHeadRow}`, 'Keterangan', 'soMutHead'],
    );
    merges.push(`C${mHeadRow}:E${mHeadRow}`, `F${mHeadRow}:H${mHeadRow}`, `I${mHeadRow}:J${mHeadRow}`, `K${mHeadRow}:M${mHeadRow}`);

    mutations.forEach((m, idx) => {
      const r = mHeadRow + 1 + idx;
      cells.push(
        [`A${r}`, idx + 1, 'soMutNo'],
        [`B${r}`, m.name, 'soMutCell'],
        [`C${r}`, m.salesText, 'soMutCell'],
        [`F${r}`, m.restockText, 'soMutCell'],
        [`I${r}`, m.bulkText, 'soMutCell'],
        [`K${r}`, m.ketText, 'soMutCell'],
      );
      merges.push(`C${r}:E${r}`, `F${r}:H${r}`, `I${r}:J${r}`, `K${r}:M${r}`);
    });
  }

  return {
    name: sheetName,
    widths: { A: 6, B: 33, C: 9, D: 9, E: 9, F: 9, G: 9, H: 9, I: 9, J: 16, K: 17, L: 15, M: 17 },
    rowHeights: { 1: 28, 2: 20, 4: 18, 5: 24, 7: 20, 8: 26 },
    merges,
    freeze: { x: 2, y: 8 },
    cells,
  };
}

const KIND_SHEETS = {
  bottle: { name: 'Stock Kemasan', title: 'STOCK KEMASAN AMS KIMIA', total: true },
  supply: { name: 'Stock Packing', title: 'STOCK PERLENGKAPAN PACKING AMS KIMIA', total: false },
};

function itemSheet(rows, dateStr, cfg) {
  const sorted = [...rows].sort((a, b) =>
    byName(a.product_name, b.product_name) ||
    (skuToKg(a.sku_code) ?? 1e9) - (skuToKg(b.sku_code) ?? 1e9) ||
    byName(a.sku_code, b.sku_code));
  const cells = [
    ['A1', cfg.title, 'soTitle'],
    ['A2', `Divisi Online \u2022 ${formatDateLongID(dateStr)}`, 'soSub'],
  ];
  ['No', 'Produk', 'Varian', 'Kode SKU', 'Qty'].forEach((h, i) => cells.push([`${colL(i + 1)}4`, h, 'soHead']));
  let total = 0;
  sorted.forEach((r, i) => {
    const n = 5 + i, q = Number(r.qty) || 0;
    total += q;
    cells.push(
      [`A${n}`, i + 1, 'soNo'],
      [`B${n}`, r.product_name, 'soName'],
      [`C${n}`, r.label ?? '', 'soNo'],
      [`D${n}`, r.sku_code, 'soNo'],
      [`E${n}`, q, 'soInt'],
    );
  });
  const merges = ['A1:E1', 'A2:E2'];
  if (cfg.total) {
    const t = 5 + sorted.length;
    cells.push([`A${t}`, 'TOTAL', 'soTotLbl'], [`E${t}`, { f: `SUM(E5:E${t - 1})`, r: total }, 'soTotInt']);
    merges.push(`A${t}:D${t}`);
  }
  return { name: cfg.name, widths: { A: 7, B: 28, C: 18, D: 18, E: 12 }, rowHeights: { 1: 26, 2: 19, 4: 22 }, merges, freeze: { x: 0, y: 4 }, cells };
}

function otherSheet(items, dateStr) {
  const cells = [
    ['A1', 'SKU UKURAN KHUSUS (DI LUAR 7 KOLOM ECERAN)', 'soTitle'],
    ['A2', `Divisi Online \u2022 ${formatDateLongID(dateStr)}`, 'soSub'],
  ];
  ['No', 'Produk', 'Kode SKU', 'Ukuran', 'Qty'].forEach((h, i) => cells.push([`${colL(i + 1)}4`, h, 'soHead']));
  items.forEach((it, i) => {
    const n = 5 + i;
    cells.push(
      [`A${n}`, i + 1, 'soNo'],
      [`B${n}`, it.product, 'soName'],
      [`C${n}`, it.sku, 'soNo'],
      [`D${n}`, it.label, 'soNo'],
      [`E${n}`, it.qty, 'soInt'],
    );
  });
  return { name: 'SKU Khusus', widths: { A: 7, B: 30, C: 20, D: 16, E: 12 }, rowHeights: { 1: 26, 2: 19, 4: 22 }, merges: ['A1:E1', 'A2:E2'], freeze: null, cells };
}

function groupRowsForStock(rows) {
  const chem = new Map();
  const extra = { bottle: [], supply: [] };
  const others = [];

  for (const r of rows) {
    if (r.kind === 'bottle' || r.kind === 'supply') {
      if (r.sku_code) extra[r.kind].push(r);
      continue;
    }
    let p = chem.get(r.product_name);
    if (!p) {
      p = { name: r.product_name, sizes: Array(SIZE_COLS.length).fill(null), bulk: 0 };
      chem.set(r.product_name, p);
    }
    if (!r.sku_code) continue;
    const qty = Number(r.qty) || 0;
    const suf = sizeSuffix(r.sku_code);
    const idx = SIZE_COLS.indexOf(suf);
    const bulk = parseBulk(r);
    if (bulk) {
      const open = Number(r.open_kg) || 0;
      p.bulk = round3(p.bulk + qty * (bulk.kg ?? 1) + open);
    } else if (idx >= 0) {
      p.sizes[idx] = (p.sizes[idx] ?? 0) + qty;
    } else if (qty > 0) {
      others.push({ product: r.product_name, sku: r.sku_code, label: r.label ?? '', qty });
    }
  }
  const products = [...chem.values()].sort((a, b) => byName(a.name, b.name));
  return { products, extra, others };
}

export function buildStockSheets(rows, dateStr, dayMovements = []) {
  const { products, extra, others } = groupRowsForStock(rows);
  const mutations = summarizeDailyMutations(dayMovements);
  const sheets = [buildOneStockSheet(products, dateStr, formatDateShortID(dateStr), mutations)];
  for (const kind of ['bottle', 'supply']) {
    if (extra[kind].length) sheets.push(itemSheet(extra[kind], dateStr, KIND_SHEETS[kind]));
  }
  if (others.length) sheets.push(otherSheet(others, dateStr));
  return {
    sheets,
    meta: { products: products.length, bottles: extra.bottle.length, supplies: extra.supply.length, others: others.length, mutations: mutations.length },
  };
}

/**
 * Buat 1 workbook berisi banyak sheet harian (persis Stock Opname AMS Kimia 1-11 Des 2026.xlsx).
 * entries: [{ dateStr, rows, movements }]
 */
export function buildMultiDayStockSheets(entries) {
  const sheets = [];
  let lastExtra = null, lastOthers = [], lastDate = '';
  for (const entry of entries) {
    const { products, extra, others } = groupRowsForStock(entry.rows);
    const mutations = summarizeDailyMutations(entry.movements ?? []);
    sheets.push(buildOneStockSheet(products, entry.dateStr, formatDateShortID(entry.dateStr), mutations));
    lastExtra = extra;
    lastOthers = others;
    lastDate = entry.dateStr;
  }
  if (lastExtra) {
    for (const kind of ['bottle', 'supply']) {
      if (lastExtra[kind].length) sheets.push(itemSheet(lastExtra[kind], lastDate, KIND_SHEETS[kind]));
    }
  }
  if (lastOthers.length) sheets.push(otherSheet(lastOthers, lastDate));
  return { sheets, meta: { days: entries.length } };
}

/* ═════════════ 2. ACTUAL SALES BULANAN (TEMPLATE BARU 26 PRODUK + KPI + YTD) ═════════════ */

export const SALES_ROWS = [
  'Parafin Wax/Lilin',
  'HF',
  'Soda Api',
  'Kaporit Granular',
  'Kaporit Besar',
  'Castor Oil',
  'Potassium Sorbate',
  'Pupuk NPK',
  'Gandapura Liquid',
  'Texapon Pasta',
  'Kaporit Kecil',
  'White Oil',
  'Soda Kue',
  'MSG',
  'Nitric Acid',
  'HCL Liquid',
  'Pelet Ikan',
  'Solvent',
  'Cuka Dapur',
  'Sodium Benzoat',
  'Xanthan Gum',
  'Kaporit Cair',
  'Citric Acid',
  'Eucalyptus oil',
  'Kaporit Powder',
  'PAC',
];

export const SALES_ALIAS = {
  parafinwaxlilin: 'Parafin Wax/Lilin',
  pembersihfreonhf: 'HF',
  hydrogenfluoridehf: 'HF',
  sodaapiflakes: 'Soda Api',
  kaporitbesartablet: 'Kaporit Besar',
  kaporitkeciltablet: 'Kaporit Kecil',
  nitricacidhno3: 'Nitric Acid',
  solventasetonpembersihkuku: 'Solvent',
  eucalyptus: 'Eucalyptus oil',
  citricacid: 'Citric Acid',
};

function mapSalesRowName(rawName, knownMap) {
  const key = norm(rawName);
  if (knownMap.has(key)) return knownMap.get(key);
  if (SALES_ALIAS[key]) return SALES_ALIAS[key];
  return rawName;
}

function buildSalesWeekSheet({
  wi, week, rowNames, grid, txCounts, prevTotals,
  year, month, monthUpper, monthShort, prevMonthUpper, prevYear, prevWeekYtdCol,
}) {
  const k = week.end - week.start + 1;
  const lastDayCol = colL(2 + k);
  const totCol     = colL(3 + k);
  const prevCol    = colL(4 + k);
  const ytdCol     = colL(5 + k);
  const n          = rowNames.length;
  const startRow   = 5;
  const lastRow    = startRow + n - 1;
  const gt         = lastRow + 1;
  const rTx        = gt + 2;
  const rAvg       = gt + 3;
  const rAct       = gt + 4;

  const cells = [];
  const rowTotals = [];
  const rowYtd = [];

  // Title & Subtitle
  cells.push(['A1', `ACTUAL SALES AMS KIMIA - ${monthUpper} ${year} (MINGGU ${wi + 1}: ${week.start} - ${week.end} ${monthUpper} ${year})`, 'asTitle']);
  cells.push(['A2', 'PT Aba Mandiri Sejahtera Kimia | Satuan: Kg', 'asSub']);

  // Headers Row 3 & 4
  cells.push(
    ['A3', 'No', 'asHead'],
    ['B3', 'Product Name', 'asHead'],
    ['C3', 'QTY (Kg)', 'asHead'],
    [`${totCol}3`, `TOTAL MINGGU ${wi + 1}\n(Kg)`, 'asHead'],
    [`${prevCol}3`, `YTD ${prevMonthUpper}\n${prevYear} (Kg)`, 'asHead'],
    [`${ytdCol}3`, `YTD ${monthUpper}\n${year} (Kg)`, 'asHead'],
  );
  for (let j = 0; j < k; j++) {
    const d = week.start + j;
    cells.push([`${colL(3 + j)}4`, `${d} ${monthShort} ${year}`, 'asDate']);
  }

  const colSums = Array(k).fill(0);
  const colActive = Array(k).fill(0);
  let sumTotCol = 0, sumPrevCol = 0, sumYtdCol = 0;
  let weekActiveCount = 0;

  rowNames.forEach((name, i) => {
    const r = startRow + i;
    cells.push([`A${r}`, i + 1, 'asNo'], [`B${r}`, name, 'asName']);
    let wSum = 0;
    for (let j = 0; j < k; j++) {
      const v = grid.has(name) ? round3(grid.get(name)[week.start - 1 + j]) : 0;
      cells.push([`${colL(3 + j)}${r}`, v, 'asNum']);
      wSum += v;
      colSums[j] += v;
      if (v > 0) colActive[j]++;
    }
    wSum = round3(wSum);
    if (wSum > 0) weekActiveCount++;
    rowTotals.push(wSum);
    sumTotCol = round3(sumTotCol + wSum);

    const prevVal = round3(prevTotals.get(name) ?? 0);
    sumPrevCol = round3(sumPrevCol + prevVal);

    // Rumus YTD sesuai template asli user:
    // Minggu 1: =J5 | Minggu 2..5: ='Minggu prev'!L5+J5 (kumulatif bulan berjalan, dengan YTD bulan lalu di kolom K sebagai perbandingan)
    let ytdVal, ytdFormula;
    if (wi === 0) {
      ytdVal = wSum;
      ytdFormula = `${totCol}${r}`;
    } else {
      const prevCum = prevWeekYtdCol.values[i];
      ytdVal = round3(prevCum + wSum);
      ytdFormula = `'Minggu ${wi}'!${prevWeekYtdCol.col}${r}+${totCol}${r}`;
    }
    rowYtd.push(ytdVal);
    sumYtdCol = round3(sumYtdCol + ytdVal);

    cells.push(
      [`${totCol}${r}`, { f: `SUM(C${r}:${lastDayCol}${r})`, r: wSum }, 'asTotCol'],
      [`${prevCol}${r}`, prevVal, 'asPrevCol'],
      [`${ytdCol}${r}`, { f: ytdFormula, r: ytdVal }, 'asTotCol'],
    );
  });

  // GRAND TOTAL (KG)
  cells.push([`A${gt}`, '', 'asGrandLbl'], [`B${gt}`, 'GRAND TOTAL (KG)', 'asGrandLbl']);
  for (let j = 0; j < k; j++) {
    const c = colL(3 + j);
    cells.push([`${c}${gt}`, { f: `SUM(${c}${startRow}:${c}${lastRow})`, r: round3(colSums[j]) }, 'asGrandNum']);
  }
  cells.push(
    [`${totCol}${gt}`, { f: `SUM(${totCol}${startRow}:${totCol}${lastRow})`, r: sumTotCol }, 'asGrandNum'],
    [`${prevCol}${gt}`, { f: `SUM(${prevCol}${startRow}:${prevCol}${lastRow})`, r: sumPrevCol }, 'asGrandNum'],
    [`${ytdCol}${gt}`, { f: `SUM(${ytdCol}${startRow}:${ytdCol}${lastRow})`, r: sumYtdCol }, 'asGrandNum'],
  );

  // 3 Baris KPI Harian (R33..R35)
  cells.push(
    [`A${rTx}`, '', 'asMetLbl'], [`B${rTx}`, 'Jumlah Transaksi / Resi Harian', 'asMetLbl'],
    [`A${rAvg}`, '', 'asMetLbl'], [`B${rAvg}`, 'Rata-rata Volume per Resi (Kg/Resi)', 'asMetLbl'],
    [`A${rAct}`, '', 'asMetLbl'], [`B${rAct}`, 'Jumlah Produk Aktif Terjual (>0 Kg)', 'asMetLbl'],
  );

  let weekTx = 0;
  for (let j = 0; j < k; j++) {
    const c = colL(3 + j);
    const tx = txCounts[week.start - 1 + j] || 0;
    weekTx += tx;
    const avg = tx > 0 ? round3(colSums[j] / tx) : 0;
    cells.push(
      [`${c}${rTx}`, tx, 'asMetInt'],
      [`${c}${rAvg}`, { f: `IF(${c}${rTx}>0, ${c}${gt}/${c}${rTx}, 0)`, r: avg }, 'asMetAvg'],
      [`${c}${rAct}`, { f: `COUNTIF(${c}${startRow}:${c}${lastRow}, ">0")`, r: colActive[j] }, 'asMetAct'],
    );
  }
  const weekAvg = weekTx > 0 ? round3(sumTotCol / weekTx) : 0;
  cells.push(
    [`${totCol}${rTx}`, { f: `SUM(C${rTx}:${lastDayCol}${rTx})`, r: weekTx }, 'asMetInt'],
    [`${totCol}${rAvg}`, { f: `IF(${totCol}${rTx}>0, ${totCol}${gt}/${totCol}${rTx}, 0)`, r: weekAvg }, 'asMetAvg'],
    [`${totCol}${rAct}`, { f: `COUNTIF(${totCol}${startRow}:${totCol}${lastRow}, ">0")`, r: weekActiveCount }, 'asMetAct'],
  );

  const widths = { A: 6, B: 28 };
  for (let j = 0; j < k; j++) widths[colL(3 + j)] = 12.5;
  widths[totCol] = 16;
  widths[prevCol] = 16;
  widths[ytdCol] = 16;

  return {
    totCol, prevCol, ytdCol, rowTotals, rowYtd,
    sheet: {
      name: `Minggu ${wi + 1}`,
      widths,
      rowHeights: { 1: 26, 2: 18, 3: 24, 4: 22 },
      merges: [
        `A1:${ytdCol}1`, `A2:${ytdCol}2`,
        'A3:A4', 'B3:B4', `C3:${lastDayCol}3`,
        `${totCol}3:${totCol}4`, `${prevCol}3:${prevCol}4`, `${ytdCol}3:${ytdCol}4`,
      ],
      freeze: { x: 2, y: 4 },
      cells,
    },
  };
}

/**
 * Bangun seluruh workbook Actual Sales Bulanan (Minggu 1..5 + REKAP SEMUA).
 * @param {Array} movements     - Pergerakan 'out' bulan berjalan
 * @param {number} year         - Tahun (mis. 2026)
 * @param {number} month        - Bulan 1..12 (mis. 12)
 * @param {Array} prevMovements - Pergerakan 'out' bulan sebelumnya (untuk kolom YTD Bulan Sebelumnya)
 */
export function buildSalesSheets(movements, year, month, prevMovements = []) {
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthName   = MONTHS_ID[month - 1];
  const monthUpper  = monthName.toUpperCase();
  const monthShort  = MONTHS_SHORT_ID[month - 1];
  const prevMonth   = month === 1 ? 12 : month - 1;
  const prevYear    = month === 1 ? year - 1 : year;
  const prevMonthUpper = MONTHS_ID[prevMonth - 1].toUpperCase();

  const known = new Map(SALES_ROWS.map(n => [norm(n), n]));
  const grid = new Map();
  const txCounts = Array(daysInMonth).fill(0);
  const meta = { transactions: 0, totalKg: 0, skippedTransfer: 0, skippedBottle: 0 };
  const badSizes = new Set();
  const legacyBulk = new Set();

  for (const m of movements) {
    const noteText = String(m.note ?? '');
    if (noteText.startsWith('Transfer') || noteText.startsWith('Tarik otomatis')) {
      meta.skippedTransfer++;
      continue;
    }
    const sku = m.skus;
    if (!sku) continue;
    if (sku.products?.kind && sku.products.kind !== 'chemical') { meta.skippedBottle++; continue; }
    const kg = skuToKg(sku);
    if (kg === null) { badSizes.add(sku.sku_code); continue; }
    if (parseBulk(sku)?.kg === null) legacyBulk.add(sku.sku_code);

    const d = new Date(m.created_at);
    if (d.getFullYear() !== year || d.getMonth() + 1 !== month) continue;

    const pname = sku.products?.name ?? sku.sku_code;
    const rowName = mapSalesRowName(pname, known);
    if (!grid.has(rowName)) grid.set(rowName, Array(daysInMonth).fill(0));
    const amt = Number(m.qty) * kg;
    const dayIdx = d.getDate() - 1;
    grid.get(rowName)[dayIdx] += amt;
    txCounts[dayIdx]++;
    meta.transactions++;
    meta.totalKg += amt;
  }

  // Hitung total bulan sebelumnya untuk kolom YTD [PREV_MONTH]
  const prevTotals = new Map();
  for (const m of prevMovements) {
    const noteText = String(m.note ?? '');
    if (noteText.startsWith('Transfer') || noteText.startsWith('Tarik otomatis')) continue;
    const sku = m.skus;
    if (!sku) continue;
    if (sku.products?.kind && sku.products.kind !== 'chemical') continue;
    const kg = skuToKg(sku);
    if (kg === null) continue;
    const pname = sku.products?.name ?? sku.sku_code;
    const rowName = mapSalesRowName(pname, known);
    prevTotals.set(rowName, round3((prevTotals.get(rowName) ?? 0) + Number(m.qty) * kg));
  }

  const extras = [...new Set([...grid.keys(), ...prevTotals.keys()])]
    .filter(n => !SALES_ROWS.includes(n))
    .sort(byName);
  const rowNames = [...SALES_ROWS, ...extras];

  const weeks = [];
  for (let s = 1; s <= daysInMonth; s += 7) {
    weeks.push({ start: s, end: Math.min(s + 6, daysInMonth) });
  }

  const built = [];
  for (let i = 0; i < weeks.length; i++) {
    const prevRef = i > 0 ? { col: built[i - 1].ytdCol, values: built[i - 1].rowYtd } : null;
    built.push(buildSalesWeekSheet({
      wi: i, week: weeks[i], rowNames, grid, txCounts, prevTotals,
      year, month, monthUpper, monthShort, prevMonthUpper, prevYear,
      prevWeekYtdCol: prevRef,
    }));
  }

  // Sheet REKAP SEMUA
  const wCount = built.length;
  const lastWCol = colL(2 + wCount);
  const totMCol  = colL(3 + wCount);
  const pctCol   = colL(4 + wCount);
  const prevRCol = colL(5 + wCount);
  const ytdRCol  = colL(6 + wCount);
  const startRow = 5;
  const lastRow  = startRow + rowNames.length - 1;
  const gt       = lastRow + 1;

  const rekapCells = [
    ['A1', `REKAPITULASI ACTUAL SALES AMS KIMIA - ${monthUpper} ${year} (FULL MONTH & YTD)`, 'asTitle'],
    ['A2', `Konsolidasi Otomatis Minggu 1 s.d. Minggu ${wCount} | Seluruh Total, Kontribusi %, dan YTD Menggunakan Rumus Aktual`, 'asSub'],
    ['A4', 'No', 'asHead'],
    ['B4', 'Product Name', 'asHead'],
  ];
  weeks.forEach((w, i) => {
    rekapCells.push([`${colL(3 + i)}4`, `Minggu ${i + 1}\n(${w.start}-${w.end} ${monthShort})`, 'asHead']);
  });
  rekapCells.push(
    [`${totMCol}4`, `TOTAL ${monthUpper}\n${year} (Kg)`, 'asHead'],
    [`${pctCol}4`, `Kontribusi\n${monthName} (%)`, 'asHead'],
    [`${prevRCol}4`, `YTD ${prevMonthUpper}\n${prevYear} (Kg)`, 'asHead'],
    [`${ytdRCol}4`, `YTD ${monthUpper}\n${year} (Kg)`, 'asHead'],
  );

  const weekColTotals = Array(wCount).fill(0);
  const grandMonth = round3(rowNames.reduce((acc, _, i) => acc + built.reduce((s, b) => s + b.rowTotals[i], 0), 0));
  let grandPrev = 0, grandYtd = 0;

  rowNames.forEach((name, i) => {
    const r = startRow + i;
    rekapCells.push([`A${r}`, i + 1, 'asNo'], [`B${r}`, name, 'asName']);
    let rowSum = 0;
    built.forEach((b, wi) => {
      const v = b.rowTotals[i];
      rowSum = round3(rowSum + v);
      weekColTotals[wi] = round3(weekColTotals[wi] + v);
      rekapCells.push([`${colL(3 + wi)}${r}`, { f: `'Minggu ${wi + 1}'!${b.totCol}${r}`, r: v }, 'asNum']);
    });
    const share = grandMonth > 0 ? rowSum / grandMonth : 0;
    const prevVal = round3(prevTotals.get(name) ?? 0);
    const ytdVal = built[wCount - 1].rowYtd[i];
    grandPrev = round3(grandPrev + prevVal);
    grandYtd = round3(grandYtd + ytdVal);

    rekapCells.push(
      [`${totMCol}${r}`, { f: `SUM(C${r}:${lastWCol}${r})`, r: rowSum }, 'asTotCol'],
      [`${pctCol}${r}`, { f: `IF($${totMCol}$${gt}>0, ${totMCol}${r}/$${totMCol}$${gt}, 0)`, r: share }, 'asPct'],
      [`${prevRCol}${r}`, { f: `'Minggu 1'!${built[0].prevCol}${r}`, r: prevVal }, 'asPrevCol'],
      [`${ytdRCol}${r}`, { f: `'Minggu ${wCount}'!${built[wCount - 1].ytdCol}${r}`, r: ytdVal }, 'asTotCol'],
    );
  });

  rekapCells.push([`A${gt}`, '', 'asGrandLbl'], [`B${gt}`, 'GRAND TOTAL', 'asGrandLbl']);
  built.forEach((_, wi) => {
    const c = colL(3 + wi);
    rekapCells.push([`${c}${gt}`, { f: `SUM(${c}${startRow}:${c}${lastRow})`, r: weekColTotals[wi] }, 'asGrandNum']);
  });
  rekapCells.push(
    [`${totMCol}${gt}`, { f: `SUM(${totMCol}${startRow}:${totMCol}${lastRow})`, r: grandMonth }, 'asGrandNum'],
    [`${pctCol}${gt}`, { f: `SUM(${pctCol}${startRow}:${pctCol}${lastRow})`, r: grandMonth > 0 ? 1 : 0 }, 'asGrandPct'],
    [`${prevRCol}${gt}`, { f: `SUM(${prevRCol}${startRow}:${prevRCol}${lastRow})`, r: grandPrev }, 'asGrandNum'],
    [`${ytdRCol}${gt}`, { f: `SUM(${ytdRCol}${startRow}:${ytdRCol}${lastRow})`, r: grandYtd }, 'asGrandNum'],
  );

  const rekapWidths = { A: 6, B: 28 };
  for (let i = 0; i < wCount; i++) rekapWidths[colL(3 + i)] = 14;
  rekapWidths[totMCol] = 17;
  rekapWidths[pctCol]  = 15;
  rekapWidths[prevRCol] = 17;
  rekapWidths[ytdRCol]  = 17;

  const rekapSheet = {
    name: 'REKAP SEMUA',
    widths: rekapWidths,
    rowHeights: { 1: 26, 2: 18, 4: 28 },
    merges: [`A1:${ytdRCol}1`, `A2:${ytdRCol}2`],
    freeze: { x: 2, y: 4 },
    cells: rekapCells,
  };

  const warnings = [];
  if (badSizes.size) {
    warnings.push(`Dilewati karena ukuran SKU tidak terbaca: ${[...badSizes].join(', ')} (kode SKU harus berakhiran ukuran, mis. -1KG, -500G, -20G, -BULK).`);
  }
  if (legacyBulk.size) {
    warnings.push(`SKU bulk tanpa berat wadah dihitung 1 KG per unit: ${[...legacyBulk].join(', ')} — atur beratnya di Kelola -> Berat Bulk.`);
  }

  return {
    sheets: [...built.map(b => b.sheet), rekapSheet],
    warnings,
    meta: { ...meta, totalKg: round3(meta.totalKg), rows: rowNames.length, extras, weeks: wCount },
  };
}

/* ═════════════ Adapter ExcelJS + unduh/bagikan ═════════════ */

function applyStyle(cell, s) {
  const fontColor = s?.font?.color ? { argb: s.font.color } : undefined;
  cell.font = {
    name: 'Calibri',
    size: s?.font?.size ?? 10,
    bold: !!s?.font?.bold,
    ...(fontColor ? { color: fontColor } : {}),
  };
  if (!s) return;
  if (s.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: s.fill } };
  if (s.border) {
    const b = { style: 'thin', color: { argb: 'FFCBD5E1' } };
    cell.border = { top: b, left: b, bottom: b, right: b };
  }
  if (s.align) {
    cell.alignment = { horizontal: s.align.h, vertical: s.align.v ?? 'center', wrapText: !!s.align.wrap };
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
    for (const [col, w] of Object.entries(sp.widths ?? {})) ws.getColumn(col).width = w;
    for (const [r, h] of Object.entries(sp.rowHeights ?? {})) ws.getRow(Number(r)).height = h;
    for (const [addr, value, styleKey] of sp.cells) {
      const cell = ws.getCell(addr);
      if (value && typeof value === 'object' && 'f' in value) {
        cell.value = { formula: value.f, result: value.r };
      } else if (value && typeof value === 'object' && 'date' in value) {
        const [y, m, d] = value.date.split('-').map(Number);
        cell.value = new Date(Date.UTC(y, m - 1, d));
      } else if (value !== null && value !== undefined) {
        cell.value = value;
      }
      applyStyle(cell, STYLES[styleKey]);
    }
    (sp.merges ?? []).forEach(m => ws.mergeCells(m));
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

export async function shareBlob(blob, filename) {
  const file = new File([blob], filename, { type: XLSX_MIME });
  if (!navigator.canShare || !navigator.canShare({ files: [file] })) return false;
  await navigator.share({ files: [file], title: filename });
  return true;
}

export async function downloadStockNow(products, dayMovements = []) {
  const d = localDateStr();
  const { sheets } = buildStockSheets(stockRowsFromProducts(products), d, dayMovements);
  downloadBlob(await makeWorkbookBlob(sheets), stockFileName(d));
}

/* ═════════════ Panduan WA untuk karyawan (bersih tanpa emoji berlebihan) ═════════════ */

const KIND_TITLES = [
  ['chemical', 'PRODUK KIMIA'],
  ['bottle', 'KEMASAN (BOTOL / TOPLES)'],
  ['supply', 'PERLENGKAPAN PACKING'],
];

export function buildSkuListText(products) {
  const out = [];
  for (const [kind, title] of KIND_TITLES) {
    const list = products.filter(p => (p.kind ?? 'chemical') === kind).sort((a, b) => byName(a.name, b.name));
    if (!list.length) continue;
    out.push('', `*${title}*`);
    list.forEach((p, i) => {
      const skus = [...p.skus].sort((a, b) =>
        (parseBulk(a) ? 1 : 0) - (parseBulk(b) ? 1 : 0) ||
        (skuToKg(a) ?? 1e9) - (skuToKg(b) ?? 1e9) ||
        byName(a.sku_code, b.sku_code));
      out.push(`${i + 1}. ${p.name} [${p.grade}]`);
      out.push(skus.length
        ? `   ${skus.map(s => {
            const w = bulkWeight(s);
            return w ? `${s.sku_code} (${w}kg/wadah)` : s.sku_code;
          }).join(', ')}`
        : '   (belum ada SKU)');
    });
  }
  return out.join('\n').trim();
}

export function buildWaGuide(products) {
  return [
    '*PANDUAN CAPTION RESI — AMS KIMIA*',
    '',
    'Setiap kirim label/resi pesanan, sertakan caption dengan format:',
    '',
    '```Product: [nama produk]',
    'SKU: [kode SKU]',
    'Qty: [jumlah, angka bulat]```',
    '',
    '*1. PRODUK SAMA, BEDA VARIAN / RESI*',
    'Cukup tulis baris `Product:` SATU KALI saja:',
    '```Product: Nitric Acid',
    'SKU: IND-NA-1KG',
    'Qty: 3',
    '',
    'SKU: IND-NA-5KG',
    'Qty: 1```',
    '',
    '*2. KHUSUS KAPORIT KECIL (TABLET 20G)*',
    'Gunakan SKU per tablet (`IND-KAPK-20G`). Untuk varian 200g (isi 10 tablet):',
    '```Product: Kaporit Kecil',
    'SKU: IND-KAPK-20G',
    'Qty: 10```',
    '',
    '*3. ATURAN BULK vs ECERAN / CUSTOM UKURAN*',
    '- Penjualan 1 wadah penuh sesuai kemasan importir/distributor -> gunakan SKU `-BULK` dengan Qty = jumlah wadah (contoh: `FOOD-MSG-BULK`, Qty: 1 untuk 1 sak 25 kg).',
    '- Penjualan eceran / ukuran custom -> gunakan SKU sesuai ukuran pada resi (contoh: `COS-CASTOR-20KG`, Qty: 1).',
    '- Catatan: Castor Oil masuk kategori Cosmetic Grade (`COS-CASTOR-...`).',
    '',
    '*ATURAN UMUM*',
    '- Qty wajib angka bulat (1, 2, 10) — tidak menerima desimal (0.5 / 1.5).',
    '- Kode SKU huruf kapital sesuai daftar di bawah.',
    '',
    '*DAFTAR SKU AKTIF*',
    buildSkuListText(products),
  ].join('\n');
}
