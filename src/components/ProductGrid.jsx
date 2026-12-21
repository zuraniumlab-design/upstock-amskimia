import { useMemo, useRef, useState } from 'react';
import { adjustQty, setOpenKg, markSkuReviewed, fetchMovementsRange } from '../lib/api';
import { downloadStockNow, localDateStr } from '../lib/report';
import { parseBulk, bulkWeight, round3 } from '../lib/sku';
import {
  IconFlask, IconPackage, IconBox, IconSearch, IconDownload,
  IconCheck, IconMinus, IconPlus, IconEdit,
} from './Icons';

const GRADE_COLOR = {
  IND: '#818cf8', FOOD: '#34d399', COS: '#f472b6',
  FEED: '#fb923c', AGRI: '#4ade80', BTL: '#22d3ee', PKG: '#fbbf24',
};

const CATEGORIES = [
  { id: 'chemical', label: 'Produk Kimia',            desc: 'Bahan kimia retail & bulk', Icon: IconFlask },
  { id: 'bottle',   label: 'Kemasan (Botol/Toples)',  desc: 'Jerigen, botol & toples',   Icon: IconPackage },
  { id: 'supply',   label: 'Perlengkapan Packing',    desc: 'Lakban & bubble wrap',      Icon: IconBox },
];

function skuToGrams(sku) {
  const skuCode = typeof sku === 'string' ? sku : sku?.sku_code;
  if (!skuCode) return 0;
  const bulk = parseBulk(sku);
  if (bulk) return 9_000_000 + (bulk.kg ?? 999_999);
  const m = skuCode.match(/(\d+(?:P\d+)?)(G|KG|ML|L)$/i);
  if (!m) return 0;
  const n = parseFloat(m[1].replace(/P/i, '.'));
  return ['KG', 'L'].includes(m[2].toUpperCase()) ? n * 1000 : n;
}

function bulkInfo(sku) {
  const b = parseBulk(sku);
  if (!b) return '';
  if (!b.kg) return ' · Berat wadah belum diisi';
  const total = round3(Number(sku.qty ?? 0) * b.kg + Number(sku.open_kg ?? 0));
  return ` · ${b.kg} kg/wadah · Total ${total.toLocaleString('id-ID')} kg`;
}

function QtyCell({ sku, onChange, busy }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const done = useRef(false);

  const start = () => {
    done.current = false;
    setDraft(String(sku.qty ?? 0));
    setEditing(true);
  };
  const commit = () => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const n = parseInt(draft, 10);
    if (!Number.isNaN(n) && n >= 0 && n !== Number(sku.qty ?? 0)) {
      onChange(sku.id, { newQty: n });
    }
  };
  const cancel = () => { done.current = true; setEditing(false); };

  if (editing) {
    return (
      <input
        className="qty-input-edit"
        type="number"
        inputMode="numeric"
        min={0}
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') cancel();
        }}
        autoFocus
      />
    );
  }

  const qty = Number(sku.qty ?? 0);
  return (
    <div className="qty-control">
      <button type="button" disabled={busy} onClick={() => onChange(sku.id, { delta: -1 })} aria-label="Kurangi 1">
        <IconMinus size={13} />
      </button>
      <span
        className={qty <= 0 ? 'qty-val zero' : 'qty-val'}
        title="Klik untuk ketik angka langsung"
        onClick={start}
      >
        {qty}
      </span>
      <button type="button" disabled={busy} onClick={() => onChange(sku.id, { delta: 1 })} aria-label="Tambah 1">
        <IconPlus size={13} />
      </button>
    </div>
  );
}

