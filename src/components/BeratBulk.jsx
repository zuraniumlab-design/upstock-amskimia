import { useMemo, useState } from 'react';
import { setBulkWeight } from '../lib/api';
import { parseBulk } from '../lib/sku';

export default function BeratBulk({ products, onRefresh }) {
  const [draft, setDraft] = useState({});   // skuId -> kg (teks)
  const [keep, setKeep]   = useState({});   // skuId -> true = jangan reset stok lama
  const [busyId, setBusyId] = useState(null);
  const [msg, setMsg] = useState(null);

  const rows = useMemo(() =>
    products
      .filter(p => (p.kind ?? 'chemical') === 'chemical')
      .flatMap(p => p.skus.map(s => ({ ...s, productName: p.name, bulk: parseBulk(s.sku_code) })))
      .filter(s => s.bulk)
      .sort((a, b) => (a.bulk.kg ? 1 : 0) - (b.bulk.kg ? 1 : 0) || a.productName.localeCompare(b.productName)),
    [products]);

  const missing = rows.filter(r => !r.bulk.kg).length;

  const save = async row => {
    const kg = Math.round(Number(draft[row.id]));
    if (!(kg > 0)) { setMsg({ type: 'err', text: 'Isi berat 1 wadah (kg), angka bulat lebih dari 0.' }); return; }
    const legacy = !row.bulk.kg;
    const willReset = legacy && !keep[row.id] && Number(row.qty) !== 0;
    const ok = window.confirm(
      `Set ${row.productName}: 1 wadah = ${kg} kg?\n\n` +
      `Kode SKU berubah dan karyawan harus memakai kode baru (…BULK${kg}KG).` +
      (willReset
        ? `\n\nStok bulk lama (${Number(row.qty)}) akan di-reset ke 0 dan harus dihitung ulang dalam JUMLAH WADAH. Angka lama tetap tercatat di Riwayat.`
        : ''));
    if (!ok) return;

    setBusyId(row.id); setMsg(null);
    try {
      const code = await setBulkWeight({ skuId: row.id, kg, keepQty: !!keep[row.id] });
      await onRefresh();
      setDraft(d => ({ ...d, [row.id]: '' }));
      setMsg({ type: 'ok', text: `✅ Kode baru: ${code}.${willReset ? ' Sekarang hitung ulang jumlah wadah fisiknya di tab Stock Kimia.' : ''}` });
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal: ' + e.message });
    } finally { setBusyId(null); }
  };

  return (
    <div className="form-grid">
      <div className="transfer-info">
        <p><strong>Aturan bulk:</strong> kode memuat berat 1 wadah, dan qty = <strong>jumlah wadah</strong> (1 pail = 1).</p>
        <p>Contoh: <code>IND-NA-BULK35KG</code> qty 12 → 12 pail × 35 kg = <strong>420 kg</strong> (dihitung otomatis).</p>
        <p>Produk yang punya 2 jenis wadah (mis. pail 35 kg dan drum 170 kg) → 2 SKU bulk. Tambahkan lewat tab SKU Baru dengan ukuran <code>bulk 170kg</code>.</p>
      </div>

      {msg && <div className={msg.type === 'ok' ? 'banner-success' : 'banner-error'}>{msg.text}</div>}
      {missing > 0
        ? <p className="hint-text" style={{ margin: 0 }}>⚠️ {missing} SKU bulk belum diisi beratnya (ditampilkan paling atas).</p>
        : <p className="hint-text" style={{ margin: 0 }}>✅ Semua SKU bulk sudah punya berat wadah.</p>}

      {rows.map(r => (
        <div key={r.id} className="bulk-row-card">
          <div className="bulk-row-top">
            <div>
              <div style={{ fontWeight: 600 }}>{r.productName}</div>
              <code>{r.sku_code}</code>{' '}
              <span className="sku-label">stok tercatat: {Number(r.qty ?? 0)}</span>
            </div>
            <span className={r.bulk.kg ? 'pill-in' : 'pill-adjust'}>
              {r.bulk.kg ? `✓ ${r.bulk.kg} kg/wadah` : '⚠️ berat belum diisi'}
            </span>
          </div>
          <div className="bulk-row-edit">
            <input
              type="number" min={1} step={1} inputMode="numeric"
              placeholder={r.bulk.kg ? `ubah (kini ${r.bulk.kg})` : 'kg per wadah, mis. 35'}
              value={draft[r.id] ?? ''}
              onChange={e => setDraft(d => ({ ...d, [r.id]: e.target.value }))}
            />
            <button className="btn-primary" disabled={busyId === r.id} onClick={() => save(r)}>
              {busyId === r.id ? '...' : 'Simpan'}
            </button>
          </div>
          {!r.bulk.kg && Number(r.qty) !== 0 && (
            <label className="check-label">
              <input type="checkbox" checked={!!keep[r.id]} onChange={e => setKeep(k => ({ ...k, [r.id]: e.target.checked }))} />
              Angka stok lama sudah berupa jumlah wadah (jangan di-reset)
            </label>
          )}
        </div>
      ))}
    </div>
  );
}
