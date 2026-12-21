import { supabase } from './supabase';
import { getActor } from './actor';
import { round3, parseBulk, bulkWeight, simplifyBulkCode, planBulkSplit } from './sku';

/* ───────── Baca data ───────── */

export async function fetchProducts() {
  const { data, error } = await supabase
    .from('products')
    .select('id, name, shortcode, grade, category, kind, skus(id, sku_code, label, qty, open_kg, bulk_kg, is_bulk, needs_review)')
    .eq('is_active', true)
    .eq('skus.is_active', true)
    .order('name');
  if (error) throw error;
  return data;
}

export async function findSku(skuCode) {
  const code = skuCode.trim().toUpperCase();
  const { data, error } = await supabase
    .from('skus')
    .select('id, qty, open_kg, bulk_kg, is_bulk, needs_review, sku_code, product_id, products!inner(id, name, grade, kind, is_active)')
    .eq('sku_code', code)
    .eq('is_active', true)
    .eq('products.is_active', true)
    .maybeSingle();
  if (error) throw error;
  if (data) return data;

  // Fallback halus untuk kode bulk lama (mis. IND-NA-BULK35KG -> IND-NA-BULK)
  const simple = simplifyBulkCode(code);
  if (simple !== code) {
    const { data: d2, error: e2 } = await supabase
      .from('skus')
      .select('id, qty, open_kg, bulk_kg, is_bulk, needs_review, sku_code, product_id, products!inner(id, name, grade, kind, is_active)')
      .eq('sku_code', simple)
      .eq('is_active', true)
      .eq('products.is_active', true)
      .maybeSingle();
    if (e2) throw e2;
    return d2;
  }
  return null;
}

export async function fetchMovements(limit = 200) {
  const { data, error } = await supabase
    .from('stock_movements')
    .select('id, qty, type, note, created_at, qty_before, qty_after, actor, skus(sku_code, bulk_kg, is_bulk, products(name, kind))')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

/**
 * Ambil seluruh pergerakan stok (in, out, adjust) dalam rentang waktu tertentu.
 * Dipakai oleh Gambar Rekap Harian (PNG) & Catatan Mutasi Harian pada Excel Stock Opname.
 */
export async function fetchMovementsRange(fromISO, toISO) {
  const PAGE = 1000;
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('stock_movements')
      .select('id, qty, type, note, created_at, qty_before, qty_after, actor, skus(sku_code, label, bulk_kg, is_bulk, products(id, name, kind))')
      .gte('created_at', fromISO)
      .lt('created_at', toISO)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...data);
    if (data.length < PAGE) break;
  }
  return all;
}

/* ───────── Helper internal ───────── */

async function readQty(skuId) {
  const { data, error } = await supabase.from('skus').select('qty').eq('id', skuId).single();
  if (error) throw error;
  return Number(data.qty ?? 0);
}

async function commitQty(skuId, before, after) {
  const { data, error } = await supabase
    .from('skus')
    .update({ qty: after })
    .eq('id', skuId)
    .eq('qty', before)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error('Stok baru saja berubah (mungkin diedit orang lain). Data sudah dimuat ulang, silakan coba lagi.');
  }
}

async function writeLog({ skuId, qty, type, note, before, after, timestamp }) {
  const row = {
    sku_id: skuId, qty, type, note,
    qty_before: before, qty_after: after,
    actor: getActor(),
  };
  if (timestamp) row.created_at = timestamp;
  const { error } = await supabase.from('stock_movements').insert(row);
  if (error) throw new Error('Stok sudah berubah tapi gagal mencatat riwayat: ' + error.message);
}

/* ───────── Pergerakan stock (Retail & Bulk TERPISAH) ───────── */

export async function recordMovement({ skuId, qty, type, note, timestamp }) {
  const before = await readQty(skuId);
  const absQty = Math.abs(Number(qty));
  const delta  = type === 'out' ? -absQty : absQty;
  const after  = Math.max(0, round3(before + delta));
  const shortfall = type === 'out' ? Math.max(0, round3(absQty - before)) : 0;

  await commitQty(skuId, before, after);
  await writeLog({ skuId, qty: absQty, type, note, before, after, timestamp });
  return { before, after, shortfall };
}

