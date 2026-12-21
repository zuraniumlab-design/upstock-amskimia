import { useMemo, useState } from 'react';
import { addProduct, addSku, updateProductGrade } from '../lib/api';
import { labelFromSize } from '../lib/sku';
import { buildWaGuide } from '../lib/report';
import HapusArsip from './HapusArsip';
import BeratBulk from './BeratBulk';
import {
  IconSettings, IconPlus, IconFlask, IconTag, IconScale, IconArchive,
  IconMessage, IconSave, IconCopy, IconCheckCircle, IconAlert,
} from './Icons';

const GRADES = [
  ['IND', 'IND — Industrial'],
  ['FOOD', 'FOOD — Food Grade'],
  ['COS', 'COS — Cosmetic'],
  ['FEED', 'FEED — Pakan'],
  ['AGRI', 'AGRI — Pertanian'],
  ['BTL', 'BTL — Botol / Kemasan'],
  ['PKG', 'PKG — Perlengkapan Packing'],
];
const CHEM_GRADES = GRADES.slice(0, 5);
const QUICK_SIZES = ['20G', '100G', '200G', '250G', '500G', '1KG', '5KG', '20KG', '20L', 'BULK'];

function normSize(raw) {
  const cleaned = raw
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/KILOGRAM|KILO/g, 'KG')
    .replace(/GRAM|GR\b/g, 'G')
    .replace(/LITER|LTR/g, 'L')
    .replace(/[.,]/g, 'P')
    .replace(/[^A-Z0-9]/g, '');
  if (/^BULK/.test(cleaned)) return 'BULK';
  return cleaned;
}

function derivePrefix(product) {
  if (!product) return '';
  const first = product.skus?.[0]?.sku_code;
  if (first && first.includes('-')) return first.slice(0, first.lastIndexOf('-'));
  return `${product.grade}-${(product.shortcode || '').replace(/-/g, '')}`;
}

