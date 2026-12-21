import { useEffect, useState } from 'react';
import { fetchMovements } from '../lib/api';
import { IconHistory, IconRefresh, IconSearch, IconAlert } from './Icons';

const FILTERS = [
  ['all', 'Semua Tipe'],
  ['out', 'Keluar (Penjualan / Pecah)'],
  ['in', 'Masuk (Restock)'],
  ['adjust', 'Koreksi Manual'],
];

function change(l) {
  if (l.qty_before != null && l.qty_after != null) return Number(l.qty_after) - Number(l.qty_before);
  if (l.type === 'out') return -Number(l.qty);
  if (l.type === 'in') return Number(l.qty);
  return null;
}

const PILL = {
  out:    ['pill-out', 'Keluar'],
  in:     ['pill-in', 'Masuk'],
  adjust: ['pill-adjust', 'Koreksi'],
};

export default function Riwayat() {
  const [logs, setLogs]     = useState([]);
  const [busy, setBusy]     = useState(true);
  const [error, setError]   = useState('');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');

  const load = () => {
    setBusy(true); setError('');
    fetchMovements(200)
      .then(setLogs)
      .catch(e => setError(e.message))
      .finally(() => setBusy(false));
  };
  useEffect(() => { load(); }, []);

  const q = search.trim().toLowerCase();
  const displayed = logs
    .filter(l => filter === 'all' || l.type === filter)
    .filter(l => !q ||
      (l.skus?.sku_code ?? '').toLowerCase().includes(q) ||
      (l.skus?.products?.name ?? '').toLowerCase().includes(q) ||
      (l.actor ?? '').toLowerCase().includes(q) ||
      (l.note ?? '').toLowerCase().includes(q));

  const fmt = iso => new Date(iso).toLocaleString('id-ID', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });

  return (
    <div className="panel">
      <div className="panel-topbar">
        <h2><IconHistory size={18} /> Riwayat Pergerakan Stok</h2>
        <div className="row-actions" style={{ margin: 0 }}>
          <select value={filter} onChange={e => setFilter(e.target.value)} style={{ width: 'auto' }}>
            {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button type="button" onClick={load}><IconRefresh size={14} /> Refresh</button>
        </div>
      </div>

      <div className="search-wrap" style={{ marginBottom: 14 }}>
        <IconSearch size={15} className="search-ico" />
        <input
          className="search"
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Cari produk, kode SKU, operator, atau catatan..."
        />
      </div>

      {error && (
        <div className="banner-error"><IconAlert size={16} /><span>Gagal memuat riwayat: {error}</span></div>
      )}
      {busy && <p className="muted">Memuat riwayat...</p>}
      {!busy && !error && displayed.length === 0 && <p className="muted">Belum ada data riwayat.</p>}

      {!busy && displayed.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Produk</th>
                <th>SKU</th>
                <th style={{ textAlign: 'center' }}>Perubahan</th>
                <th style={{ textAlign: 'center' }}>Stok</th>
                <th>Tipe</th>
                <th>Operator</th>
                <th>Catatan</th>
              </tr>
            </thead>
            <tbody>
              {displayed.map(l => {
                const d = change(l);
                const [cls, label] = PILL[l.type] ?? ['', l.type];
                return (
                  <tr key={l.id}>
                    <td className="meta-cell">{fmt(l.created_at)}</td>
                    <td className="cell-strong">{l.skus?.products?.name ?? '-'}</td>
                    <td><code>{l.skus?.sku_code ?? '-'}</code></td>
                    <td className={`num-cell ${d == null ? '' : d < 0 ? 'delta-neg' : 'delta-pos'}`}>
                      {d == null ? l.qty : d > 0 ? `+${d}` : d}
                    </td>
                    <td className="meta-cell" style={{ textAlign: 'center' }}>
                      {l.qty_before != null && l.qty_after != null
                        ? `${Number(l.qty_before)} -> ${Number(l.qty_after)}` : '-'}
                    </td>
                    <td><span className={cls}>{label}</span></td>
                    <td className="meta-cell">{l.actor ?? '-'}</td>
                    <td className="note-cell">{l.note ?? '-'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted" style={{ marginTop: 10 }}>Menampilkan {displayed.length} entri terbaru (maks. 200).</p>
        </div>
      )}
    </div>
  );
}