export async function adjustQty({ skuId, delta, newQty, note }) {
  const before = await readQty(skuId);
  const target = newQty !== undefined ? newQty : before + delta;
  const after  = Math.max(0, round3(target));
  if (after === before) return before;
  await commitQty(skuId, before, after);
  await writeLog({
    skuId,
    qty: Math.abs(round3(after - before)),
    type: 'adjust',
    note: note ?? (newQty !== undefined
      ? 'Koreksi manual (ketik angka)'
      : `Koreksi manual (tombol ${delta > 0 ? '+' : ''}${delta})`),
    before, after,
  });
  return after;
}

export async function addBarangMasuk({ skuId, qty, note }) {
  return recordMovement({ skuId, qty, type: 'in', note });
}

/* ───────── Auto-create SKU & review ───────── */

export async function createAutoSku({ productId, skuCode, label }) {
  const code = skuCode.trim().toUpperCase();

  const { data: existing, error: eCheck } = await supabase
    .from('skus')
    .select('id, qty, open_kg, bulk_kg, is_bulk, is_active, needs_review, sku_code, product_id, products!inner(id, name, grade, kind, is_active)')
    .eq('sku_code', code)
    .maybeSingle();
  if (eCheck) throw eCheck;

  if (existing) {
    if (existing.product_id !== productId) {
      throw new Error(`Kode SKU "${code}" sudah terdaftar di produk lain (${existing.products?.name ?? existing.product_id}).`);
    }
    if (!existing.is_active) {
      const { error: eRevive } = await supabase
        .from('skus')
        .update({ is_active: true, needs_review: true, label })
        .eq('id', existing.id);
      if (eRevive) throw eRevive;
      await writeLog({
        skuId: existing.id, qty: 0, type: 'adjust',
        note: 'SKU dipulihkan otomatis dari resi (perlu dicek ulang)',
        before: Number(existing.qty ?? 0), after: Number(existing.qty ?? 0),
      });
    }
    return { ...existing, is_active: true, needs_review: true };
  }

  const { data: inserted, error: eIns } = await supabase
    .from('skus')
    .insert({
      product_id: productId,
      sku_code: code,
      label,
      qty: 0,
      is_bulk: false,
      is_active: true,
      needs_review: true,
    })
    .select('id, qty, open_kg, bulk_kg, is_bulk, needs_review, sku_code, product_id, products!inner(id, name, grade, kind, is_active)')
    .single();
  if (eIns) throw eIns;

  await writeLog({
    skuId: inserted.id, qty: 0, type: 'adjust',
    note: 'SKU baru dibuat otomatis dari resi (perlu dicek ulang)',
    before: 0, after: 0,
  });

  return inserted;
}

export async function markSkuReviewed(skuId) {
  const { error } = await supabase
    .from('skus')
    .update({ needs_review: false })
    .eq('id', skuId);
  if (error) throw error;
}

/* ───────── Kelola produk, grade & SKU ───────── */

export async function addProduct({ name, shortcode, grade, category, kind }) {
  const { data, error } = await supabase
    .from('products')
    .insert({ name, shortcode, grade, category: category || null, kind })
    .select('id, name')
    .single();
  if (error) throw error;
  return data;
}

export async function addSku({ productId, skuCode, label, qty, isBulk, bulkKg = null, needsReview = false }) {
  const row = {
    product_id: productId,
    sku_code: skuCode,
    label,
    qty,
    is_bulk: !!isBulk,
    needs_review: !!needsReview,
  };
  if (isBulk && Number(bulkKg) > 0) {
    row.bulk_kg = round3(Number(bulkKg));
  }
  const { data, error } = await supabase
    .from('skus')
    .insert(row)
    .select('id')
    .single();
  if (error) throw error;

  if (qty > 0) {
    await writeLog({
      skuId: data.id, qty, type: 'in',
      note: 'Stok awal (SKU baru)', before: 0, after: qty,
    });
  }
  return data;
}

