import { useMemo, useState } from 'react';
import { addBarangMasuk, splitBulk } from '../lib/api';
import { parseBulk, skuToKg, round3 } from '../lib/sku';

export default function BarangMasuk({ products, onRefresh }) {
  const [mode, setMode]     = useState('beli');   // 'beli' | 'pecah'
  const [msg, setMsg]       = useState(null);
  const [saving, setSaving] = useState(false);

  // — barang masuk
  const [selectedId, setSelectedId] = useState('');
  const [qty, setQty]   = useState('');
  const [note, setNote] = useState('');

  // — pecah bulk
  const [bulkId, setBulkId]         = useState('');
  const [containers, setContainers] = useState('1');
  const [rows, setRows]             = useState([{ skuId: '', qty: '' }]);
  const [pNote, setPNote]           = useState('');

  const allSkus = useMemo(() =>
    products.flatMap(p => p.skus.map(s => ({
      ...s, productId: p.id, productName: p.name,
      display: `${p.name} — ${s.sku_code} (${s.label}) · stok: ${Number(s.qty ?? 0)}`,
    }))), [products]);

  const bulkSkus = allSkus.filter(s => parseBulk(s.sku_code));
  const selected = allSkus.find(s => String(s.id) === String(selectedId));
  const selectedIsBulk = selected ? !!parseBulk(selected.sku_code) : false;

  const bulk     = allSkus.find(s => String(s.id) === String(bulkId));
  const bulkKg   = bulk ? parseBulk(bulk.sku_code)?.kg ?? null : null;
  const retailOptions = bulk
    ? allSkus
        .filter(s => s.productId === bulk.productId && !parseBulk(s.sku_code) && skuToKg(s.sku_code) !== null)
        .sort((a, b) => skuToKg(a.sku_code) - skuToKg(b.sku_code))
    : [];

  const cNum = Number(containers) || 0;
  const capacity = bulkKg ? round3(cNum * bulkKg) : 0;
  const usedKg = round3(rows.reduce((sum, r) => {
    const s = retailOptions.find(o => String(o.id) === String(r.skuId));
    return sum + (s ? Math.round(Number(r.qty) || 0) * skuToKg(s.sku_code) : 0);
  }, 0));
  const over = capacity > 0 && usedKg > capacity + 1e-9;

  const fail = text => setMsg({ type: 'err', text });

  const submitBeli = async () => {
    const n = Number(qty);
    if (!selected) return fail('Pilih SKU dulu.');
    if (!(n > 0)) return fail('Isi qty dulu ya.');
    if (!selectedIsBulk && !Number.isInteger(n)) return fail('Qty harus angka bulat.');
    setSaving(true); setMsg(null);
    try {
      await addBarangMasuk({ skuId: selected.id, qty: n, note: note || `Restock / Pembelian baru: ${selected.sku_code}` });
      await onRefresh();
      setMsg({ type: 'ok', text: `✅ Stock ${selected.sku_code} ditambah ${n}${selectedIsBulk ? ' wadah' : ''}.` });
      setQty(''); setNote(''); setSelectedId('');
    } catch (e) { fail('Gagal: ' + e.message); }
    finally { setSaving(false); }
  };

  const submitPecah = async () => {
    if (!bulk) return fail('Pilih SKU bulk dulu.');
    setSaving(true); setMsg(null);
    try {
      const items = rows.filter(r => r.skuId && Number(r.qty) > 0)
        .map(r => ({ skuId: Number(r.skuId), qty: Number(r.qty) }));
      const plan = await splitBulk({ bulkSkuId: bulk.id, containers: cNum, items, note: pNote });
      await onRefresh();
      setMsg({ type: 'ok', text: `✅ ${plan.containers} wadah ${bulk.sku_code} dipecah: ${plan.usedKg} kg jadi retail, sisa/susut ${plan.loss} kg.` });
      setRows([{ skuId: '', qty: '' }]); setContainers('1'); setPNote('');
    } catch (e) { fail(e.message); }
    finally { setSaving(false); }
  };

  const setRow = (i, patch) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="panel">
      <h2>📥 Barang Masuk</h2>

      <div className="mode-toggle">
        <button className={mode === 'beli' ? 'active' : ''} onClick={() => { setMode('beli'); setMsg(null); }}>
          🛒 Pembelian / Restock
        </button>
        <button className={mode === 'pecah' ? 'active' : ''} onClick={() => { setMode('pecah'); setMsg(null); }}>
          🔄 Pecah Bulk → Retail
        </button>
      </div>

      {msg && <div className={msg.type === 'ok' ? 'banner-success' : 'banner-error'}>{msg.text}</div>}

      {mode === 'beli' ? (
        <div className="form-grid">
          <label>
            SKU yang mau ditambah
            <select value={selectedId} onChange={e => setSelectedId(e.target.value)}>
              <option value="">— Pilih SKU —</option>
              {allSkus.map(s => <option key={s.id} value={s.id}>{s.display}</option>)}
            </select>
          </label>
          <label>
            {selectedIsBulk ? 'Jumlah WADAH yang masuk (pail/drum, bukan kg)' : 'Jumlah yang masuk'}
            <input type="number" min={0} step={selectedIsBulk ? 'any' : 1} value={qty}
                   onChange={e => setQty(e.target.value)} placeholder="contoh: 10" />
          </label>
          <label>
            Catatan (opsional)
            <input type="text" value={note} onChange={e => setNote(e.target.value)} placeholder="contoh: Beli 2 pail dari supplier X" />
          </label>
          <button className="btn-primary" onClick={submitBeli} disabled={saving}>{saving ? 'Menyimpan...' : '💾 Simpan'}</button>
        </div>
      ) : (
        <div className="form-grid">
          <div className="transfer-info">
            <p>Dipakai saat membuka wadah bulk lalu mengemas ke ukuran kecil. Bulk berkurang, retail bertambah, dan <strong>kg hasil tidak boleh melebihi isi wadah</strong>.</p>
          </div>

          <label>
            SKU bulk yang dibuka
            <select value={bulkId} onChange={e => { setBulkId(e.target.value); setRows([{ skuId: '', qty: '' }]); }}>
              <option value="">— Pilih SKU bulk —</option>
              {bulkSkus.map(s => <option key={s.id} value={s.id}>{s.display}</option>)}
            </select>
          </label>

          {bulk && !bulkKg && (
            <div className="banner-error">Berat wadah SKU ini belum diisi. Isi dulu di Kelola → Berat Bulk.</div>
          )}

          {bulk && bulkKg && (
            <>
              <label>
                Jumlah wadah yang dibuka (boleh pecahan, mis. 0.5)
                <input type="number" min={0} step="any" value={containers} onChange={e => setContainers(e.target.value)} />
              </label>

              <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>Hasil retail:</div>
              {rows.map((r, i) => (
                <div key={i} className="split-row">
                  <select value={r.skuId} onChange={e => setRow(i, { skuId: e.target.value })}>
                    <option value="">— Pilih ukuran —</option>
                    {retailOptions.map(o => <option key={o.id} value={o.id}>{o.sku_code} ({o.label})</option>)}
                  </select>
                  <input type="number" min={0} step={1} inputMode="numeric" placeholder="jumlah"
                         value={r.qty} onChange={e => setRow(i, { qty: e.target.value })} />
                  {rows.length > 1 && <button onClick={() => setRows(rs => rs.filter((_, j) => j !== i))}>✕</button>}
                </div>
              ))}
              <div className="row-actions" style={{ margin: 0 }}>
                <button onClick={() => setRows(rs => [...rs, { skuId: '', qty: '' }])}>➕ Tambah ukuran</button>
                <button onClick={() => usedKg > 0 && setContainers(String(round3(usedKg / bulkKg)))} disabled={usedKg <= 0}>
                  Hitung wadah sesuai kg hasil
                </button>
              </div>

              <div className={over ? 'banner-error' : 'transfer-info'}>
                Hasil retail <strong>{usedKg} kg</strong> dari isi <strong>{capacity} kg</strong>
                {' '}({cNum || 0} × {bulkKg} kg)
                {over ? ' — melebihi isi wadah!' : ` → sisa/susut ${round3(capacity - usedKg)} kg`}
              </div>

              <label>
                Catatan (opsional)
                <input type="text" value={pNote} onChange={e => setPNote(e.target.value)} placeholder="contoh: Packing sesi siang" />
              </label>
              <button className="btn-primary" onClick={submitPecah} disabled={saving || over || usedKg <= 0}>
                {saving ? 'Menyimpan...' : '💾 Simpan'}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