export default function Kelola({ products, onRefresh }) {
  const [mode, setMode]   = useState('sku'); // 'sku' | 'produk' | 'grade' | 'bulk' | 'hapus' | 'wa'
  const [msg, setMsg]     = useState(null);
  const [saving, setSaving] = useState(false);

  const [pName, setPName]   = useState('');
  const [pCode, setPCode]   = useState('');
  const [pKind, setPKind]   = useState('chemical');
  const [pGrade, setPGrade] = useState('IND');
  const [pCat, setPCat]     = useState('');

  const [productId, setProductId] = useState('');
  const [sizeRaw, setSizeRaw]     = useState('');
  const [codeOverride, setCodeOverride] = useState(null);
  const [initQty, setInitQty]     = useState('0');
  const [bulkKgInput, setBulkKgInput] = useState('');

  const [gProductId, setGProductId] = useState('');
  const [gNewGrade, setGNewGrade]   = useState('COS');
  const [gNewCat, setGNewCat]       = useState('');

  const [guideText, setGuideText] = useState('');

  const product = useMemo(
    () => products.find(p => String(p.id) === String(productId)),
    [products, productId]
  );
  const gProduct = useMemo(
    () => products.find(p => String(p.id) === String(gProductId)),
    [products, gProductId]
  );

  const sizeCode = normSize(sizeRaw);
  const autoCode = product && sizeCode ? `${derivePrefix(product)}-${sizeCode}` : '';
  const finalCode = (codeOverride ?? autoCode).toUpperCase();
  const isBulk = sizeCode === 'BULK' || /-BULK/.test(finalCode);

  const chemicals = products.filter(p => (p.kind ?? 'chemical') === 'chemical');
  const bottles   = products.filter(p => p.kind === 'bottle');
  const supplies  = products.filter(p => p.kind === 'supply');

  const fail = text => setMsg({ type: 'err', text });

  const handleAddProduct = async () => {
    setMsg(null);
    const name = pName.trim();
    const code = pCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (!name || !code) return fail('Nama produk dan kode singkat wajib diisi.');
    if (products.some(p => (p.shortcode || '').toUpperCase() === code)) {
      return fail(`Kode singkat "${code}" sudah dipakai produk lain.`);
    }
    setSaving(true);
    try {
      const row = await addProduct({ name, shortcode: code, grade: pGrade, category: pCat.trim(), kind: pKind });
      await onRefresh();
      setProductId(String(row.id));
      setPName(''); setPCode(''); setPCat('');
      setMode('sku');
      setMsg({ type: 'ok', text: `Produk "${row.name}" berhasil dibuat. Lanjutkan dengan menambahkan SKU/ukurannya di bawah.` });
    } catch (e) {
      fail('Gagal membuat produk: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleAddSku = async () => {
    setMsg(null);
    if (!product) return fail('Pilih produk terlebih dahulu.');
    if (!sizeCode) return fail('Isi ukuran terlebih dahulu (contoh: 20g, 1kg, 500g, 20kg, bulk).');
    if (!/^[A-Z0-9-]+$/.test(finalCode)) return fail('Kode SKU hanya boleh huruf kapital, angka, dan tanda "-".');
    const qty = parseInt(initQty || '0', 10);
    if (Number.isNaN(qty) || qty < 0) return fail('Stok awal harus angka bulat >= 0.');

    const bkg = isBulk && bulkKgInput.trim() ? Number(bulkKgInput.replace(',', '.')) : null;
    if (isBulk && bulkKgInput.trim() && !(bkg > 0)) return fail('Berat 1 wadah bulk harus angka > 0 (kg).');

    const label = isBulk && bkg ? `Bulk ${bkg} Kg` : labelFromSize(sizeCode, sizeRaw);

    setSaving(true);
    try {
      await addSku({
        productId: product.id,
        skuCode: finalCode,
        label,
        qty,
        isBulk,
        bulkKg: bkg,
      });
      await onRefresh();
      setMsg({ type: 'ok', text: `SKU ${finalCode} ditambahkan ke "${product.name}" (stok awal ${qty}).` });
      setSizeRaw(''); setCodeOverride(null); setInitQty('0'); setBulkKgInput('');
    } catch (e) {
      fail(e.code === '23505'
        ? `Kode SKU "${finalCode}" sudah dipakai (cek juga tab Arsip).`
        : 'Gagal menambah SKU: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateGrade = async () => {
    setMsg(null);
    if (!gProduct) return fail('Pilih produk terlebih dahulu.');
    if (gProduct.grade === gNewGrade && !gNewCat.trim()) return fail('Grade baru masih sama dengan grade saat ini.');
    const ok = window.confirm(
      `Ubah grade "${gProduct.name}" dari ${gProduct.grade} -> ${gNewGrade}?\n\n` +
      `Seluruh SKU berawalan "${gProduct.grade}-" milik produk ini otomatis diubah ke "${gNewGrade}-". Riwayat transaksi lama tetap utuh.`
    );
    if (!ok) return;

    setSaving(true);
    try {
      const res = await updateProductGrade({
        productId: gProduct.id,
        newGrade: gNewGrade,
        newCategory: gNewCat.trim() || undefined,
      });
      await onRefresh();
      setGNewCat('');
      setMsg({
        type: 'ok',
        text: `Grade "${gProduct.name}" diubah ke ${gNewGrade}` +
              (res.renamed.length ? ` (${res.renamed.length} SKU diperbarui otomatis).` : '.'),
      });
    } catch (e) {
      fail('Gagal mengubah grade: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  const generateGuide = async () => {
    const text = buildWaGuide(products);
    setGuideText(text);
    try {
      await navigator.clipboard.writeText(text);
      setMsg({ type: 'ok', text: 'Panduan caption & daftar SKU aktif tersalin ke clipboard.' });
    } catch {
      setMsg({ type: 'ok', text: 'Panduan siap — silakan salin manual dari kolom di bawah.' });
    }
  };

  return (
    <div className="panel">
      <h2><IconSettings size={18} /> Kelola Master Data &amp; Pengaturan</h2>
      <p className="hint-text">Kelola produk, SKU, grade, berat wadah bulk, arsip, serta teks panduan caption untuk tim.</p>

      <div className="mode-toggle" style={{ flexWrap: 'wrap' }}>
        <button type="button" className={mode === 'sku' ? 'active' : ''} onClick={() => { setMode('sku'); setMsg(null); }}>
          <IconPlus size={14} /> SKU Baru
        </button>
        <button type="button" className={mode === 'produk' ? 'active' : ''} onClick={() => { setMode('produk'); setMsg(null); }}>
          <IconFlask size={14} /> Produk Baru
        </button>
        <button type="button" className={mode === 'grade' ? 'active' : ''} onClick={() => { setMode('grade'); setMsg(null); }}>
          <IconTag size={14} /> Ubah Grade
        </button>
        <button type="button" className={mode === 'bulk' ? 'active' : ''} onClick={() => { setMode('bulk'); setMsg(null); }}>
          <IconScale size={14} /> Berat Bulk
        </button>
        <button type="button" className={mode === 'hapus' ? 'active' : ''} onClick={() => { setMode('hapus'); setMsg(null); }}>
          <IconArchive size={14} /> Arsip
        </button>
        <button type="button" className={mode === 'wa' ? 'active' : ''} onClick={() => { setMode('wa'); setMsg(null); setGuideText(buildWaGuide(products)); }}>
          <IconMessage size={14} /> Panduan WA
        </button>
      </div>

      {msg && mode !== 'hapus' && mode !== 'bulk' && (
        <div className={msg.type === 'ok' ? 'banner-success' : 'banner-error'}>
          {msg.type === 'ok' ? <IconCheckCircle size={16} /> : <IconAlert size={16} />}
          <span>{msg.text}</span>
        </div>
      )}

      {mode === 'bulk' ? (
        <BeratBulk products={products} onRefresh={onRefresh} />
      ) : mode === 'hapus' ? (
        <HapusArsip products={products} onRefresh={onRefresh} />
      ) : mode === 'wa' ? (
        <div className="form-grid">
          <p className="hint-text" style={{ margin: 0 }}>
            Teks panduan format caption resi beserta daftar SKU terbaru langsung dari database, siap ditempel di grup WhatsApp tim.
          </p>
          <div>
            <button type="button" className="btn-primary" onClick={generateGuide}>
              <IconCopy size={15} /> Salin Panduan &amp; Daftar SKU
            </button>
          </div>
          <textarea readOnly rows={16} value={guideText || buildWaGuide(products)} onFocus={e => e.target.select()} />
        </div>
      ) : mode === 'grade' ? (
        <div className="form-grid">
          <div className="transfer-info">
            <p>Ubah grade produk (mis. <strong>IND -&gt; COS</strong> atau <strong>IND -&gt; FOOD</strong>). Seluruh kode SKU milik produk tersebut otomatis mengikuti prefix grade baru tanpa merusak riwayat transaksi.</p>
          </div>
          <label>
            Pilih Produk Kimia
            <select
              value={gProductId}
              onChange={e => {
                setGProductId(e.target.value);
                const p = chemicals.find(x => String(x.id) === e.target.value);
                if (p) { setGNewGrade(p.grade); setGNewCat(p.category ?? ''); }
              }}
            >
              <option value="">-- Pilih produk --</option>
              {chemicals.map(p => (
                <option key={p.id} value={p.id}>[{p.grade}] {p.name}</option>
              ))}
            </select>
          </label>
          {gProduct && (
            <div className="existing-skus">
              Grade saat ini: <code>{gProduct.grade}</code> · SKU:{' '}
              {gProduct.skus.length === 0 ? <em>belum ada</em> :
                gProduct.skus.map(s => <code key={s.id}>{s.sku_code}</code>)}
            </div>
          )}
          <label>
            Grade Baru
            <select value={gNewGrade} onChange={e => setGNewGrade(e.target.value)}>
              {CHEM_GRADES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label>
            Deskripsi Kategori (opsional)
            <input type="text" value={gNewCat} onChange={e => setGNewCat(e.target.value)} placeholder="Contoh: Liquid Oil (Cosmetic Grade)" />
          </label>
          <div>
            <button type="button" className="btn-primary" onClick={handleUpdateGrade} disabled={saving || !gProduct}>
              <IconSave size={15} /> {saving ? 'Menyimpan...' : 'Simpan Perubahan Grade'}
            </button>
          </div>
        </div>
      ) : mode === 'sku' ? (
        <div className="form-grid">
          <label>
            Produk
            <select value={productId} onChange={e => { setProductId(e.target.value); setCodeOverride(null); }}>
              <option value="">-- Pilih produk --</option>
              <optgroup label="Produk Kimia">
                {chemicals.map(p => <option key={p.id} value={p.id}>{p.name} ({p.grade})</option>)}
              </optgroup>
              {bottles.length > 0 && (
                <optgroup label="Kemasan (Botol / Toples)">
                  {bottles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </optgroup>
              )}
              {supplies.length > 0 && (
                <optgroup label="Perlengkapan Packing">
                  {supplies.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </optgroup>
              )}
            </select>
          </label>

          {product && (
            <div className="existing-skus">
              SKU yang sudah ada:{' '}
              {product.skus.length === 0 ? <em>belum ada</em> :
                product.skus.map(s => <code key={s.id}>{s.sku_code}</code>)}
            </div>
          )}

          <label>
            Ukuran
            <input
              type="text"
              value={sizeRaw}
              onChange={e => { setSizeRaw(e.target.value); setCodeOverride(null); }}
              placeholder="Contoh: 20g, 500g, 1kg, 20kg, bulk"
            />
          </label>
          <div className="chips">
            {QUICK_SIZES.map(s => (
              <button key={s} type="button" className="chip" onClick={() => { setSizeRaw(s); setCodeOverride(null); }}>{s}</button>
            ))}
          </div>

          <label>
            Kode SKU (otomatis, dapat disesuaikan)
            <input
              type="text"
              value={codeOverride ?? autoCode}
              onChange={e => setCodeOverride(e.target.value.toUpperCase().replace(/\s/g, ''))}
              placeholder="Terisi otomatis setelah pilih produk dan ukuran"
            />
          </label>

          {isBulk && (
            <label>
              Berat 1 wadah bulk (kg) — sesuai kemasan importir (mis. 25, 35, 50, 200)
              <input
                type="number" min={0.1} step="any" inputMode="decimal"
                value={bulkKgInput}
                onChange={e => setBulkKgInput(e.target.value)}
                placeholder="Contoh: 35"
              />
            </label>
          )}

          <label>
            Stok awal {isBulk ? '(jumlah wadah utuh)' : ''}
            <input type="number" min={0} step={1} value={initQty} onChange={e => setInitQty(e.target.value)} />
          </label>

          <div>
            <button type="button" className="btn-primary" onClick={handleAddSku} disabled={saving}>
              <IconSave size={15} /> {saving ? 'Menyimpan...' : 'Simpan SKU'}
            </button>
          </div>
        </div>
      ) : (
        <div className="form-grid">
          <label>
            Jenis Kategori
            <select value={pKind} onChange={e => { setPKind(e.target.value); setPGrade(e.target.value === 'bottle' ? 'BTL' : e.target.value === 'supply' ? 'PKG' : 'IND'); }}>
              <option value="chemical">Produk Kimia</option>
              <option value="bottle">Kemasan (Botol / Toples)</option>
              <option value="supply">Perlengkapan Packing (Lakban, Bubble Wrap, dll.)</option>
            </select>
          </label>
          <label>
            Nama Produk
            <input type="text" value={pName} onChange={e => setPName(e.target.value)} placeholder="Contoh: Pupuk Kompos" />
          </label>
          <label>
            Kode Singkat (unik, huruf kapital)
            <input type="text" value={pCode} onChange={e => setPCode(e.target.value.toUpperCase())} placeholder="Contoh: KOMPOS" />
          </label>
          <label>
            Grade / Kategori Kode
            <select value={pGrade} onChange={e => setPGrade(e.target.value)}>
              {GRADES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label>
            Deskripsi Kategori (opsional)
            <input type="text" value={pCat} onChange={e => setPCat(e.target.value)} placeholder="Contoh: Solid Granular (Agricultural Grade)" />
          </label>
          <div>
            <button type="button" className="btn-primary" onClick={handleAddProduct} disabled={saving}>
              <IconSave size={15} /> {saving ? 'Menyimpan...' : 'Simpan Produk'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
