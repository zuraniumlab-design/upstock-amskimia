/**
 * Aturan kode SKU & bulk (fungsi murni → gampang diuji).
 *
 * ATURAN BULK:
 *   - Kode bulk memuat BERAT 1 WADAH:  IND-NA-BULK35KG  = 1 pail berisi 35 kg
 *   - Qty bulk = JUMLAH WADAH (1 pail = 1). Kg aktual = qty × berat wadah.
 *   - Satu produk bisa punya >1 jenis wadah → masing-masing 1 SKU
 *     (mis. IND-NA-BULK35KG dan IND-NA-BULK170KG).
 *   - Kode lama "…-BULK" (tanpa berat) masih terbaca, tapi ditandai "berat belum diisi".
 */
export const round3 = x => Math.round((x + Number.EPSILON) * 1000) / 1000;

export function sizeSuffix(skuCode) {
  const s = String(skuCode);
  return s.slice(s.lastIndexOf('-') + 1).toUpperCase();
}

const BULK_RE = /^BULK(?:(\d+)(?:P(\d+))?KG)?$/;

// BULK35KG → { kg: 35 } | BULK (lama) → { kg: null } | bukan bulk → null
export function parseBulk(skuCode) {
  const m = sizeSuffix(skuCode).match(BULK_RE);
  if (!m) return null;
  return { kg: m[1] ? parseFloat(m[2] ? `${m[1]}.${m[2]}` : m[1]) : null };
}

// Berat 1 unit SKU dalam KG. Bulk lama tanpa berat → 1. Tidak dikenali → null.
export function skuToKg(skuCode) {
  const b = parseBulk(skuCode);
  if (b) return b.kg ?? 1;
  const m = sizeSuffix(skuCode).match(/^(\d+)(?:P(\d+))?(G|KG|ML|L)$/);
  if (!m) return null;
  const n = parseFloat(m[2] ? `${m[1]}.${m[2]}` : m[1]);
  return m[3] === 'KG' || m[3] === 'L' ? n : n / 1000;
}

/**
 * Rencana "pecah bulk → retail". Validasi + hitung kg. Melempar Error kalau tidak valid.
 *  bulk  : { sku_code, qty, product_id }
 *  items : [{ skuId, sku_code, product_id, qty }]
 */
export function planBulkSplit({ bulk, containers, items }) {
  const c = round3(Number(containers));
  if (!(c > 0)) throw new Error('Jumlah wadah harus lebih dari 0.');
  const b = parseBulk(bulk.sku_code);
  if (!b || !b.kg) throw new Error('SKU bulk ini belum punya berat wadah. Isi dulu di Kelola → Berat Bulk.');
  if (Number(bulk.qty) + 1e-9 < c) {
    throw new Error(`Stok bulk tidak cukup (tersisa ${round3(Number(bulk.qty))} wadah, diminta ${c}).`);
  }
  const clean = items
    .map(i => ({ ...i, qty: Math.round(Number(i.qty)) }))
    .filter(i => i.qty > 0);
  if (!clean.length) throw new Error('Isi minimal 1 hasil retail.');

  let usedKg = 0;
  const lines = clean.map(i => {
    if (i.product_id !== bulk.product_id) throw new Error('Semua hasil retail harus dari produk yang sama dengan bulk.');
    if (parseBulk(i.sku_code)) throw new Error(`${i.sku_code} adalah SKU bulk, pilih SKU retail.`);
    const kg = skuToKg(i.sku_code);
    if (kg === null) throw new Error(`Ukuran SKU ${i.sku_code} tidak terbaca, tidak bisa dihitung.`);
    usedKg += i.qty * kg;
    return { skuId: i.skuId, sku_code: i.sku_code, qty: i.qty };
  });
  usedKg = round3(usedKg);
  const capacity = round3(c * b.kg);
  if (usedKg > capacity + 1e-9) {
    throw new Error(`Hasil retail ${usedKg} kg melebihi isi ${c} wadah (${capacity} kg).`);
  }
  return { containers: c, usedKg, capacity, loss: round3(capacity - usedKg), lines };
}
