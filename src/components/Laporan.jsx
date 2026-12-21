import { useEffect, useState } from 'react';
import {
  fetchProducts, saveSnapshot, listSnapshots, fetchSnapshot,
  fetchSnapshotsRange, fetchSalesMovements, fetchMovementsRange,
} from '../lib/api';
import {
  localDateStr, formatDateID, stockFileName, stockRangeFileName, salesFileName,
  stockRowsFromProducts, buildStockSheets, buildMultiDayStockSheets, buildSalesSheets,
  makeWorkbookBlob, downloadBlob, shareBlob, canShareFiles,
} from '../lib/report';
import GambarRekap from './GambarRekap';
import Riwayat from './Riwayat';
import {
  IconImage, IconSpreadsheet, IconBarChart, IconHistory,
  IconDownload, IconShare, IconDatabase, IconCheckCircle, IconAlert,
} from './Icons';

async function deliver(blob, name, share) {
  if (share) {
    try { if (await shareBlob(blob, name)) return; }
    catch (e) { if (e?.name === 'AbortError') return; }
  }
  downloadBlob(blob, name);
}

const SUBTABS = [
  { id: 'image',   label: 'Gambar Rekap (PNG)',  Icon: IconImage },
  { id: 'opname',  label: 'Excel Stock Opname',  Icon: IconSpreadsheet },
  { id: 'sales',   label: 'Excel Actual Sales',  Icon: IconBarChart },
  { id: 'riwayat', label: 'Riwayat Mutasi',      Icon: IconHistory },
];

