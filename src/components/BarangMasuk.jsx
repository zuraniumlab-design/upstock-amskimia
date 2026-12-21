import { useMemo, useState } from 'react';
import { addBarangMasuk, splitBulk } from '../lib/api';
import { parseBulk, bulkWeight, skuToKg, planBulkSplit, round3 } from '../lib/sku';
import {
  IconArrowDownTray, IconSplit, IconSave, IconPlus, IconX,
  IconCheckCircle, IconAlert,
} from './Icons';

export default function BarangMasuk({ products, onRefresh }) {
  const [mode, setMode]     = useState('beli'); // 'beli' | 'pecah'
  const [msg, setMsg]       = useState(null);
  const [saving, setSaving] = useState(false);

  const [selectedId, setSelectedId] = useState('');
  const [qty, setQty]   = useState('');
  const [note, setNote] = useState('');

  const [bulkId, setBulkId] = useState('');
  const [rows, setRows]     = useState([{ skuId: '', qty: '' }]);
  const [loss, setLoss]     = useState('');
  const [pNote, setPNote]   = useState('');

  const allSkus = useMemo(() =>
    products.flatMap(p => p.skus.map(s => {
      const open = Number(s.open_kg ?? 0);
      const w = bulkWeight(s);
      const bulkTag = parseBulk(s) ? (w ? ` · ${w} kg/wadah` : ' · berat belum diisi') : '';
      return {
        ...s, productId: p.id, productName: p.name,
        display: `${p.name} — ${s.sku_code} (${s.label}${bulkTag}) · stok: ${Number(s.qty ?? 0)}${open > 0 ? ` + ${open} kg terbuka` : ''}`,
      };
    })), [products]);

  const bulkSkus = allSkus.filter(s => !!parseBulk(s));
  const selected = allSkus.find(s => String(s.id) === String(selectedId));
  const selectedIsBulk = selected ? !!parseBulk(selected) : false;

  const bulk   = allSkus.find(s => String(s.id) === String(bulkId));
  const bulkKg = bulk ? bulkWeight(bulk) : null;
  const retailOptions = bulk
    ? allSkus
        .filter(s => s.productId === bulk.productId && !parseBulk(s) && skuToKg(s.sku_code) !== null)
        .sort((a, b) => skuToKg(a.sku_code) - skuToKg(b.sku_code))
    : [];

  let preview = null;
  if (bulk && bulkKg) {
    const items = rows
      .filter(r => r.skuId && Number(r.qty) > 0)
      .map(r => {
        const o = retailOptions.find(x => String(x.id) === String(r.skuId));
        return o ? { skuId: o.id, sku_code: o.sku_code, product_id: o.productId, qty: r.qty } : null;
      })
      .filter(Boolean);
    if (items.length) {
      try {
        preview = { ok: true, plan: planBulkSplit({
          bulk: {
            sku_code: bulk.sku_code, qty: bulk.qty, open_kg: bulk.open_kg,
            bulk_kg: bulk.bulk_kg, is_bulk: bulk.is_bulk, product_id: bulk.productId,
          },
          items, lossKg: Number(loss) || 0,
        }) };
      } catch (e) { preview = { ok: false, error: e.message }; }
    }
  }

  const fail = text => setMsg({ type: 'err', text });
  const setRow = (i, patch) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submitBeli = async () => {
    const n = Number(qty);
    if (!selected) return fail('Pilih SKU terlebih dahulu.');
    if (!(n > 0)) return fail('Isi jumlah qty terlebih dahulu.');
    if (!Number.isInteger(n)) return fail('Qty harus angka bulat.');
    setSaving(true); setMsg(null);
    try {
      await addBarangMasuk({ skuId: selected.id, qty: n, note: note || `Restock / Pembelian baru: ${selected.sku_code}` });
      await onRefresh();
      setMsg({ type: 'ok', text: `Stok ${selected.sku_code} berhasil ditambah ${n}${selectedIsBulk ? ' wadah' : ''}.` });
      setQty(''); setNote(''); setSelectedId('');
    } catch (e) { fail('Gagal menyimpan: ' + e.message); }
    finally { setSaving(false); }
  };

  const submitPecah = async () => {
    if (!bulk) return fail('Pilih SKU bulk terlebih dahulu.');
    setSaving(true); setMsg(null);
    try {
      const items = rows.filter(r => r.skuId && Number(r.qty) > 0)
        .map(r => ({ skuId: Number(r.skuId), qty: Number(r.qty) }));
      const plan = await splitBulk({ bulkSkuId: bulk.id, items, lossKg: Number(loss) || 0, note: pNote });
      await onRefresh();
      setMsg({
        type: 'ok',
        text: `${plan.consumedKg} kg berhasil dikemas ke retail. Sisa bulk: ${plan.newSealed} wadah utuh + ${plan.newOpenKg} kg terbuka (total ${plan.totalAfter} kg).`,
      });
      setRows([{ skuId: '', qty: '' }]); setLoss(''); setPNote('');
    } catch (e) { fail(e.message); }
    finally { setSaving(false); }
  };

  return (
    <div className="panel">
      <h2><IconArrowDownTray size={18} /> Restock &amp; Pecah Bulk</h2>
      <p className="hint-text">Catat pembelian masuk (kimia, kemasan, packing) atau pecah stok bulk menjadi kemasan eceran. Tercatat otomatis di Gambar Rekap &amp; Excel.</p>

      <div className="mode-toggle">
        <button type="button" className={mode === 'beli' ? 'active' : ''} onClick={() => { setMode('beli'); setMsg(null); }}>
          <IconArrowDownTray size={15} /> Pembelian / Restock
        </button>
        <button type="button" className={mode === 'pecah' ? 'active' : ''} onClick={() => { setMode('pecah'); setMsg(null); }}>
          <IconSplit size={15} /> Pecah Bulk ke Retail
        </button>
      </div>

      {msg && (
        <div className={msg.type === 'ok' ? 'banner-success' : 'banner-error'}>
          {msg.type === 'ok' ? <IconCheckCircle size={16} /> : <IconAlert size={16} />}
          <span>{msg.text}</span>
        </div>
      )}

      {mode === 'beli' ? (
        <div className="form-grid">
          <label>
            SKU yang ditambah
            <select value={selectedId} onChange={e => setSelectedId(e.target.value)}>
              <option value="">-- Pilih SKU --</option>
              {allSkus.map(s => <option key={s.id} value={s.id}>{s.display}</option>)}
            </select>
          </label>
          <label>
            {selectedIsBulk ? 'Jumlah WADAH UTUH yang masuk (pail/drum/sak, bukan kg)' : 'Jumlah masuk'}
            <input type="number" min={0} step={1} inputMode="numeric" value={qty}
                   onChange={e => setQty(e.target.value)} placeholder="Contoh: 10" />
          </label>
          <label>
            Catatan (opsional)
            <input type="text" value={note} onChange={e => setNote(e.target.value)} placeholder="Contoh: Restock 2 pail dari supplier" />
          </label>
          <div>
            <button type="button" className="btn-primary" onClick={submitBeli} disabled={saving}>
              <IconSave size={15} /> {saving ? 'Menyimpan...' : 'Simpan Restock'}
            </button>
          </div>
        </div>
      ) : (
        <div className="form-grid">
          <div className="transfer-info">
            <p>Isi <strong>hasil kemasan retailnya</strong>. Sistem mengambil kg dari <strong>sisa terbuka</strong> terlebih dahulu; jika kurang, sistem membuka wadah utuh dan mencatat sisanya sebagai sisa terbuka.</p>
          </div>

          <label>
            SKU bulk yang dipecah
            <select value={bulkId} onChange={e => { setBulkId(e.target.value); setRows([{ skuId: '', qty: '' }]); }}>
              <option value="">-- Pilih SKU bulk --</option>
              {bulkSkus.map(s => <option key={s.id} value={s.id}>{s.display}</option>)}
            </select>
          </label>

          {bulk && !bulkKg && (
            <div className="banner-error">
              <IconAlert size={16} />
              <span>Berat wadah SKU ini belum diisi. Atur terlebih dahulu di Kelola -&gt; Berat Bulk.</span>
            </div>
          )}

          {bulk && bulkKg && (
            <>
              <div className="transfer-info">
                Stok saat ini: <strong>{Number(bulk.qty)} wadah utuh</strong> x {bulkKg} kg
                {' '}+ <strong>sisa terbuka {Number(bulk.open_kg ?? 0)} kg</strong>
                {' '}= <strong>{round3(Number(bulk.qty) * bulkKg + Number(bulk.open_kg ?? 0))} kg</strong>
              </div>

              <div className="field-caption">Hasil kemasan retail:</div>
              {rows.map((r, i) => (
                <div key={i} className="split-row">
                  <select value={r.skuId} onChange={e => setRow(i, { skuId: e.target.value })}>
                    <option value="">-- Pilih ukuran retail --</option>
                    {retailOptions.map(o => <option key={o.id} value={o.id}>{o.sku_code} ({o.label})</option>)}
                  </select>
                  <input type="number" min={0} step={1} inputMode="numeric" placeholder="Jumlah pcs"
                         value={r.qty} onChange={e => setRow(i, { qty: e.target.value })} />
                  {rows.length > 1 && (
                    <button type="button" className="btn-icon" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))} aria-label="Hapus baris">
                      <IconX size={15} />
                    </button>
                  )}
                </div>
              ))}

              <div className="row-actions" style={{ margin: 0 }}>
                <button type="button" onClick={() => setRows(rs => [...rs, { skuId: '', qty: '' }])}>
                  <IconPlus size={14} /> Tambah Ukuran
                </button>
              </div>

              <label>
                Susut / terbuang (kg) — opsional, isi hanya jika ada selisih timbang/tumpah
                <input type="number" min={0} step="any" value={loss} onChange={e => setLoss(e.target.value)} placeholder="0" />
              </label>

              {preview?.ok && (
                <div className="transfer-info">
                  Dikemas <strong>{preview.plan.usedKg} kg</strong>
                  {preview.plan.lossKg > 0 && <> + susut {preview.plan.lossKg} kg</>}
                  {' '}— membuka <strong>{preview.plan.openedContainers} wadah utuh</strong>.<br />
                  Setelah disimpan: <strong>{preview.plan.newSealed} wadah utuh</strong> + <strong>sisa terbuka {preview.plan.newOpenKg} kg</strong>
                  {' '}(total {preview.plan.totalAfter} kg).
                </div>
              )}
              {preview && !preview.ok && (
                <div className="banner-error"><IconAlert size={16} /><span>{preview.error}</span></div>
              )}

              <label>
                Catatan (opsional)
                <input type="text" value={pNote} onChange={e => setPNote(e.target.value)} placeholder="Contoh: Packing sesi siang" />
              </label>

              <div>
                <button type="button" className="btn-primary" onClick={submitPecah} disabled={saving || !preview?.ok}>
                  <IconSave size={15} /> {saving ? 'Menyimpan...' : 'Simpan Pecah Bulk'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
