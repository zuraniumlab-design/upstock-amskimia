/**
 * Parser Input Resi V9 (auto-detect format WhatsApp vs Standard).
 *
 * FITUR PARSER:
 *  1. Multi-SKU di bawah 1 header Product (tanpa perlu ketik Product berulang):
 *       Product: Nitric Acid
 *       SKU: IND-NA-1KG
 *       Qty: 3
 *
 *       SKU: IND-NA-5KG
 *       Qty: 1
 *  2. Boleh langsung tulis SKU + Qty tanpa baris Product (nama produk diisi dari DB).
 *  3. SKU Bulk (...-BULK) DIIZINKAN masuk resi untuk penjualan sesuai ukuran wadah importir/distributor
 *     (mis. FOOD-MSG-BULK Qty: 1 untuk 1 sak 25 kg). Kode lama ...-BULK35KG otomatis dinormalisasi.
 *  4. Kaporit Kecil:
 *       - Standar: IND-KAPK-20G (1 tablet = 20g; varian 200g = Qty: 10).
 *       - Alias: IND-KAPK-200G otomatis dikonversi ke IND-KAPK-20G (Qty x 10).
 *  5. Qty WAJIB angka bulat > 0 (menolak desimal 0.5, 1.5, 1,5).
 */

import { skuPrefix } from './sku.js';

function parseWATimestamp(bracket) {
  const m = bracket.match(/(\d+)\/(\d+)(?:\/(\d{4}))?,\s*(\d+):(\d+)\s*(AM|PM)?/i);
  if (!m) return new Date().toISOString();

  const month = parseInt(m[1], 10) - 1;
  const day   = parseInt(m[2], 10);
  const year  = m[3] ? parseInt(m[3], 10) : new Date().getFullYear();
  let   hour  = parseInt(m[4], 10);
  const min   = parseInt(m[5], 10);
  const ampm  = m[6];

  if (ampm && ampm.toUpperCase() === 'PM' && hour < 12) hour += 12;
  if (ampm && ampm.toUpperCase() === 'AM' && hour === 12) hour = 0;

  return new Date(year, month, day, hour, min).toISOString();
}

export function normalizeSkuCode(raw) {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, '');
}

/**
 * Terapkan alias Kaporit Kecil (IND-KAPK-20G).
 */
export function applySkuAlias(skuCode, qty) {
  const code = normalizeSkuCode(skuCode);

  if (code === 'IND-KAPK-200G') {
    const newQty = qty * 10;
    return {
      skuCode: 'IND-KAPK-20G',
      qty: newQty,
      aliasNote: `Konversi Kaporit Kecil: ${code} x${qty} -> IND-KAPK-20G x${newQty}`,
    };
  }
  if (/^IND-KAPK-(20GR|20GRAM|1TAB|TAB|TABLET)$/.test(code)) {
    return {
      skuCode: 'IND-KAPK-20G',
      qty,
      aliasNote: `Normalisasi alias: ${code} -> IND-KAPK-20G`,
    };
  }
  return { skuCode: code, qty, aliasNote: null };
}

function parseStrictQty(rawStr) {
  const cleaned = String(rawStr ?? '').trim();
  if (/^\d+[.,]\d+/.test(cleaned)) return { ok: false, raw: cleaned };
  const m = cleaned.match(/^(\d+)\s*(?:x|pcs|pc|btl|botol|tab|tablet|pack|pak|buah|bh|unit|jerigen|jrg|pail|sak|zak|drum|roll|rol)?\.?$/i);
  if (!m) return { ok: false, raw: cleaned };
  const n = parseInt(m[1], 10);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, raw: cleaned };
  return { ok: true, qty: n };
}

function finalizeItem({ product, skuCode, qty, rawQtyError }) {
  const normCode = normalizeSkuCode(skuCode);
  if (rawQtyError) {
    return {
      product: product || normCode || '-',
      skuCode: normCode,
      qty: 0,
      error: `Qty tidak valid: "${rawQtyError}" — harus angka bulat > 0`,
    };
  }

  const aliased = applySkuAlias(normCode, qty);
  return {
    product: product || '',
    skuCode: aliased.skuCode,
    qty: aliased.qty,
    aliasNote: aliased.aliasNote,
  };
}