export default function Laporan({ initialSub = 'image', initialDate = null, onSubChange }) {
  const [sub, setSub] = useState(initialSub);
  const [source, setSource] = useState('live');
  const [snaps, setSnaps]   = useState([]);
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo]     = useState('');
  const [month, setMonth]   = useState(localDateStr().slice(0, 7));
  const [busy, setBusy]     = useState('');
  const [msg, setMsg]       = useState(null);
  const [warnings, setWarnings] = useState([]);
  const canShare = canShareFiles();

  useEffect(() => {
    setSub(initialSub);
  }, [initialSub]);

  const switchSub = id => {
    setSub(id);
    setMsg(null);
    setWarnings([]);
    if (onSubChange) onSubChange(id);
  };

  const loadSnaps = () =>
    listSnapshots().then(list => {
      setSnaps(list);
      if (list.length && !rangeTo) {
        setRangeTo(list[0].snapshot_date);
        setRangeFrom(list[Math.min(list.length - 1, 10)].snapshot_date);
      }
    }).catch(e =>
      setMsg({ type: 'err', text: 'Gagal memuat daftar snapshot: ' + e.message }));

  useEffect(() => { loadSnaps(); }, []);

  const fetchDayMoves = async dateStr => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const fromISO = new Date(y, m - 1, d, 0, 0, 0).toISOString();
    const toISO   = new Date(y, m - 1, d + 1, 0, 0, 0).toISOString();
    return fetchMovementsRange(fromISO, toISO);
  };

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
      const moves = await fetchDayMoves(dateStr).catch(() => []);
      const { sheets, meta } = buildStockSheets(rows, dateStr, moves);
      await deliver(await makeWorkbookBlob(sheets), stockFileName(dateStr), share);
      setMsg({
        type: 'ok',
        text: `${stockFileName(dateStr)} siap (${meta.products} produk kimia, ${meta.mutations} baris catatan mutasi harian).`,
      });
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal membuat file: ' + e.message });
    } finally { setBusy(''); }
  };

  const doStockRange = async share => {
    if (!rangeFrom || !rangeTo || rangeFrom > rangeTo) {
      setMsg({ type: 'err', text: 'Pilih rentang tanggal snapshot yang valid (Dari <= Sampai).' });
      return;
    }
    setBusy('range'); setMsg(null);
    try {
      const snapRows = await fetchSnapshotsRange(rangeFrom, rangeTo);
      if (!snapRows.length) throw new Error('Tidak ada snapshot tersimpan dalam rentang tanggal tersebut.');

      const [y1, m1, d1] = rangeFrom.split('-').map(Number);
      const [y2, m2, d2] = rangeTo.split('-').map(Number);
      const allMoves = await fetchMovementsRange(
        new Date(y1, m1 - 1, d1, 0, 0, 0).toISOString(),
        new Date(y2, m2 - 1, d2 + 1, 0, 0, 0).toISOString()
      ).catch(() => []);

      const movesByDate = new Map();
      for (const mv of allMoves) {
        const ds = localDateStr(new Date(mv.created_at));
        if (!movesByDate.has(ds)) movesByDate.set(ds, []);
        movesByDate.get(ds).push(mv);
      }

      const entries = snapRows.map(s => ({
        dateStr: s.snapshot_date,
        rows: s.data,
        movements: movesByDate.get(s.snapshot_date) ?? [],
      }));

      const { sheets, meta } = buildMultiDayStockSheets(entries);
      const fname = stockRangeFileName(rangeFrom, rangeTo);
      await deliver(await makeWorkbookBlob(sheets), fname, share);
      setMsg({ type: 'ok', text: `${fname} berhasil dibuat (${meta.days} sheet harian).` });
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal membuat workbook multi-hari: ' + e.message });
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
      setMsg({ type: 'ok', text: `Snapshot ${formatDateID(d)} tersimpan (${n} SKU).` });
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal menyimpan snapshot: ' + e.message });
    } finally { setBusy(''); }
  };

  const doSales = async share => {
    setBusy('sales'); setMsg(null); setWarnings([]);
    try {
      const [y, m] = month.split('-').map(Number);
      if (!y || !m) throw new Error('Pilih bulan terlebih dahulu.');

      const curFrom  = new Date(y, m - 1, 1).toISOString();
      const curTo    = new Date(y, m, 1).toISOString();
      const prevFrom = new Date(y, m - 2, 1).toISOString();

      const [moves, prevMoves] = await Promise.all([
        fetchSalesMovements(curFrom, curTo),
        fetchSalesMovements(prevFrom, curFrom).catch(() => []),
      ]);

      const built = buildSalesSheets(moves, y, m, prevMoves);
      await deliver(await makeWorkbookBlob(built.sheets), salesFileName(y, m), share);
      setWarnings(built.warnings);
      setMsg({
        type: 'ok',
        text: `${salesFileName(y, m)} siap — ${built.meta.transactions} transaksi, total ${built.meta.totalKg.toLocaleString('id-ID')} KG` +
              (built.meta.extras.length ? ` (produk tambahan: ${built.meta.extras.join(', ')})` : '') + '.',
      });
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal membuat laporan sales: ' + e.message });
    } finally { setBusy(''); }
  };

  const today = localDateStr();

  return (
    <div className="report-wrap">
      <div className="mode-toggle" style={{ flexWrap: 'wrap' }}>
        {SUBTABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className={sub === id ? 'active' : ''}
            onClick={() => switchSub(id)}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>

      {msg && sub !== 'image' && sub !== 'riwayat' && (
        <div className={msg.type === 'ok' ? 'banner-success' : 'banner-error'}>
          {msg.type === 'ok' ? <IconCheckCircle size={16} /> : <IconAlert size={16} />}
          <span>{msg.text}</span>
        </div>
      )}
      {warnings.map((w, i) => (
        <div key={i} className="banner-warn"><IconAlert size={15} /><span>{w}</span></div>
      ))}

      {sub === 'image' && <GambarRekap initialDate={initialDate} />}

      {sub === 'opname' && (
        <>
          <div className="panel">
            <h2><IconSpreadsheet size={18} /> Excel Rekap Stock Opname Harian</h2>
            <p className="hint-text">
              Format selaras template resmi AMS Kimia: 5 kartu KPI ringkasan, 7 kolom eceran (100g - 20kg), Stok Bulk (KG), Grand Total, dan Catatan Mutasi Harian otomatis.
            </p>
            <label>
              Sumber Data (1 Hari)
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
              <button type="button" className="btn-primary" onClick={() => doStock(false)} disabled={!!busy}>
                <IconDownload size={15} /> {busy === 'stock' ? 'Membuat file...' : 'Unduh Excel (1 Hari)'}
              </button>
              {canShare && (
                <button type="button" onClick={() => doStock(true)} disabled={!!busy}>
                  <IconShare size={15} /> Bagikan (WA)
                </button>
              )}
              <button type="button" onClick={doSnapshot} disabled={!!busy}>
                <IconDatabase size={15} /> {busy === 'snap' ? 'Menyimpan...' : 'Simpan Snapshot Hari Ini'}
              </button>
            </div>
            <p className="hint-text" style={{ margin: 0 }}>
              Simpan snapshot di akhir hari kerja agar rekap tanggal tersebut dapat diunduh ulang maupun digabung menjadi workbook multi-hari.
            </p>
          </div>

          <div className="panel">
            <h2><IconSpreadsheet size={18} /> Export Multi-Hari (Rentang Snapshot)</h2>
            <p className="hint-text">
              Gabungkan beberapa snapshot harian menjadi 1 file Excel berisi banyak sheet per tanggal (contoh: 1 Des - 11 Des).
            </p>
            {snaps.length === 0 ? (
              <p className="muted" style={{ textAlign: 'left', marginTop: 4 }}>
                Belum ada snapshot tersimpan. Klik "Simpan Snapshot Hari Ini" di atas untuk mulai merekam snapshot harian.
              </p>
            ) : (
              <>
                <div className="recap-controls">
                  <label>
                    Dari Tanggal
                    <input type="date" value={rangeFrom} onChange={e => setRangeFrom(e.target.value)} />
                  </label>
                  <label>
                    Sampai Tanggal
                    <input type="date" value={rangeTo} onChange={e => setRangeTo(e.target.value)} />
                  </label>
                </div>
                <div className="row-actions">
                  <button type="button" className="btn-primary" onClick={() => doStockRange(false)} disabled={!!busy}>
                    <IconDownload size={15} /> {busy === 'range' ? 'Menggabungkan...' : 'Unduh Workbook Multi-Hari'}
                  </button>
                  {canShare && (
                    <button type="button" onClick={() => doStockRange(true)} disabled={!!busy}>
                      <IconShare size={15} /> Bagikan (WA)
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </>
      )}

      {sub === 'sales' && (
        <div className="panel">
          <h2><IconBarChart size={18} /> Excel Actual Sales Bulanan</h2>
          <p className="hint-text">
            Format selaras template resmi: sheet Minggu 1 s.d. Minggu 5 (termasuk KPI Resi Harian &amp; YTD perbandingan bulan lalu) + sheet REKAP SEMUA dengan Kontribusi %.
          </p>
          <label>
            Bulan Laporan
            <input type="month" value={month} onChange={e => setMonth(e.target.value)} />
          </label>
          <div className="row-actions">
            <button type="button" className="btn-primary" onClick={() => doSales(false)} disabled={!!busy}>
              <IconDownload size={15} /> {busy === 'sales' ? 'Menghitung...' : 'Unduh Excel Actual Sales'}
            </button>
            {canShare && (
              <button type="button" onClick={() => doSales(true)} disabled={!!busy}>
                <IconShare size={15} /> Bagikan (WA)
              </button>
            )}
          </div>
          <ul className="note-list">
            <li>Menghitung seluruh transaksi <b>keluar</b> dari Input Resi (retail maupun bulk). Transfer pecah bulk dan koreksi manual dilewati.</li>
            <li>Konversi otomatis ke KG: retail sesuai ukuran SKU (mis. 10 x 20g = 0,20 KG), bulk sesuai berat wadah di <b>Kelola -&gt; Berat Bulk</b>.</li>
            <li>Kolom YTD bulan sebelumnya otomatis mengambil data transaksi bulan sebelumnya dari database.</li>
            <li>Tanggal mengikuti timestamp header WhatsApp, bukan jam saat data disimpan.</li>
          </ul>
        </div>
      )}

      {sub === 'riwayat' && <Riwayat />}
    </div>
  );
}
