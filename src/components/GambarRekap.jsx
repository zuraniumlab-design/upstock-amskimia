import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchMovementsRange } from '../lib/api';
import { localDateStr, downloadBlob, canShareFiles } from '../lib/report';
import {
  buildDailyRecapData, renderDailyRecapCanvas, recapImageFileName,
  canvasToPngBlob, copyPngToClipboard, sharePngBlob,
} from '../lib/imageRecap';
import { formatKgFixed } from '../lib/sku';
import {
  IconImage, IconDownload, IconCopy, IconShare, IconRefresh,
  IconCheckCircle, IconAlert,
} from './Icons';

export default function GambarRekap({ initialDate }) {
  const [dateStr, setDateStr] = useState(initialDate || localDateStr());
  const [subtitle, setSubtitle] = useState('Divisi Online');
  const [showEmptyRestock, setShowEmptyRestock] = useState(false);
  const [recap, setRecap] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const canvasRef = useRef(null);
  const canShare = canShareFiles();

  useEffect(() => {
    if (initialDate) setDateStr(initialDate);
  }, [initialDate]);

  const loadData = useCallback(async targetDate => {
    if (!targetDate) return;
    setLoading(true);
    setMsg(null);
    try {
      const [y, m, d] = targetDate.split('-').map(Number);
      const fromISO = new Date(y, m - 1, d, 0, 0, 0).toISOString();
      const toISO   = new Date(y, m - 1, d + 1, 0, 0, 0).toISOString();
      const moves = await fetchMovementsRange(fromISO, toISO);
      setRecap(buildDailyRecapData(moves, targetDate));
    } catch (e) {
      setMsg({ type: 'err', text: 'Gagal memuat data mutasi tanggal ini: ' + e.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadData(dateStr); }, [dateStr, loadData]);

  useEffect(() => {
    if (!recap || !canvasRef.current) return;
    // Tunggu font siap agar rendering teks di canvas setajam mungkin
    const draw = () => {
      if (canvasRef.current) {
        renderDailyRecapCanvas(canvasRef.current, recap, {
          showEmptyRestock,
          subtitlePrefix: subtitle.trim() || 'Divisi Online',
        });
      }
    };
    draw();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(draw).catch(() => {});
    }
  }, [recap, showEmptyRestock, subtitle]);

  const handleDownload = async () => {
    if (!canvasRef.current || !recap) return;
    setBusy('dl'); setMsg(null);
    try {
      const blob = await canvasToPngBlob(canvasRef.current);
      downloadBlob(blob, recapImageFileName(recap.dateStr));
      setMsg({ type: 'ok', text: `Gambar ${recapImageFileName(recap.dateStr)} berhasil diunduh (PNG HD 1920px).` });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally { setBusy(''); }
  };

  const handleCopy = async () => {
    if (!canvasRef.current || !recap) return;
    setBusy('copy'); setMsg(null);
    try {
      const blob = await canvasToPngBlob(canvasRef.current);
      await copyPngToClipboard(blob);
      setMsg({ type: 'ok', text: 'Gambar PNG tersalin ke clipboard. Langsung paste (Ctrl+V) di WhatsApp Web.' });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally { setBusy(''); }
  };

  const handleShare = async () => {
    if (!canvasRef.current || !recap) return;
    setBusy('share'); setMsg(null);
    try {
      const blob = await canvasToPngBlob(canvasRef.current);
      const ok = await sharePngBlob(blob, recapImageFileName(recap.dateStr));
      if (!ok) {
        downloadBlob(blob, recapImageFileName(recap.dateStr));
        setMsg({ type: 'ok', text: 'Perangkat tidak mendukung share langsung — file PNG otomatis diunduh.' });
      }
    } catch (e) {
      if (e?.name !== 'AbortError') setMsg({ type: 'err', text: e.message });
    } finally { setBusy(''); }
  };

  return (
    <div className="panel">
      <div className="panel-topbar">
        <div>
          <h2><IconImage size={18} /> Generator Gambar Rekap Harian (PNG)</h2>
          <p className="hint-text" style={{ margin: '4px 0 0' }}>
            Render otomatis slide rekap penjualan aktual &amp; restock harian resolusi HD langsung dari data transaksi.
          </p>
        </div>
        <button type="button" onClick={() => loadData(dateStr)} disabled={loading}>
          <IconRefresh size={14} /> {loading ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      {msg && (
        <div className={msg.type === 'ok' ? 'banner-success' : 'banner-error'}>
          {msg.type === 'ok' ? <IconCheckCircle size={16} /> : <IconAlert size={16} />}
          <span>{msg.text}</span>
        </div>
      )}

      <div className="recap-controls">
        <label>
          Tanggal Rekap
          <input type="date" value={dateStr} onChange={e => setDateStr(e.target.value)} />
        </label>
        <label>
          Label Divisi (Subjudul)
          <input type="text" value={subtitle} onChange={e => setSubtitle(e.target.value)} placeholder="Divisi Online" />
        </label>
        <label className="check-label" style={{ alignSelf: 'end', paddingBottom: 10 }}>
          <input type="checkbox" checked={showEmptyRestock} onChange={e => setShowEmptyRestock(e.target.checked)} />
          Tampilkan tabel Restock walau kosong
        </label>
      </div>

      {recap && (
        <div className="kpi-strip">
          <div className="kpi-card">
            <span className="kpi-lbl">Total Resi / Transaksi</span>
            <span className="kpi-val">{recap.totalResi}</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-lbl">Penjualan Aktual</span>
            <span className="kpi-val accent-mint">{formatKgFixed(recap.totalSalesKg)} KG</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-lbl">Total Restock</span>
            <span className="kpi-val">{formatKgFixed(recap.totalRestockKg)} KG</span>
          </div>
        </div>
      )}

      <div className="row-actions">
        <button type="button" className="btn-primary" onClick={handleDownload} disabled={!recap || !!busy || loading}>
          <IconDownload size={15} /> {busy === 'dl' ? 'Memproses...' : 'Unduh Gambar PNG (HD)'}
        </button>
        <button type="button" onClick={handleCopy} disabled={!recap || !!busy || loading}>
          <IconCopy size={15} /> {busy === 'copy' ? 'Menyalin...' : 'Salin Gambar (Ctrl+V ke WA)'}
        </button>
        {canShare && (
          <button type="button" onClick={handleShare} disabled={!recap || !!busy || loading}>
            <IconShare size={15} /> Bagikan ke WA
          </button>
        )}
      </div>

      <div className="canvas-stage">
        {loading && <div className="canvas-overlay">Mengambil data mutasi...</div>}
        <canvas ref={canvasRef} className="recap-canvas" />
      </div>
    </div>
  );
}