export async function updateProductGrade({ productId, newGrade, newCategory }) {
  const grade = String(newGrade ?? '').trim().toUpperCase();
  if (!grade) throw new Error('Grade baru wajib dipilih.');

  const { data: prod, error: eProd } = await supabase
    .from('products')
    .select('id, name, grade, category')
    .eq('id', productId)
    .single();
  if (eProd) throw eProd;

  const oldGrade = String(prod.grade ?? '').toUpperCase();
  if (oldGrade === grade && (newCategory === undefined || newCategory === prod.category)) {
    return { renamed: [], oldGrade, newGrade: grade };
  }

  const { data: skus, error: eSkus } = await supabase
    .from('skus')
    .select('id, sku_code')
    .eq('product_id', productId);
  if (eSkus) throw eSkus;

  const plan = [];
  for (const s of (skus ?? [])) {
    if (s.sku_code.startsWith(`${oldGrade}-`)) {
      const target = `${grade}-${s.sku_code.slice(oldGrade.length + 1)}`;
      if (target !== s.sku_code) {
        const { data: clash, error: eClash } = await supabase
          .from('skus')
          .select('id')
          .eq('sku_code', target)
          .neq('id', s.id)
          .maybeSingle();
        if (eClash) throw eClash;
        if (clash) {
          throw new Error(`Kode "${target}" sudah dipakai SKU lain (cek juga Arsip). Perubahan dibatalkan.`);
        }
        plan.push({ id: s.id, from: s.sku_code, to: target });
      }
    }
  }

  const updProd = { grade };
  if (newCategory !== undefined && newCategory.trim()) {
    updProd.category = newCategory.trim();
  }
  const { error: eUpdProd } = await supabase.from('products').update(updProd).eq('id', productId);
  if (eUpdProd) throw eUpdProd;

  for (const p of plan) {
    const { error: eRen } = await supabase.from('skus').update({ sku_code: p.to }).eq('id', p.id);
    if (eRen) throw eRen;
  }

  return { renamed: plan, oldGrade, newGrade: grade };
}

/* ───────── Arsip ───────── */

export async function setProductActive(productId, active) {
  const { error } = await supabase.from('products').update({ is_active: active }).eq('id', productId);
  if (error) throw error;
}

export async function setSkuActive(skuId, active) {
  const { error } = await supabase.from('skus').update({ is_active: active }).eq('id', skuId);
  if (error) throw error;
}

export async function fetchArchived() {
  const [p, s] = await Promise.all([
    supabase.from('products').select('id, name, grade, kind').eq('is_active', false).order('name'),
    supabase.from('skus').select('id, sku_code, label, products(name, is_active)').eq('is_active', false).order('sku_code'),
  ]);
  if (p.error) throw p.error;
  if (s.error) throw s.error;
  return { products: p.data, skus: s.data.filter(x => x.products?.is_active) };
}

/* ───────── Snapshot & Laporan ───────── */

export async function saveSnapshot(dateStr, rows) {
  const { error } = await supabase.from('stock_snapshots').upsert(
    { snapshot_date: dateStr, data: rows, saved_by: getActor(), created_at: new Date().toISOString() },
    { onConflict: 'snapshot_date' }
  );
  if (error) throw error;
  return rows.length;
}

export async function listSnapshots() {
  const { data, error } = await supabase
    .from('stock_snapshots')
    .select('snapshot_date, saved_by, created_at')
    .order('snapshot_date', { ascending: false })
    .limit(90);
  if (error) throw error;
  return data;
}

export async function fetchSnapshot(dateStr) {
  const { data, error } = await supabase
    .from('stock_snapshots').select('data').eq('snapshot_date', dateStr).single();
  if (error) throw error;
  return data.data;
}

export async function fetchSnapshotsRange(fromDate, toDate) {
  const { data, error } = await supabase
    .from('stock_snapshots')
    .select('snapshot_date, data')
    .gte('snapshot_date', fromDate)
    .lte('snapshot_date', toDate)
    .order('snapshot_date', { ascending: true });
  if (error) throw error;
  return data;
}

export async function fetchSalesMovements(fromISO, toISO) {
  const PAGE = 1000;
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('stock_movements')
      .select('id, qty, note, created_at, skus(sku_code, bulk_kg, is_bulk, products(name, kind))')
      .eq('type', 'out')
      .gte('created_at', fromISO)
      .lt('created_at', toISO)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...data);
    if (data.length < PAGE) break;
  }
  return all;
}

/* ───────── Bulk: berat wadah & pecah ke retail ───────── */

