import { useCallback, useEffect, useState } from 'react';
import './App.css';
import ProductGrid from './components/ProductGrid';
import ResiInput   from './components/ResiInput';
import BarangMasuk from './components/BarangMasuk';
import Kelola      from './components/Kelola';
import Laporan     from './components/Laporan';
import {
  IconFileText, IconLayers, IconArrowDownTray, IconBarChart, IconSettings,
  IconUser, IconAlert, IconCheckCircle,
} from './components/Icons';
import { fetchProducts } from './lib/api';
import { getActor, setActor } from './lib/actor';

const TABS = [
  { id: 'resi',    label: 'Input Resi',      Icon: IconFileText },
  { id: 'stock',   label: 'Stock Opname',    Icon: IconLayers },
  { id: 'restock', label: 'Restock & Bulk',  Icon: IconArrowDownTray },
  { id: 'laporan', label: 'Laporan & Rekap', Icon: IconBarChart },
  { id: 'kelola',  label: 'Kelola',          Icon: IconSettings },
];

export default function App() {
  const [products, setProducts] = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [errMsg,   setErrMsg]   = useState('');
  const [tab,      setTab]      = useState('resi');
  const [reportSub, setReportSub] = useState('image');
  const [recapDate, setRecapDate] = useState(null);
  const [actor,    setActorState] = useState(getActor() ?? '');

  const refresh = useCallback(async () => {
    setErrMsg('');
    try {
      setProducts(await fetchProducts());
    } catch (e) {
      setErrMsg('Gagal koneksi ke database. Cek .env dan pastikan sql/patch-v9.sql sudah dijalankan di Supabase. (' + e.message + ')');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const chemCount   = products.filter(p => (p.kind ?? 'chemical') === 'chemical').length;
  const packSkus    = products.filter(p => p.kind === 'bottle' || p.kind === 'supply').reduce((s, p) => s + p.skus.length, 0);
  const allSkus     = products.flatMap(p => p.skus.map(s => ({ ...s, kind: p.kind })));
  const emptyCount  = allSkus.filter(s => !s.is_bulk && Number(s.qty ?? 0) === 0).length;
  const reviewCount = allSkus.filter(s => s.needs_review).length;

  const openRecapForDate = dateStr => {
    setRecapDate(dateStr || null);
    setReportSub('image');
    setTab('laporan');
  };

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-left">
          <div className="brand-mark">AMS</div>
          <div>
            <h1>AMS Kimia</h1>
            <p className="subtitle">Stock Opname &amp; Rekap Penjualan · Divisi Online</p>
          </div>
        </div>

        <div className="header-right">
          <div className="actor-box">
            <IconUser size={15} className="actor-ico" />
            <input
              className="actor-input"
              type="text"
              value={actor}
              onChange={e => { setActorState(e.target.value); setActor(e.target.value); }}
              placeholder="Nama operator"
              title="Nama ini dicatat di Riwayat setiap kali mengubah stok"
            />
          </div>

          <div className="header-stats">
            <div className="stat-chip">
              <span className="stat-num">{chemCount}</span>
              <span className="stat-lbl">Kimia</span>
            </div>
            <div className="stat-chip">
              <span className="stat-num">{packSkus}</span>
              <span className="stat-lbl">Kemasan/Pack</span>
            </div>
            {reviewCount > 0 && (
              <button
                type="button"
                className="stat-chip review"
                onClick={() => setTab('stock')}
                title="Ada SKU baru yang dibuat otomatis dari resi dan perlu dicek ulang"
              >
                <span className="stat-num">{reviewCount}</span>
                <span className="stat-lbl">Perlu Cek</span>
              </button>
            )}
            {emptyCount > 0 && (
              <div className="stat-chip warn">
                <span className="stat-num">{emptyCount}</span>
                <span className="stat-lbl">Kosong</span>
              </div>
            )}
          </div>
        </div>
      </header>

      <nav className="tab-nav" aria-label="Navigasi utama">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className={`tab-btn ${tab === id ? 'active' : ''}`}
            onClick={() => setTab(id)}
          >
            <Icon size={16} />
            <span className="tab-label">{label}</span>
          </button>
        ))}
      </nav>

      {errMsg && (
        <div className="banner-error" style={{ margin: '14px 24px 0' }}>
          <IconAlert size={16} />
          <span>{errMsg}</span>
        </div>
      )}

      <main>
        {tab === 'resi'    && <ResiInput products={products} onRefresh={refresh} onOpenRecap={openRecapForDate} />}
        {tab === 'stock'   && <ProductGrid products={products} loading={loading} onRefresh={refresh} />}
        {tab === 'restock' && <BarangMasuk products={products} onRefresh={refresh} />}
        {tab === 'laporan' && (
          <Laporan
            products={products}
            initialSub={reportSub}
            initialDate={recapDate}
            onSubChange={setReportSub}
          />
        )}
        {tab === 'kelola'  && <Kelola products={products} onRefresh={refresh} />}
      </main>
    </div>
  );
}
