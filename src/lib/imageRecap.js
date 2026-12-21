/**
 * Generator Gambar Rekap Stok Harian (PNG HD 1920px) menggunakan HTML5 Canvas.
 * Desain persis mengikuti referensi slide "AMS Kimia · Rekap Stok Harian":
 *   - Tema dark-navy (#0c0f1f)
 *   - Header judul periwinkle-indigo (#818cf8) + subjudul tanggal Indonesia
 *   - Tabel 1: Total Penjualan Aktual (Nama Produk | Rincian Konversi Penjualan | Total Aktual (KG)) + Baris TOTAL (jumlah resi + total KG)
 *   - Tabel 2: Restock (Nama Produk | Rincian Restock | Total Stok (KG))
 */

import { round3, parseBulk, skuToKg, formatKgCompact, formatKgFixed } from './sku.js';
import { formatDateLongID, MONTHS_SHORT_ID } from './report.js';

const SHORT_PRODUCT_NAME = {
  'pembersih freon (hf)': 'HF',
  'hydrogen fluoride (hf)': 'HF',
  'nitric acid / hno3': 'Nitric Acid',
  'soda api (flakes)': 'Soda Api',
  'kaporit besar (tablet)': 'Kaporit Tablet Besar',
  'kaporit kecil (tablet)': 'Kaporit Tablet Kecil',
  'gandapura liquid': 'Gandapura',
  'cuka dapur': 'Cuka',
  'parafin wax / lilin': 'Parafin Wax',
  'solvent / aseton pembersih kuku': 'Solvent',
};

function shortProdName(name) {
  const key = String(name ?? '').trim().toLowerCase();
  return SHORT_PRODUCT_NAME[key] ?? String(name ?? '').trim();
}

function formatBreakdown(variantsMap) {
  const arr = [...variantsMap.values()].sort((a, b) => b.unitKg - a.unitKg);
  if (!arr.length) return '-';
  if (arr.length === 1) {
    const v = arr[0];
    return `${v.qty} x ${formatKgCompact(v.unitKg)} KG`;
  }
  return arr.map(v => `(${v.qty} x ${formatKgCompact(v.unitKg)} KG)`).join(' + ');
}

/**
 * Agregasi pergerakan stok 1 hari (hasil fetchMovementsRange) menjadi struktur siap render PNG.
 */
export function buildDailyRecapData(movements = [], dateStr) {
  const salesMap = new Map();
  const restockMap = new Map();
  let totalResi = 0;

  for (const m of movements) {
    const sku = m.skus;
    if (!sku) continue;
    if (sku.products?.kind && sku.products.kind !== 'chemical') continue;

    const note = String(m.note ?? '');
    const isTransfer = note.startsWith('Transfer') || note.startsWith('Tarik otomatis');
    const isBulk = !!parseBulk(sku);
    const unitKg = skuToKg(sku);
    if (unitKg === null || unitKg <= 0) continue;

    const qty = Number(m.qty) || 0;
    if (qty <= 0) continue;
    const totalKg = round3(qty * unitKg);
    const baseName = shortProdName(sku.products?.name ?? sku.sku_code);

    if (m.type === 'out' && !isTransfer) {
      totalResi++;
      const labelName = isBulk ? `${baseName} (bulk)` : baseName;
      if (!salesMap.has(labelName)) {
        salesMap.set(labelName, { name: labelName, variants: new Map(), totalKg: 0 });
      }
      const entry = salesMap.get(labelName);
      const vk = String(unitKg);
      const prev = entry.variants.get(vk) ?? { qty: 0, unitKg };
      prev.qty = round3(prev.qty + qty);
      entry.variants.set(vk, prev);
      entry.totalKg = round3(entry.totalKg + totalKg);
    } else if (m.type === 'in') {
      const labelName = isBulk ? `${baseName} (bulk)` : baseName;
      if (!restockMap.has(labelName)) {
        restockMap.set(labelName, { name: labelName, variants: new Map(), totalKg: 0 });
      }
      const entry = restockMap.get(labelName);
      const vk = String(unitKg);
      const prev = entry.variants.get(vk) ?? { qty: 0, unitKg };
      prev.qty = round3(prev.qty + qty);
      entry.variants.set(vk, prev);
      entry.totalKg = round3(entry.totalKg + totalKg);
    }
  }

  const sales = [...salesMap.values()]
    .sort((a, b) => b.totalKg - a.totalKg || a.name.localeCompare(b.name))
    .map(s => ({
      name: s.name,
      breakdown: formatBreakdown(s.variants),
      totalKg: s.totalKg,
    }));

  const restocks = [...restockMap.values()]
    .sort((a, b) => b.totalKg - a.totalKg || a.name.localeCompare(b.name))
    .map(r => ({
      name: r.name,
      breakdown: formatBreakdown(r.variants),
      totalKg: r.totalKg,
    }));

  const totalSalesKg = round3(sales.reduce((s, r) => s + r.totalKg, 0));
  const totalRestockKg = round3(restocks.reduce((s, r) => s + r.totalKg, 0));

  return {
    dateStr,
    dateLabel: formatDateLongID(dateStr),
    sales,
    totalResi,
    totalSalesKg,
    restocks,
    totalRestockKg,
  };
}

