import { useEffect, useState } from 'react';
import { fetchProducts, saveSnapshot, listSnapshots, fetchSnapshot, fetchSalesMovements } from '../lib/api';
import {
  localDateStr, formatDateID, stockFileName, salesFileName,
  stockRowsFromProducts, buildStockSheets, buildSalesSheets, buildWaGuide,
  makeWorkbookBlob, downloadBlob, shareBlob, canShareFiles,
} from '../lib/report';

// Bagikan lewat share sheet HP (WhatsApp dll.); kalau tidak didukung → unduh biasa
async function deliver(blob, name, share) {
  if (share) {
    try { if (await shareBlob(blob, name)) return; }
    catch (e) { if (e?.name === 'AbortError') return; }
  }
  downloadBlob(blob, name);
}

export default function Laporan() {
  const [source, setSource] = useState('live');
  const [snaps, setSnaps]   = useState([]);
  const [month, setMonth]   = useState(localDateStr().slice(0, 7));
  const [busy, setBusy]     = useState('');
  const [msg, setMsg]       = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [guide, setGuide] = useState('');
  const canShare = canShareFiles();

  const loadSnaps = () =>
    listSnapshots().then(setSnaps).catch(e =>
      setMsg({ type: 'err', text: 'Gagal memuat daftar snapshot: ' + e.message + ' — sudah menjalankan patch-v4.sql?' }));
  useEffect(() => { loadSnaps(); }, []);

  const doStock = async share => {
    setBusy('stock'); setMsg(null);
    try {
      let rows, dateStr;
      if (source === 'live') {
        rows = stockRowsFromProducts(await fetchProducts());
        dateStr = localDateStr();
      } else {
        rows = await fetchSnapshot(source);
        dateStr = source;
      }
      const { sheets, meta } = buildStockSheets(rows, dateStr);
      await deliver(await makeWorkbookBlob(sheets), stockFileName(dateStr), share);
      setMsg({ type: 'ok', text: `✅ ${stockFileName(dateStr)} siap (${meta.products} produk${meta.bottles ? `, ${meta.bottles} SKU kemasan` : ''}${meta.supplies ? `, ${meta.supplies} SKU packing` : ''}).` });
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal membuat file: ' + e.message });
    } finally { setBusy(''); }
  };

  const doSnapshot = async () => {
    const d = localDateStr();
    if (snaps.some(s => s.snapshot_date === d) &&
        !window.confirm(`Snapshot ${formatDateID(d)} sudah ada. Timpa dengan stok sekarang?`)) return;
    setBusy('snap'); setMsg(null);
    try {
      const n = await saveSnapshot(d, stockRowsFromProducts(await fetchProducts()));
      await loadSnaps();
      setMsg({ type: 'ok', text: `✅ Snapshot ${formatDateID(d)} tersimpan (${n} SKU).` });
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal menyimpan snapshot: ' + e.message });
    } finally { setBusy(''); }
  };

  const doSales = async share => {
    setBusy('sales'); setMsg(null); setWarnings([]);
    try {
      const [y, m] = month.split('-').map(Number);
      if (!y || !m) throw new Error('Pilih bulan dulu.');
      const moves = await fetchSalesMovements(new Date(y, m - 1, 1).toISOString(), new Date(y, m, 1).toISOString());
      const built = buildSalesSheets(moves, y, m);
      await deliver(await makeWorkbookBlob(built.sheets), salesFileName(y, m), share);
      setWarnings(built.warnings);
      setMsg({
        type: 'ok',
        text: `✅ ${salesFileName(y, m)} siap — ${built.meta.transactions} transaksi, total ${built.meta.totalKg.toLocaleString('id-ID')} KG` +
              (built.meta.extras.length ? `, produk tambahan: ${built.meta.extras.join(', ')}` : '') + '.',
      });
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal membuat file: ' + e.message });
    } finally { setBusy(''); }
  };

  const doGuide = async () => {
    setBusy('guide'); setMsg(null);
    try {
      const text = buildWaGuide(await fetchProducts());
      setGuide(text);
      try {
        await navigator.clipboard.writeText(text);
        setMsg({ type: 'ok', text: '✅ Panduan tersalin. Tempel di grup WA lalu pin.' });
      } catch {
        setMsg({ type: 'ok', text: 'Panduan siap — salin manual dari kotak di bawah.' });
      }
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal membuat panduan: ' + e.message });
    } finally { setBusy(''); }
  };

  const today = localDateStr();

  return (
    <div className="report-wrap">
      {msg && <div className={msg.type === 'ok' ? 'banner-success' : 'banner-error'}>{msg.text}</div>}
      {warnings.map((w, i) => <div key={i} className="banner-error">⚠️ {w}</div>)}

      <div className="panel">
        <h2>📦 Rekap Stock Harian</h2>
        <p className="hint-text">Format sama dengan template “Rekap Stock Opname”. Kemasan (botol/toples) dan perlengkapan packing ikut sebagai sheet tambahan.</p>
        <label>
          Sumber data
          <select value={source} onChange={e => setSource(e.target.value)}>
            <option value="live">Stok sekarang (live) — {formatDateID(today)}</option>
            {snaps.map(s => (
              <option key={s.snapshot_date} value={s.snapshot_date}>
                Snapshot {formatDateID(s.snapshot_date)}{s.saved_by ? ` · ${s.saved_by}` : ''}
              </option>
            ))}
          </select>
        </label>
        <div className="row-actions">
          <button className="btn-primary" onClick={() => doStock(false)} disabled={!!busy}>
            {busy === 'stock' ? 'Membuat file...' : '📥 Unduh Excel'}
          </button>
          {canShare && <button onClick={() => doStock(true)} disabled={!!busy}>📤 Bagikan (WA)</button>}
          <button onClick={doSnapshot} disabled={!!busy}>
            {busy === 'snap' ? 'Menyimpan...' : '💾 Simpan snapshot hari ini'}
          </button>
        </div>
        <p className="hint-text" style={{ margin: 0 }}>
          Snapshot = “foto” stok pada tanggal itu, supaya rekap tanggal lama bisa diunduh lagi. Simpan di akhir sesi opname;
          menyimpan ulang di hari yang sama akan menimpa.
        </p>
      </div>

      <div className="panel">
        <h2>💰 Actual Sales Bulanan</h2>
        <p className="hint-text">Format sama dengan template “Actual Sales”: 1 sheet per minggu + REKAP SEMUA.</p>
        <label>
          Bulan
          <input type="month" value={month} onChange={e => setMonth(e.target.value)} />
        </label>
        <div className="row-actions">
          <button className="btn-primary" onClick={() => doSales(false)} disabled={!!busy}>
            {busy === 'sales' ? 'Menghitung...' : '📥 Unduh Excel'}
          </button>
          {canShare && <button onClick={() => doSales(true)} disabled={!!busy}>📤 Bagikan (WA)</button>}
        </div>
        <ul className="note-list">
          <li>Dihitung dari transaksi <b>keluar</b> di Input Resi. Transfer bulk→retail dan koreksi manual tidak dihitung.</li>
          <li>Qty × ukuran SKU = KG (4 × 250g = 1 KG). SKU bulk <code>-BULK35KG</code> = 35 KG per wadah (qty = jumlah wadah).</li>
          <li>Tanggal mengikuti header WhatsApp (<code>[7/1, 1:41 PM]</code>), bukan jam saat disimpan.</li>
          <li>Produk di luar daftar template otomatis ditambahkan sebagai baris baru di bawah.</li>
        </ul>
      </div>

      <div className="panel">
        <h2>📲 Panduan Caption untuk Karyawan (WA)</h2>
        <p className="hint-text">Teks siap tempel ke grup WA: aturan caption + daftar SKU terbaru langsung dari database.</p>
        <div className="row-actions">
          <button className="btn-primary" onClick={doGuide} disabled={!!busy}>
            {busy === 'guide' ? 'Membuat...' : '📋 Buat & salin panduan'}
          </button>
        </div>
        {guide && <textarea readOnly rows={12} value={guide} onFocus={e => e.target.select()} />}
      </div>
    </div>
  );
}