export async function setBulkWeight({ skuId, kg, keepQty }) {
  const w = round3(Number(kg));
  if (!(w > 0)) throw new Error('Berat wadah harus angka > 0 (kg).');
  const { data: sku, error } = await supabase
    .from('skus')
    .select('id, sku_code, qty, bulk_kg, is_bulk')
    .eq('id', skuId)
    .single();
  if (error) throw error;

  const hadWeight = bulkWeight(sku) !== null;
  const m = sku.sku_code.match(/^(.*-)BULK(\d+(?:P\d+)?KG)?$/);
  if (!m && !sku.is_bulk) throw new Error('Ini bukan SKU bulk.');

  let targetCode = sku.sku_code;
  if (m && m[2]) {
    const cleanCode = `${m[1]}BULK`;
    const { data: clash, error: e1 } = await supabase
      .from('skus')
      .select('id')
      .eq('sku_code', cleanCode)
      .neq('id', skuId)
      .maybeSingle();
    if (e1) throw e1;
    if (!clash) targetCode = cleanCode;
  }

  const { error: e2 } = await supabase
    .from('skus')
    .update({
      sku_code: targetCode,
      label: `Bulk ${w} Kg`,
      bulk_kg: w,
      is_bulk: true,
    })
    .eq('id', skuId);
  if (e2) throw e2;

  if (!hadWeight && !keepQty && Number(sku.qty) !== 0) {
    await adjustQty({
      skuId, newQty: 0,
      note: `Migrasi bulk: satuan jadi JUMLAH WADAH (${w} kg/wadah). Stok lama ${round3(Number(sku.qty))} perlu dihitung ulang.`,
    });
  }
  return targetCode;
}

export async function splitBulk({ bulkSkuId, items, lossKg, note }) {
  const ids = [bulkSkuId, ...items.map(i => i.skuId)];
  const { data: rows, error } = await supabase
    .from('skus').select('id, sku_code, qty, open_kg, bulk_kg, is_bulk, product_id, is_active').in('id', ids);
  if (error) throw error;
  const byId = new Map(rows.map(r => [r.id, r]));
  const bulk = byId.get(bulkSkuId);
  if (!bulk || !bulk.is_active) throw new Error('SKU bulk tidak ditemukan / sudah diarsipkan.');

  const plan = planBulkSplit({
    bulk, lossKg,
    items: items.map(i => {
      const r = byId.get(i.skuId);
      if (!r || !r.is_active) throw new Error('Ada SKU retail yang tidak ditemukan / diarsipkan.');
      return { skuId: i.skuId, sku_code: r.sku_code, product_id: r.product_id, qty: i.qty };
    }),
  });

  const { data: upd, error: e1 } = await supabase.from('skus')
    .update({ qty: plan.newSealed, open_kg: plan.newOpenKg })
    .eq('id', bulkSkuId).eq('qty', Number(bulk.qty)).eq('open_kg', Number(bulk.open_kg ?? 0))
    .select('id');
  if (e1) throw e1;
  if (!upd || upd.length === 0) {
    throw new Error('Stok bulk baru saja berubah (mungkin diedit orang lain). Data dimuat ulang, silakan coba lagi.');
  }

  const parts = plan.lines.map(l => `${l.qty}x${l.sku_code}`).join(', ');
  await writeLog({
    skuId: bulkSkuId, qty: plan.openedContainers, type: 'out',
    note: `Transfer ke retail: ${plan.consumedKg} kg dari ${bulk.sku_code} -> ${parts}` +
          (plan.lossKg ? ` (susut ${plan.lossKg} kg)` : '') +
          `; wadah dibuka ${plan.openedContainers}; sisa terbuka ${plan.openBeforeKg} -> ${plan.newOpenKg} kg` +
          (note ? ' | ' + note : ''),
    before: Number(bulk.qty), after: plan.newSealed,
  });

  for (const l of plan.lines) {
    try {
      await recordMovement({ skuId: l.skuId, qty: l.qty, type: 'in', note: `Transfer dari bulk: ${bulk.sku_code}` });
    } catch (e) {
      throw new Error(`Bulk sudah terpotong tapi gagal menambah ${l.sku_code}: ${e.message}. Tambahkan manual lewat Restock.`);
    }
  }
  return plan;
}

export async function setOpenKg({ skuId, kg }) {
  const target = round3(Number(kg));
  if (!(target >= 0)) throw new Error('Sisa terbuka harus angka kg >= 0.');
  const { data, error } = await supabase.from('skus').select('qty, open_kg').eq('id', skuId).single();
  if (error) throw error;
  const before = round3(Number(data.open_kg ?? 0));
  if (before === target) return before;
  const { data: upd, error: e1 } = await supabase.from('skus')
    .update({ open_kg: target }).eq('id', skuId).eq('open_kg', Number(data.open_kg ?? 0)).select('id');
  if (e1) throw e1;
  if (!upd || upd.length === 0) throw new Error('Data baru saja berubah, silakan coba lagi.');
  await writeLog({
    skuId, qty: 0, type: 'adjust', note: `Koreksi sisa terbuka: ${before} -> ${target} kg`,
    before: Number(data.qty), after: Number(data.qty),
  });
  return target;
}