/**
 * Buat data gambar rekap langsung dari hasil parse di Input Resi (tanpa harus tunggu simpan/query ulang).
 */
export function buildRecapFromParsedItems(evaluatedItems = [], dateStr) {
  const synthetic = evaluatedItems
    .filter(it => it.status !== 'error' && it.qty > 0)
    .map(it => ({
      type: 'out',
      qty: it.qty,
      note: it.note ?? '',
      skus: {
        sku_code: it.skuCode,
        is_bulk: !!it.isBulk,
        bulk_kg: it.bulkKg ?? null,
        products: {
          name: it.product || it.skuCode,
          kind: it.kind ?? 'chemical',
        },
      },
    }));
  return buildDailyRecapData(synthetic, dateStr);
}

export function recapImageFileName(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `Rekap_Stok_Harian_AMS_Kimia_${d}_${MONTHS_SHORT_ID[m - 1]}_${y}.png`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Render data rekap harian ke elemen HTMLCanvasElement (resolusi 1920px lebar, tinggi otomatis).
 */
export function renderDailyRecapCanvas(canvas, recap, opts = {}) {
  const { showEmptyRestock = false, subtitlePrefix = 'Divisi Online' } = opts;

  const W = 1920;
  const PAD_X = 72;
  const PAD_TOP = 64;
  const PAD_BOT = 68;
  const TABLE_W = W - PAD_X * 2;
  const HEADER_H = 52;
  const ROW_H = 50;
  const RADIUS = 12;

  const salesRows = recap.sales ?? [];
  const restockRows = recap.restocks ?? [];
  const renderRestock = restockRows.length > 0 || showEmptyRestock;

  // Hitung tinggi total kanvas secara dinamis (minimal 1080px agar proporsional 16:9)
  let calcH = PAD_TOP + 62 + 36 + 38; // title + subtitle + gap
  // Section 1: Total Penjualan Aktual
  calcH += 42; // heading
  const sRowCount = Math.max(1, salesRows.length) + 1; // + TOTAL row
  calcH += HEADER_H + sRowCount * ROW_H;

  if (renderRestock) {
    calcH += 44 + 42; // gap + heading
    const rRowCount = Math.max(1, restockRows.length);
    calcH += HEADER_H + rRowCount * ROW_H;
  }
  calcH += PAD_BOT;
  const H = Math.max(1080, calcH);

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Background deep dark navy
  ctx.fillStyle = '#0c0f1d';
  ctx.fillRect(0, 0, W, H);

  // Subtle top radial glow
  const grad = ctx.createRadialGradient(340, 120, 40, 340, 120, 900);
  grad.addColorStop(0, 'rgba(99, 102, 241, 0.08)');
  grad.addColorStop(1, 'rgba(12, 15, 29, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  const fontSans = 'Inter, "Segoe UI", system-ui, -apple-system, sans-serif';

  // Title & Subtitle
  let y = PAD_TOP;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.font = `700 54px ${fontSans}`;
  ctx.fillStyle = '#818cf8';
  ctx.fillText('AMS Kimia \u00b7 Rekap Stok Harian', PAD_X, y);

  y += 70;
  ctx.font = `400 24px ${fontSans}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`${subtitlePrefix} \u00b7 ${recap.dateLabel}`, PAD_X, y);

  y += 58;

  // Helper gambar 1 tabel bergaya kartu rounded
  const drawTableSection = ({ heading, cols, rows, footerRow, emptyText }) => {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `700 30px ${fontSans}`;
    ctx.fillStyle = '#f1f5f9';
    ctx.fillText(heading, PAD_X, y);
    y += 46;

    const bodyRows = rows.length ? rows : [{ empty: true, text: emptyText }];
    const totalRows = bodyRows.length + (footerRow ? 1 : 0);
    const boxH = HEADER_H + totalRows * ROW_H;

    // Clip to rounded container
    ctx.save();
    drawRoundedRect(ctx, PAD_X, y, TABLE_W, boxH, RADIUS);
    ctx.fillStyle = '#111528';
    ctx.fill();
    ctx.clip();

    // Header row background
    ctx.fillStyle = '#171c36';
    ctx.fillRect(PAD_X, y, TABLE_W, HEADER_H);

    // Column X positions
    const col1X = PAD_X + 22;
    const col2X = PAD_X + 490;
    const col3X = PAD_X + TABLE_W - 22;

    // Header texts
    ctx.textBaseline = 'middle';
    ctx.font = `600 22px ${fontSans}`;
    ctx.fillStyle = '#818cf8';
    ctx.textAlign = 'left';
    ctx.fillText(cols[0], col1X, y + HEADER_H / 2);
    ctx.fillText(cols[1], col2X, y + HEADER_H / 2);
    ctx.textAlign = 'right';
    ctx.fillText(cols[2], col3X, y + HEADER_H / 2);

    let ry = y + HEADER_H;

    // Body rows
    bodyRows.forEach((row, idx) => {
      ctx.fillStyle = idx % 2 === 0 ? '#0f1325' : '#12162b';
      ctx.fillRect(PAD_X, ry, TABLE_W, ROW_H);

      // Divider line top
      ctx.fillStyle = '#1f2544';
      ctx.fillRect(PAD_X, ry, TABLE_W, 1);

      const midY = ry + ROW_H / 2;
      if (row.empty) {
        ctx.textAlign = 'left';
        ctx.font = `400 21px ${fontSans}`;
        ctx.fillStyle = '#64748b';
        ctx.fillText(row.text, col1X, midY);
      } else {
        ctx.textAlign = 'left';
        ctx.font = `600 22px ${fontSans}`;
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(row.name, col1X, midY);

        ctx.font = `400 22px ${fontSans}`;
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(row.breakdown, col2X, midY);

        ctx.textAlign = 'right';
        ctx.font = `700 22px ${fontSans}`;
        ctx.fillStyle = '#2dd4bf';
        ctx.fillText(`${formatKgFixed(row.totalKg)} KG`, col3X, midY);
      }
      ry += ROW_H;
    });

    // Footer TOTAL row
    if (footerRow) {
      ctx.fillStyle = '#171c36';
      ctx.fillRect(PAD_X, ry, TABLE_W, ROW_H);
      ctx.fillStyle = '#2b335c';
      ctx.fillRect(PAD_X, ry, TABLE_W, 1.5);

      const midY = ry + ROW_H / 2;
      ctx.textAlign = 'left';
      ctx.font = `700 22px ${fontSans}`;
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(footerRow.col1, col1X, midY);
      ctx.fillText(footerRow.col2, col2X, midY);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#2dd4bf';
      ctx.fillText(footerRow.col3, col3X, midY);
    }

    ctx.restore();

    // Outer border
    drawRoundedRect(ctx, PAD_X, y, TABLE_W, boxH, RADIUS);
    ctx.strokeStyle = '#252c4d';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    y += boxH;
  };

  // Tabel 1: Total Penjualan Aktual
  drawTableSection({
    heading: 'Total Penjualan Aktual',
    cols: ['Nama Produk', 'Rincian Konversi Penjualan', 'Total Aktual (KG)'],
    rows: salesRows,
    emptyText: 'Belum ada transaksi penjualan tercatat pada tanggal ini.',
    footerRow: {
      col1: 'TOTAL',
      col2: `${recap.totalResi} resi`,
      col3: `${formatKgFixed(recap.totalSalesKg)} KG`,
    },
  });

  // Tabel 2: Restock
  if (renderRestock) {
    y += 42;
    drawTableSection({
      heading: 'Restock',
      cols: ['Nama Produk', 'Rincian Restock', 'Total Stok (KG)'],
      rows: restockRows,
      emptyText: 'Tidak ada catatan restock pada tanggal ini.',
      footerRow: null,
    });
  }

  return { width: W, height: H };
}

export function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('Gagal membuat file PNG dari canvas.'));
    }, 'image/png', 1.0);
  });
}

export async function copyPngToClipboard(blob) {
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
    throw new Error('Browser tidak mendukung salin gambar langsung. Gunakan tombol Unduh PNG.');
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

export async function sharePngBlob(blob, filename) {
  const file = new File([blob], filename, { type: 'image/png' });
  if (!navigator.canShare || !navigator.canShare({ files: [file] })) return false;
  await navigator.share({ files: [file], title: filename });
  return true;
}