function parseStandardLines(lines) {
  const results = [];
  let lastProduct = '';
  let lastProductPrefix = '';
  let curSku = '';

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (/^(?:nama\s+)?prod(?:uct|uk)\s*[:=]/i.test(line)) {
      if (curSku) {
        results.push({
          product: lastProduct || curSku,
          skuCode: curSku,
          qty: 0,
          error: `SKU "${curSku}" belum memiliki baris Qty.`,
        });
        curSku = '';
      }
      lastProduct = line.replace(/^(?:nama\s+)?prod(?:uct|uk)\s*[:=]/i, '').trim();
      lastProductPrefix = '';
    } else if (/^(?:kode\s+)?sku\s*[:=]/i.test(line)) {
      if (curSku) {
        results.push({
          product: lastProduct || curSku,
          skuCode: curSku,
          qty: 0,
          error: `SKU "${curSku}" belum memiliki baris Qty.`,
        });
      }
      curSku = normalizeSkuCode(line.replace(/^(?:kode\s+)?sku\s*[:=]/i, ''));
    } else if (/^(?:qty|jumlah|jml)\s*[:=]/i.test(line)) {
      const rawVal = line.replace(/^(?:qty|jumlah|jml)\s*[:=]/i, '').trim();
      if (!curSku) continue;

      const curPref = skuPrefix(curSku);
      let prodName = lastProduct;
      if (lastProduct && lastProductPrefix && curPref && curPref !== lastProductPrefix) {
        prodName = '';
      } else if (lastProduct && !lastProductPrefix && curPref) {
        lastProductPrefix = curPref;
      }

      const parsedQty = parseStrictQty(rawVal);
      if (!parsedQty.ok) {
        results.push(finalizeItem({ product: prodName, skuCode: curSku, qty: 0, rawQtyError: parsedQty.raw }));
      } else {
        results.push(finalizeItem({ product: prodName, skuCode: curSku, qty: parsedQty.qty }));
      }
      curSku = '';
    }
  }

  if (curSku) {
    results.push({
      product: lastProduct || curSku,
      skuCode: curSku,
      qty: 0,
      error: `SKU "${curSku}" belum memiliki baris Qty.`,
    });
  }

  return results;
}

export function parseInput(rawText) {
  const hasWAHeader = /\[\d+\/\d+[^\]]*\]/.test(rawText);

  if (hasWAHeader) {
    return parseWABulk(rawText);
  }
  return parseStandardLines(rawText.split('\n')).map(item => ({
    ...item,
    timestamp: new Date().toISOString(),
    sender:    null,
    isWA:      false,
    note:      item.error ?? `Resi: ${item.product || item.skuCode} x${item.qty}` + (item.aliasNote ? ` (${item.aliasNote})` : ''),
  }));
}

function parseWABulk(rawText) {
  const results = [];
  const blocks = rawText.split(/(?=\[\d+\/\d+[^\]]*\]\s*[^:\n]+:)/);

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    const headerMatch = trimmed.match(/^\[([^\]]+)\]\s*([^:\n]+):\s*([\s\S]*)$/);
    if (!headerMatch) {
      const items = parseStandardLines(trimmed.split('\n'));
      items.forEach(it => {
        results.push({
          ...it,
          timestamp: new Date().toISOString(),
          sender: null,
          isWA: false,
          note: it.error ?? `Resi: ${it.product || it.skuCode} x${it.qty}` + (it.aliasNote ? ` (${it.aliasNote})` : ''),
        });
      });
      continue;
    }

    const timestamp = parseWATimestamp(headerMatch[1]);
    const sender    = headerMatch[2].trim();
    const body      = headerMatch[3];
    const items     = parseStandardLines(body.split('\n'));

    if (items.length === 0) continue;

    items.forEach(item => {
      results.push({
        ...item,
        timestamp,
        sender,
        isWA: true,
        note: item.error ?? `WA [${sender}]: ${item.product || item.skuCode} x${item.qty}` + (item.aliasNote ? ` (${item.aliasNote})` : ''),
      });
    });
  }

  return results;
}

export function buildCaption(items) {
  const valid = items.filter(it => !it.error && it.qty > 0);
  if (!valid.length) return '';

  const lines = ['=== RESI PRODUK AMS KIMIA ==='];
  valid.forEach((it, i) => {
    lines.push(`${i + 1}. ${it.product || it.skuCode}`);
    lines.push(`   SKU  : ${it.skuCode}`);
    lines.push(`   Qty  : ${it.qty}`);
    if (it.sender) lines.push(`   Dari : ${it.sender}`);
  });
  lines.push('=============================');
  return lines.join('\n');
}
