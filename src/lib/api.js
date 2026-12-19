import { supabase } from './supabase';
import { getActor } from './actor';
import { round3, planBulkSplit } from './sku';

/* ───────── Baca data ───────── */

export async function fetchProducts() {
  const { data, error } = await supabase
    .from('products')
    .select('id, name, shortcode, grade, category, kind, skus(id, sku_code, label, qty, is_bulk)')
    .eq('is_active', true)
    .eq('skus.is_active', true)
    .order('name');
  if (error) throw error;
  return data;
}

export async function findSku(skuCode) {
  const { data, error } = await supabase
    .from('skus')
    .select('id, qty, sku_code, product_id, products!inner(is_active)')
    .eq('sku_code', skuCode.trim().toUpperCase())
    .eq('is_active', true)
    .eq('products.is_active', true)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function fetchMovements() {
  const { data, error } = await supabase
    .from('stock_movements')
    .select('id, qty, type, note, created_at, qty_before, qty_after, actor, skus(sku_code, products(name, kind))')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return data;
}

/* ───────── Helper internal ───────── */

async function readQty(skuId) {
  const { data, error } = await supabase.from('skus').select('qty').eq('id', skuId).single();
  if (error) throw error;
  return Number(data.qty ?? 0);
}

// Update qty hanya jika qty di DB masih sama seperti yang tadi dibaca.
// Kalau orang lain mengubahnya di antara itu, update ditolak (anti-selisih).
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

/* ───────── Pergerakan stock ───────── */

// Penjualan (out) / barang masuk (in). Dipakai Input Resi & Barang Masuk.
export async function recordMovement({ skuId, qty, type, note, timestamp }) {
  const before = await readQty(skuId);
  const delta  = type === 'out' ? -Math.abs(qty) : Math.abs(qty);
  const after  = Math.max(0, round3(before + delta));
  await commitQty(skuId, before, after);
  await writeLog({ skuId, qty: Math.abs(qty), type, note, before, after, timestamp });
  return after;
}

// Koreksi manual dari tombol +/- (delta) atau ketik angka (newQty). Selalu tercatat.
export async function adjustQty({ skuId, delta, newQty, note }) {
  const before = await readQty(skuId);
  const target = newQty !== undefined ? newQty : before + delta;
  const after  = Math.max(0, round3(target));   // 3 desimal: bulk boleh pecahan wadah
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

export async function transferBulkToRetail({ bulkSkuId, retailSkuId, qty, note }) {
  const bulkQty = await readQty(bulkSkuId);
  if (Math.abs(qty) > bulkQty) {
    throw new Error(`Stok bulk tidak cukup (tersisa ${bulkQty}, diminta ${qty}).`);
  }
  await recordMovement({ skuId: bulkSkuId,   qty, type: 'out', note: `Transfer ke retail: ${note}` });
  await recordMovement({ skuId: retailSkuId, qty, type: 'in',  note: `Transfer dari bulk: ${note}` });
}

/* ───────── Kelola produk & SKU dari web ───────── */

export async function addProduct({ name, shortcode, grade, category, kind }) {
  const { data, error } = await supabase
    .from('products')
    .insert({ name, shortcode, grade, category: category || null, kind })
    .select('id, name')
    .single();
  if (error) throw error;
  return data;
}

export async function addSku({ productId, skuCode, label, qty, isBulk }) {
  const { data, error } = await supabase
    .from('skus')
    .insert({ product_id: productId, sku_code: skuCode, label, qty, is_bulk: isBulk })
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

/* ───────── Hapus aman (arsip) ───────── */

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
  // SKU di bawah produk yang diarsipkan ikut kembali saat produknya dipulihkan
  return { products: p.data, skus: s.data.filter(x => x.products?.is_active) };
}

/* ───────── Laporan ───────── */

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

// Semua pergerakan KELUAR dalam rentang waktu (dipaginasi, batas server 1000 baris/permintaan)
export async function fetchSalesMovements(fromISO, toISO) {
  const PAGE = 1000;
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('stock_movements')
      .select('id, qty, note, created_at, skus(sku_code, products(name, kind))')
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

// Ubah SKU bulk menjadi berbobot: IND-NA-BULK → IND-NA-BULK35KG (+label). Kode bulk lama = satuan tak jelas,
// jadi stoknya di-reset ke 0 (angka lama tetap ada di Riwayat) kecuali keepQty.
export async function setBulkWeight({ skuId, kg, keepQty }) {
  const w = Math.round(Number(kg));
  if (!(w > 0)) throw new Error('Berat wadah harus angka bulat > 0 (kg).');
  const { data: sku, error } = await supabase.from('skus').select('id, sku_code, qty').eq('id', skuId).single();
  if (error) throw error;
  const m = sku.sku_code.match(/^(.*-)BULK(\d+KG)?$/);
  if (!m) throw new Error('Ini bukan SKU bulk.');
  const legacy = !m[2];
  const newCode = `${m[1]}BULK${w}KG`;

  if (newCode !== sku.sku_code) {
    const { data: clash, error: e1 } = await supabase.from('skus').select('id').eq('sku_code', newCode).maybeSingle();
    if (e1) throw e1;
    if (clash) throw new Error(`Kode ${newCode} sudah dipakai SKU lain (cek juga Arsip).`);
  }
  const { error: e2 } = await supabase.from('skus')
    .update({ sku_code: newCode, label: `Bulk ${w} Kg`, is_bulk: true }).eq('id', skuId);
  if (e2) throw e2;

  if (legacy && !keepQty && Number(sku.qty) !== 0) {
    await adjustQty({
      skuId, newQty: 0,
      note: `Migrasi bulk: satuan jadi JUMLAH WADAH (${w} kg/wadah). Stok lama ${round3(Number(sku.qty))} harus dihitung ulang.`,
    });
  }
  return newCode;
}

// Pecah N wadah bulk → beberapa SKU retail. Kg hasil tidak boleh melebihi isi wadah.
export async function splitBulk({ bulkSkuId, containers, items, note }) {
  const ids = [bulkSkuId, ...items.map(i => i.skuId)];
  const { data: rows, error } = await supabase
    .from('skus').select('id, sku_code, qty, product_id, is_active').in('id', ids);
  if (error) throw error;
  const byId = new Map(rows.map(r => [r.id, r]));
  const bulk = byId.get(bulkSkuId);
  if (!bulk || !bulk.is_active) throw new Error('SKU bulk tidak ditemukan / sudah diarsipkan.');

  const plan = planBulkSplit({
    bulk, containers,
    items: items.map(i => {
      const r = byId.get(i.skuId);
      if (!r || !r.is_active) throw new Error('Ada SKU retail yang tidak ditemukan / diarsipkan.');
      return { skuId: i.skuId, sku_code: r.sku_code, product_id: r.product_id, qty: i.qty };
    }),
  });

  const parts = plan.lines.map(l => `${l.qty}\u00d7${l.sku_code}`).join(', ');
  await recordMovement({
    skuId: bulkSkuId, qty: plan.containers, type: 'out',
    note: `Transfer ke retail: pecah ${plan.containers} wadah ${bulk.sku_code} \u2192 ${parts} (sisa/susut ${plan.loss} kg)${note ? ' \u00b7 ' + note : ''}`,
  });
  for (const l of plan.lines) {
    await recordMovement({ skuId: l.skuId, qty: l.qty, type: 'in', note: `Transfer dari bulk: ${bulk.sku_code}` });
  }
  return plan;
}