export default function ProductGrid({ products, loading, onRefresh }) {
  const [kind, setKind]         = useState('chemical');
  const [search, setSearch]     = useState('');
  const [grade, setGrade]       = useState('ALL');
  const [onlyReview, setOnlyReview] = useState(false);
  const [busyId, setBusyId]     = useState(null);
  const [exporting, setExporting] = useState(false);

  const isChemical = kind === 'chemical';
  const grades = ['ALL', 'IND', 'FOOD', 'COS', 'FEED', 'AGRI'];

  const countsByKind = useMemo(() => {
    const out = { chemical: { p: 0, s: 0 }, bottle: { p: 0, s: 0 }, supply: { p: 0, s: 0 } };
    for (const p of products) {
      const k = p.kind ?? 'chemical';
      if (!out[k]) out[k] = { p: 0, s: 0 };
      out[k].p++;
      out[k].s += (p.skus?.length ?? 0);
    }
    return out;
  }, [products]);

  const reviewCount = useMemo(
    () => products
      .filter(p => (p.kind ?? 'chemical') === kind)
      .flatMap(p => p.skus)
      .filter(s => s.needs_review).length,
    [products, kind]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter(p => (p.kind ?? 'chemical') === kind)
      .filter(p => !isChemical || grade === 'ALL' || p.grade === grade)
      .map(p => ({
        ...p,
        skus: [...p.skus]
          .sort((a, b) => skuToGrams(a) - skuToGrams(b) || a.sku_code.localeCompare(b.sku_code))
          .filter(s => !onlyReview || s.needs_review)
          .filter(s => !q || p.name.toLowerCase().includes(q) || s.sku_code.toLowerCase().includes(q)),
      }))
      .filter(p => (onlyReview ? p.skus.length > 0 : (!q || p.name.toLowerCase().includes(q) || p.skus.length > 0)));
  }, [products, search, grade, kind, isChemical, onlyReview]);

  const handleExport = async () => {
    setExporting(true);
    try {
      const today = localDateStr();
      const [y, m, d] = today.split('-').map(Number);
      const fromISO = new Date(y, m - 1, d, 0, 0, 0).toISOString();
      const toISO   = new Date(y, m - 1, d + 1, 0, 0, 0).toISOString();
      let moves = [];
      try { moves = await fetchMovementsRange(fromISO, toISO); } catch { /* tetap export walau mutasi gagal */ }
      await downloadStockNow(products, moves);
    } catch (e) {
      alert('Gagal export Excel: ' + e.message);
    } finally {
      setExporting(false);
    }
  };

  const handleOpen = async sku => {
    const v = window.prompt(
      `Sisa terbuka untuk ${sku.sku_code} (kg).\nIsi berat sisa pada wadah yang sudah dibuka:`,
      String(Number(sku.open_kg ?? 0)));
    if (v === null) return;
    const kg = Number(String(v).replace(',', '.'));
    if (!(kg >= 0)) { alert('Isi angka kg (0 atau lebih).'); return; }
    setBusyId(sku.id);
    try { await setOpenKg({ skuId: sku.id, kg }); }
    catch (e) { alert(e.message); }
    finally { await onRefresh(); setBusyId(null); }
  };

  const handleReviewOk = async sku => {
    setBusyId(sku.id);
    try { await markSkuReviewed(sku.id); }
    catch (e) { alert(e.message); }
    finally { await onRefresh(); setBusyId(null); }
  };

  const handleChange = async (skuId, opts) => {
    setBusyId(skuId);
    try {
      await adjustQty({ skuId, ...opts });
    } catch (e) {
      alert(e.message);
    } finally {
      await onRefresh();
      setBusyId(null);
    }
  };

  return (
    <section>
      {/* 3 Kategori Stok Menonjol (Kimia, Kemasan, Packing) */}
      <div className="cat-cards">
        {CATEGORIES.map(({ id, label, desc, Icon }) => {
          const c = countsByKind[id] ?? { p: 0, s: 0 };
          const active = kind === id;
          return (
            <button
              key={id}
              type="button"
              className={`cat-card ${active ? 'active' : ''}`}
              onClick={() => { setKind(id); setOnlyReview(false); }}
            >
              <div className="cat-card-ico"><Icon size={18} /></div>
              <div className="cat-card-body">
                <div className="cat-card-title">{label}</div>
                <div className="cat-card-desc">{desc}</div>
              </div>
              <div className="cat-card-count">
                <span className="cat-num">{c.s}</span>
                <span className="cat-unit">SKU</span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="toolbar">
        <div className="search-wrap">
          <IconSearch size={15} className="search-ico" />
          <input
            className="search"
            type="text"
            placeholder={isChemical ? 'Cari nama produk atau kode SKU...' : 'Cari item kemasan / packing atau kode SKU...'}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        {isChemical && (
          <div className="grade-tabs">
            {grades.map(g => (
              <button
                key={g}
                type="button"
                className={`gtab ${grade === g ? 'active' : ''}`}
                style={grade === g && g !== 'ALL' ? { borderColor: GRADE_COLOR[g], color: GRADE_COLOR[g] } : {}}
                onClick={() => setGrade(g)}
              >
                {g}
              </button>
            ))}
          </div>
        )}

        {reviewCount > 0 && (
          <button
            type="button"
            className={`gtab ${onlyReview ? 'active' : ''}`}
            style={{ borderColor: '#fbbf24', color: '#fbbf24' }}
            onClick={() => setOnlyReview(v => !v)}
            title="Tampilkan hanya SKU yang dibuat otomatis dari resi"
          >
            Perlu Cek ({reviewCount})
          </button>
        )}

        <button
          type="button"
          className="btn-print"
          onClick={handleExport}
          disabled={exporting}
          title="Unduh rekap stock opname hari ini (Excel)"
        >
          <IconDownload size={15} /> {exporting ? 'Membuat...' : 'Export Excel'}
        </button>
      </div>

      {loading && <p className="muted">Memuat data stok...</p>}
      {!loading && filtered.length === 0 && <p className="muted">Tidak ada data yang cocok.</p>}

      <div className="products-grid">
        {filtered.map(p => (
          <div key={p.id} className="product-card">
            <div className="card-header">
              <h3>{p.name}</h3>
              <span
                className="badge"
                style={{ color: GRADE_COLOR[p.grade] ?? '#818cf8', borderColor: GRADE_COLOR[p.grade] ?? '#818cf8' }}
              >
                {p.grade}
              </span>
            </div>
            {p.skus.map(sku => {
              const isBulkRow = !!parseBulk(sku);
              const w = bulkWeight(sku);
              return (
                <div key={sku.id} className={`sku-row ${isBulkRow ? 'bulk-row' : ''}`}>
                  <div className="sku-info">
                    <div className="sku-code-line">
                      <span className="sku-code">{sku.sku_code}</span>
                      {isBulkRow && <span className="mini-pill-bulk">Bulk</span>}
                      {sku.needs_review && (
                        <span className="review-badge" title="SKU dibuat otomatis dari resi — klik centang jika sudah valid">
                          Baru
                          <button
                            type="button"
                            className="btn-review-ok"
                            disabled={busyId === sku.id}
                            onClick={() => handleReviewOk(sku)}
                            title="Konfirmasi SKU ini valid"
                          >
                            <IconCheck size={12} />
                          </button>
                        </span>
                      )}
                    </div>
                    <span className="sku-label">{sku.label}{bulkInfo(sku)}</span>
                    {w ? (
                      <button
                        type="button"
                        className="sku-open"
                        onClick={() => handleOpen(sku)}
                        title="Klik untuk ubah sisa terbuka (kg)"
                      >
                        <IconEdit size={11} /> Sisa terbuka: {Number(sku.open_kg ?? 0)} kg
                      </button>
                    ) : null}
                  </div>
                  <div className="no-print">
                    <QtyCell sku={sku} onChange={handleChange} busy={busyId === sku.id} />
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
