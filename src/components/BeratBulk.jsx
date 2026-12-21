import { useMemo, useState } from 'react';
import { setBulkWeight } from '../lib/api';
import { parseBulk } from '../lib/sku';
import { IconCheckCircle, IconAlert, IconSave } from './Icons';

export default function BeratBulk({ products, onRefresh }) {
  const [draft, setDraft]   = useState({});
  const [keep, setKeep]     = useState({});
  const [busyId, setBusyId] = useState(null);
  const [msg, setMsg]       = useState(null);

  const rows = useMemo(() =>
    products
      .filter(p => (p.kind ?? 'chemical') === 'chemical')
      .flatMap(p => p.skus.map(s => ({ ...s, productName: p.name, bulk: parseBulk(s) })))
      .filter(s => s.bulk)
      .sort((a, b) => (a.bulk.kg ? 1 : 0) - (b.bulk.kg ? 1 : 0) || a.productName.localeCompare(b.productName)),
    [products]);

  const missing = rows.filter(r => !r.bulk.kg).length;

  const save = async row => {
    const kg = Number(String(draft[row.id] ?? '').replace(',', '.'));
    if (!(kg > 0)) { setMsg({ type: 'err', text: 'Isi berat 1 wadah (kg) dengan angka lebih dari 0.' }); return; }
    const hadWeight = !!row.bulk.kg;
    const willReset = !hadWeight && !keep[row.id] && Number(row.qty) !== 0;
    const ok = window.confirm(
      `Set berat wadah ${row.productName}: 1 wadah = ${kg} kg?\n\n` +
      `Kode SKU tetap ringkas (...-BULK) tanpa angka berat di akhir kode.` +
      (willReset
        ? `\n\nStok bulk lama (${Number(row.qty)}) akan di-reset ke 0 agar dihitung ulang dalam jumlah wadah. Angka lama tetap tercatat di Riwayat.`
        : ''));
    if (!ok) return;

    setBusyId(row.id); setMsg(null);
    try {
      const code = await setBulkWeight({ skuId: row.id, kg, keepQty: !!keep[row.id] });
      await onRefresh();
      setDraft(d => ({ ...d, [row.id]: '' }));
      setMsg({ type: 'ok', text: `${code}: berat 1 wadah = ${kg} kg tersimpan.${willReset ? ' Silakan hitung ulang jumlah wadah di tab Stock Opname.' : ''}` });
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal menyimpan: ' + e.message });
    } finally { setBusyId(null); }
  };

  return (
    <div className="form-grid">
      <div className="transfer-info">
        <p><strong>Aturan Bulk:</strong> kode SKU cukup <code>...-BULK</code> tanpa angka kg di belakang. Berat mutlak 1 wadah (sesuai importir/distributor masing-masing produk) disimpan di sini.</p>
        <p>Penjualan bulk di Input Resi (mis. <code>FOOD-MSG-BULK</code> Qty 1) otomatis memotong 1 wadah dan dihitung sesuai berat wadah pada laporan Excel &amp; Gambar Rekap.</p>
      </div>

      {msg && (
        <div className={msg.type === 'ok' ? 'banner-success' : 'banner-error'}>
          {msg.type === 'ok' ? <IconCheckCircle size={16} /> : <IconAlert size={16} />}
          <span>{msg.text}</span>
        </div>
      )}

      {missing > 0
        ? <p className="hint-text" style={{ margin: 0 }}>{missing} SKU bulk belum memiliki berat wadah (ditampilkan paling atas).</p>
        : <p className="hint-text" style={{ margin: 0 }}>Semua SKU bulk sudah memiliki berat wadah.</p>}

      {rows.map(r => (
        <div key={r.id} className="bulk-row-card">
          <div className="bulk-row-top">
            <div>
              <div className="cell-strong">{r.productName}</div>
              <code>{r.sku_code}</code>{' '}
              <span className="sku-label">
                Stok: {Number(r.qty ?? 0)} wadah{Number(r.open_kg ?? 0) > 0 ? ` + ${Number(r.open_kg)} kg terbuka` : ''}
              </span>
            </div>
            <span className={r.bulk.kg ? 'pill-in' : 'pill-adjust'}>
              {r.bulk.kg ? `${r.bulk.kg} kg / wadah` : 'Berat belum diisi'}
            </span>
          </div>
          <div className="bulk-row-edit">
            <input
              type="number" min={0.1} step="any" inputMode="decimal"
              placeholder={r.bulk.kg ? `Ubah berat (saat ini ${r.bulk.kg} kg)` : 'Berat 1 wadah (kg), mis. 25 atau 35'}
              value={draft[r.id] ?? ''}
              onChange={e => setDraft(d => ({ ...d, [r.id]: e.target.value }))}
            />
            <button type="button" className="btn-primary" disabled={busyId === r.id} onClick={() => save(r)}>
              <IconSave size={14} /> {busyId === r.id ? '...' : 'Simpan'}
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
