import { useEffect, useMemo, useState } from 'react';
import { fetchArchived, setProductActive, setSkuActive } from '../lib/api';

export default function HapusArsip({ products, onRefresh }) {
  const [productId, setProductId] = useState('');
  const [skuId, setSkuId] = useState('');
  const [archived, setArchived] = useState({ products: [], skus: [] });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const loadArchived = async () => {
    try { setArchived(await fetchArchived()); }
    catch (e) { setMsg({ type: 'err', text: 'Gagal memuat arsip: ' + e.message + ' — sudah menjalankan patch-v4.sql?' }); }
  };
  useEffect(() => { loadArchived(); }, []);

  const product = useMemo(() => products.find(p => String(p.id) === String(productId)), [products, productId]);
  const sku = product?.skus.find(s => String(s.id) === String(skuId));
  const totalQty = product ? product.skus.reduce((s, x) => s + Number(x.qty ?? 0), 0) : 0;

  const run = async (fn, okText) => {
    setBusy(true); setMsg(null);
    try {
      await fn();
      await onRefresh();
      await loadArchived();
      setMsg({ type: 'ok', text: okText });
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal: ' + e.message });
    } finally { setBusy(false); }
  };

  const removeProduct = () => {
    if (!product) return;
    const warn = totalQty > 0 ? `\n\n⚠️ MASIH ADA STOK tercatat: ${totalQty} unit.` : '';
    if (!window.confirm(
      `Hapus produk "${product.name}" (${product.skus.length} SKU)?${warn}\n\n` +
      'Riwayat dan laporan lama tetap aman. Bisa dipulihkan dari bagian Arsip.')) return;
    run(async () => {
      await setProductActive(product.id, false);
      setProductId(''); setSkuId('');
    }, `🗑️ Produk "${product.name}" dipindah ke Arsip.`);
  };

  const removeSku = () => {
    if (!product || !sku) return;
    const warn = Number(sku.qty) > 0 ? `\n\n⚠️ MASIH ADA STOK tercatat: ${Number(sku.qty)} unit.` : '';
    if (!window.confirm(`Hapus SKU ${sku.sku_code} dari "${product.name}"?${warn}\n\nBisa dipulihkan dari bagian Arsip.`)) return;
    run(async () => {
      await setSkuActive(sku.id, false);
      setSkuId('');
    }, `🗑️ SKU ${sku.sku_code} dipindah ke Arsip.`);
  };

  return (
    <div className="form-grid">
      <p className="hint-text" style={{ margin: 0 }}>
        “Hapus” di sini bersifat aman: data disembunyikan dari semua tab (stok, resi, laporan baru) tapi riwayat lama tetap utuh,
        dan bisa dipulihkan kapan saja.
      </p>
      {msg && <div className={msg.type === 'ok' ? 'banner-success' : 'banner-error'}>{msg.text}</div>}

      <label>
        Produk
        <select value={productId} onChange={e => { setProductId(e.target.value); setSkuId(''); }}>
          <option value="">— Pilih produk —</option>
          {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>

      {product && (
        <>
          <div className="existing-skus">
            {product.skus.length} SKU · total stok {totalQty}:{' '}
            {product.skus.map(s => <code key={s.id}>{s.sku_code} ({Number(s.qty ?? 0)})</code>)}
          </div>
          <button className="btn-danger" onClick={removeProduct} disabled={busy}>🗑️ Hapus produk ini</button>

          {product.skus.length > 0 && (
            <>
              <label>
                …atau hapus satu SKU saja
                <select value={skuId} onChange={e => setSkuId(e.target.value)}>
                  <option value="">— Pilih SKU —</option>
                  {product.skus.map(s => <option key={s.id} value={s.id}>{s.sku_code} (stok {Number(s.qty ?? 0)})</option>)}
                </select>
              </label>
              {sku && <button className="btn-danger" onClick={removeSku} disabled={busy}>🗑️ Hapus SKU {sku.sku_code}</button>}
            </>
          )}
        </>
      )}

      <h3>🗄️ Arsip (bisa dipulihkan)</h3>
      {archived.products.length === 0 && archived.skus.length === 0 && <p className="muted" style={{ margin: 0 }}>Arsip kosong.</p>}
      {archived.products.map(p => (
        <div key={`p${p.id}`} className="archive-row">
          <span>🧪 {p.name}</span>
          <button disabled={busy} onClick={() => run(() => setProductActive(p.id, true), `♻️ Produk "${p.name}" dipulihkan.`)}>Pulihkan</button>
        </div>
      ))}
      {archived.skus.map(s => (
        <div key={`s${s.id}`} className="archive-row">
          <span><code>{s.sku_code}</code> · {s.products?.name}</span>
          <button disabled={busy} onClick={() => run(() => setSkuActive(s.id, true), `♻️ SKU ${s.sku_code} dipulihkan.`)}>Pulihkan</button>
        </div>
      ))}
    </div>
  );
}
