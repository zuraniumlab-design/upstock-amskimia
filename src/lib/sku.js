/**
 * Aturan kode SKU, bulk, validasi auto-create SKU, dan rencana pecah bulk -> retail.
 * Semua fungsi murni (pure functions).
 *
 * ATURAN STOK V9:
 *  - Stok Retail (eceran) dan Stok Bulk TERPISAH. Penjualan retail TIDAK memotong stok bulk.
 *  - Kode bulk disederhanakan menjadi "...-BULK" (berat 1 wadah importir/distributor disimpan di `bulk_kg`).
 *  - Bulk boleh dijual langsung lewat Input Resi menggunakan SKU "...-BULK" (Qty = jumlah wadah utuh).
 *  - Kode bulk lama "...-BULK35KG" tetap dikenali demi kompatibilitas riwayat & transisi.
 */

export const round3 = x => Math.round((x + Number.EPSILON) * 1000) / 1000;

export const VALID_GRADES = ['IND', 'FOOD', 'COS', 'FEED', 'AGRI', 'BTL', 'PKG'];

export function sizeSuffix(skuCode) {
  const s = String(skuCode ?? '').trim().toUpperCase();
  const idx = s.lastIndexOf('-');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

export function skuPrefix(skuCode) {
  const s = String(skuCode ?? '').trim().toUpperCase();
  const idx = s.lastIndexOf('-');
  return idx > 0 ? s.slice(0, idx) : '';
}

const BULK_RE = /^BULK(?:(\d+)(?:P(\d+))?KG)?$/;
const RETAIL_SIZE_RE = /^(\d+)(?:P(\d+))?(G|KG|ML|L)$/;

/**
 * Cek apakah SKU adalah SKU bulk.
 * Menerima string kode SKU (opsional `bulkKg`) atau objek `{ sku_code, is_bulk, bulk_kg }`.
 * Return: { kg: number | null } jika bulk, atau null jika bukan bulk.
 */
export function parseBulk(skuOrCode, bulkKg = null) {
  let code = skuOrCode;
  let explicitKg = bulkKg;
  let flaggedBulk = false;

  if (skuOrCode && typeof skuOrCode === 'object') {
    code = skuOrCode.sku_code ?? '';
    explicitKg = skuOrCode.bulk_kg ?? bulkKg;
    flaggedBulk = !!skuOrCode.is_bulk;
  }

  const m = sizeSuffix(code).match(BULK_RE);
  if (!m && !flaggedBulk) return null;

  const numExplicit = Number(explicitKg);
  if (Number.isFinite(numExplicit) && numExplicit > 0) {
    return { kg: round3(numExplicit) };
  }
  if (m && m[1]) {
    return { kg: parseFloat(m[2] ? `${m[1]}.${m[2]}` : m[1]) };
  }
  return { kg: null };
}

/** Berat 1 wadah bulk dalam kg (atau null jika belum diisi / bukan bulk). */
export function bulkWeight(skuOrCode, bulkKg = null) {
  return parseBulk(skuOrCode, bulkKg)?.kg ?? null;
}

/**
 * Berat 1 unit SKU dalam KG.
 * - Untuk bulk: mengembalikan `bulk_kg` (atau angka dari kode lama; fallback 1 jika belum diisi).
 * - Untuk retail: G/ML dibagi 1000, KG/L langsung.
 * - Tidak dikenali: null.
 */
export function skuToKg(skuOrCode, bulkKg = null) {
  const b = parseBulk(skuOrCode, bulkKg);
  if (b) return b.kg ?? 1;
  const code = (skuOrCode && typeof skuOrCode === 'object') ? skuOrCode.sku_code : skuOrCode;
  const m = sizeSuffix(code).match(RETAIL_SIZE_RE);
  if (!m) return null;
  const n = parseFloat(m[2] ? `${m[1]}.${m[2]}` : m[1]);
  if (!(n > 0)) return null;
  return m[3] === 'KG' || m[3] === 'L' ? n : n / 1000;
}

/**
 * Jika kode adalah bulk lama (mis. IND-NA-BULK35KG), kembalikan bentuk ringkasnya (IND-NA-BULK).
 */
export function simplifyBulkCode(skuCode) {
  const code = String(skuCode ?? '').trim().toUpperCase();
  return code.replace(/-BULK\d+(?:P\d+)?KG$/, '-BULK');
}

/** Buat label ramah baca dari suffix ukuran (mis. "20G" -> "20g", "20KG" -> "20 Kg"). */
export function labelFromSize(sizeCode, rawFallback = '') {
  const code = String(sizeCode ?? '').trim().toUpperCase();
  const mb = code.match(BULK_RE);
  if (mb) return mb[1] ? `Bulk ${mb[2] ? `${mb[1]}.${mb[2]}` : mb[1]} Kg` : 'Bulk';
  const m = code.match(RETAIL_SIZE_RE);
  if (m) {
    const num = m[2] ? `${m[1]}.${m[2]}` : m[1];
    const u = m[3];
    if (u === 'G')  return `${num}g`;
    if (u === 'KG') return `${num} Kg`;
    if (u === 'ML') return `${num}ml`;
    if (u === 'L')  return `${num} L`;
  }
  return (rawFallback || code).trim();
}

/**
 * Format angka KG gaya Indonesia (mis. 25 -> "25", 0.5 -> "0,5", 0.25 -> "0,25", 0.02 -> "0,02").
 */
export function formatKgCompact(kg) {
  const v = round3(Number(kg) || 0);
  return String(v).replace('.', ',');
}

/** Format angka KG 2 desimal gaya Indonesia (mis. 25 -> "25,00", 1.5 -> "1,50"). */
export function formatKgFixed(kg) {
  const v = Number(kg) || 0;
  return v.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Validasi ketat apakah sebuah SKU retail asing boleh dibuat otomatis dari Input Resi.
 * Kriteria:
 *  1. Format 3 segmen valid: GRADE-KODEPRODUK-UKURAN (bukan SKU bulk — bulk dibuat di Kelola agar berat wadah diisi jelas).
 *  2. 2 kode pertama (GRADE dan KODEPRODUK) cocok dengan produk aktif di database.
 *     - Jika kode produk cocok tapi grade salah (mis. IND-CASTOR-20KG padahal Castor Oil = COS),
 *       TOLAK dan berikan saran kode yang benar.
 *  3. Ukuran retail valid (G/KG/ML/L), tanpa angka nol di depan, rentang wajar (5g .. 500kg).
 */
export function validateAutoSku(rawSkuCode, products = []) {
  const code = String(rawSkuCode ?? '').trim().toUpperCase();
  if (!code) return { ok: false, reason: 'Kode SKU kosong.' };

  if (parseBulk(code)) {
    return {
      ok: false,
      reason: `SKU bulk "${code}" belum terdaftar di database. Tambahkan dulu di Kelola -> SKU Baru agar berat wadahnya tercatat.`,
    };
  }

  const parts = code.split('-').filter(Boolean);
  if (parts.length !== 3 || code !== parts.join('-')) {
    return {
      ok: false,
      reason: `Format SKU "${code}" tidak valid (harus 3 bagian: GRADE-PRODUK-UKURAN, mis. COS-CASTOR-20KG).`,
    };
  }

  const [gradePart, prodPart, sizePart] = parts;
  if (!VALID_GRADES.includes(gradePart)) {
    return {
      ok: false,
      reason: `Kode grade "${gradePart}" tidak dikenal (valid: ${VALID_GRADES.join(', ')}).`,
    };
  }

  const sm = sizePart.match(RETAIL_SIZE_RE);
  if (!sm) {
    return {
      ok: false,
      reason: `Ukuran "${sizePart}" tidak valid (harus berakhiran G, KG, ML, atau L — mis. 20G, 500G, 20KG).`,
    };
  }
  if (/^0\d/.test(sm[1]) || sm[1] === '0') {
    return { ok: false, reason: `Angka ukuran "${sizePart}" tidak valid (tidak boleh diawali 0).` };
  }
  const kg = skuToKg(code);
  if (kg === null || kg < 0.005 || kg > 500) {
    return { ok: false, reason: `Ukuran "${sizePart}" di luar batas wajar (5g - 500kg).` };
  }

  const targetPrefix = `${gradePart}-${prodPart}`;
  let matchedProduct = null;
  let wrongGradeProduct = null;

  for (const p of products) {
    const pGrade = String(p.grade ?? '').toUpperCase();
    const pShort = String(p.shortcode ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

    const validPrefixes = new Set();
    const validShorts = new Set();
    if (pGrade && pShort) {
      validPrefixes.add(`${pGrade}-${pShort}`);
      validShorts.add(pShort);
    }
    for (const s of (p.skus ?? [])) {
      const pref = skuPrefix(s.sku_code);
      if (pref) {
        validPrefixes.add(pref);
        const segs = pref.split('-');
        if (segs.length === 2) validShorts.add(segs[1]);
      }
    }

    if (validPrefixes.has(targetPrefix)) {
      matchedProduct = p;
      break;
    }
    if (!wrongGradeProduct && validShorts.has(prodPart) && pGrade && pGrade !== gradePart) {
      wrongGradeProduct = p;
    }
  }

  if (!matchedProduct) {
    if (wrongGradeProduct) {
      const suggestion = `${String(wrongGradeProduct.grade).toUpperCase()}-${prodPart}-${sizePart}`;
      return {
        ok: false,
        suggestion,
        reason: `Grade tidak sesuai: "${wrongGradeProduct.name}" masuk grade ${wrongGradeProduct.grade} (bukan ${gradePart}). Gunakan ${suggestion}.`,
      };
    }
    return {
      ok: false,
      reason: `Kode produk "${targetPrefix}" tidak cocok dengan produk aktif mana pun di database.`,
    };
  }

  return {
    ok: true,
    product: matchedProduct,
    skuCode: code,
    label: labelFromSize(sizePart),
    kg,
  };
}

/**
 * Rencana "pecah bulk -> retail" (manual di tab Restock & Pecah Bulk).
 * Model: WADAH UTUH (qty, bulat) + SISA TERBUKA (open_kg).
 */
export function planBulkSplit({ bulk, items, lossKg = 0 }) {
  const w = bulkWeight(bulk);
  if (!w) throw new Error('SKU bulk ini belum punya berat wadah. Isi dulu di Kelola -> Berat Bulk.');
  const sealed = Number(bulk.qty) || 0;
  const open = Number(bulk.open_kg ?? 0) || 0;
  const loss = round3(Number(lossKg) || 0);
  if (loss < 0) throw new Error('Susut tidak boleh negatif.');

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
  const consumed = round3(usedKg + loss);

  const totalBefore = round3(sealed * w + open);
  if (consumed > totalBefore + 1e-9) {
    throw new Error(`Stok bulk tidak cukup: tersedia ${totalBefore} kg (${sealed} wadah utuh + sisa terbuka ${open} kg), diminta ${consumed} kg.`);
  }
  const fromOpen = Math.min(open, consumed);
  const need = round3(consumed - fromOpen);
  const opened = need > 1e-9 ? Math.ceil(need / w - 1e-9) : 0;
  if (opened > sealed + 1e-9) throw new Error('Wadah utuh tidak cukup untuk jumlah ini.');

  return {
    usedKg, lossKg: loss, consumedKg: consumed,
    openedContainers: opened,
    newSealed: round3(sealed - opened),
    newOpenKg: round3(open + opened * w - consumed),
    openBeforeKg: round3(open), sealedBefore: sealed,
    totalBefore, totalAfter: round3(totalBefore - consumed),
    lines,
  };
}
