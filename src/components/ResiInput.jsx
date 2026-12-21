import { useMemo, useState } from 'react';
import { parseInput, buildCaption } from '../lib/waParser';
import { findSku, createAutoSku, recordMovement } from '../lib/api';
import { validateAutoSku, parseBulk, bulkWeight, simplifyBulkCode, round3 } from '../lib/sku';
import { localDateStr } from '../lib/report';
import {
  IconFileText, IconRefresh, IconSave, IconCopy, IconCheckCircle,
  IconAlert, IconImage, IconChevronDown, IconCheck,
} from './Icons';

/**
 * Evaluasi pratinjau tiap baris hasil parse terhadap data produk terkini.
 * Retail dan Bulk TERPISAH: penjualan retail hanya memotong retail, penjualan bulk hanya memotong bulk.
 */
function evaluatePreview(items, products) {
  const skuMap = new Map();
  for (const p of products) {
    for (const s of (p.skus ?? [])) {
      skuMap.set(s.sku_code.toUpperCase(), { sku: s, product: p });
    }
  }

  return items.map(it => {
    if (it.error) return { ...it, status: 'error', statusMsg: it.error };
    if (!it.skuCode) return { ...it, status: 'error', statusMsg: 'Kode SKU kosong.' };

    const rawCode = it.skuCode.toUpperCase();
    let hit = skuMap.get(rawCode);
    let resolvedCode = rawCode;
    let aliasNote = it.aliasNote ?? null;

    // Fallback halus bila masih mengetik kode bulk lama (mis. IND-NA-BULK35KG -> IND-NA-BULK)
    if (!hit) {
      const simple = simplifyBulkCode(rawCode);
      if (simple !== rawCode && skuMap.has(simple)) {
        hit = skuMap.get(simple);
        resolvedCode = simple;
        aliasNote = aliasNote
          ? `${aliasNote}; Normalisasi bulk: ${rawCode} -> ${simple}`
          : `Normalisasi bulk: ${rawCode} -> ${simple}`;
      }
    }

    if (hit) {
      const sku = hit.sku;
      const product = hit.product;
      const isBulk = !!parseBulk(sku);
      const bKg = isBulk ? bulkWeight(sku) : null;
      const curQty = Number(sku.qty ?? 0);
      const lowStock = it.qty > curQty;

      return {
        ...it,
        skuCode: resolvedCode,
        product: it.product || product.name,
        kind: product.kind ?? 'chemical',
        aliasNote,
        isBulk,
        bulkKg: bKg,
        curQty,
        lowStock,
        status: 'ok',
        willAutoCreate: false,
      };
    }

    // SKU belum terdaftar -> cek aturan auto-create (khusus retail valid)
    const check = validateAutoSku(rawCode, products);
    if (!check.ok) {
      return { ...it, status: 'error', statusMsg: check.reason };
    }

    return {
      ...it,
      skuCode: check.skuCode,
      product: it.product || check.product.name,
      kind: check.product.kind ?? 'chemical',
      aliasNote,
      isBulk: false,
      bulkKg: null,
      curQty: 0,
      lowStock: true,
      status: 'auto',
      willAutoCreate: true,
      autoMeta: check,
    };
  });
}

export default function ResiInput({ products = [], onRefresh, onOpenRecap }) {
  const [text,    setText]    = useState('');
  const [items,   setItems]   = useState([]);
  const [caption, setCaption] = useState('');
  const [saving,  setSaving]  = useState(false);
  const [warns,   setWarns]   = useState([]);
  const [summary, setSummary] = useState('');
  const [savedDate, setSavedDate] = useState(null);
  const [done,    setDone]    = useState(false);
  const [mode,    setMode]    = useState(null);
  const [copied,  setCopied]  = useState(false);

  const evaluated = useMemo(() => evaluatePreview(items, products), [items, products]);
  const validCount = evaluated.filter(it => it.status !== 'error').length;

  const handleParse = () => {
    const parsed = parseInput(text);
    const enriched = evaluatePreview(parsed, products);
    setItems(parsed);
    setCaption(buildCaption(enriched.filter(it => it.status !== 'error')));
    setWarns([]);
    setSummary('');
    setDone(false);
    setCopied(false);

    if (parsed.length === 0) {
      setWarns(['Tidak ada item yang terbaca. Pastikan format memiliki baris SKU: dan Qty: (angka bulat > 0).']);
      return;
    }
    setMode(parsed[0].isWA ? 'wa' : 'standard');
  };

  const handleSimpan = async () => {
    if (!evaluated.length) return;
    setSaving(true);
    const w = [];
    let savedCount = 0;
    let autoCreatedCount = 0;
    let hasHardError = false;
    let detectedDate = localDateStr();

    for (const it of evaluated) {
      if (it.status === 'error') {
        hasHardError = true;
        w.push(`Dilewati (${it.skuCode || it.product}): ${it.statusMsg}`);
        continue;
      }

      try {
        let sku = await findSku(it.skuCode);

        if (!sku) {
          const check = validateAutoSku(it.skuCode, products);
          if (!check.ok) {
            hasHardError = true;
            w.push(`Ditolak (${it.skuCode}): ${check.reason}`);
            continue;
          }
          sku = await createAutoSku({
            productId: check.product.id,
            skuCode:   check.skuCode,
            label:     check.label,
          });
          autoCreatedCount++;
        }

        const moveRes = await recordMovement({
          skuId:     sku.id,
          qty:       it.qty,
          type:      'out',
          note:      it.note ?? `Penjualan: ${it.product || sku.sku_code} x${it.qty}`,
          timestamp: it.timestamp,
        });

        savedCount++;
        if (it.timestamp) {
          detectedDate = localDateStr(new Date(it.timestamp));
        }
        if (moveRes.shortfall > 0) {
          const labelType = parseBulk(sku) ? 'bulk' : 'retail';
          w.push(`Info stok ${labelType} ${sku.sku_code}: stok sebelumnya ${moveRes.before}, terjual ${it.qty} (sisa tercatat 0, tidak memotong stok lain).`);
        }
      } catch (e) {
        hasHardError = true;
        w.push(`Error (${it.skuCode}): ${e.message}`);
      }
    }

    setWarns(w);
    setSaving(false);

    if (savedCount > 0) {
      await onRefresh();
    }

    const parts = [`${savedCount} item penjualan berhasil disimpan`];
    if (autoCreatedCount > 0) parts.push(`${autoCreatedCount} SKU retail baru dibuat otomatis (ditandai Perlu Cek)`);
    const summaryText = parts.join(' · ');

    if (!hasHardError && savedCount > 0) {
      setSummary(summaryText);
      setSavedDate(detectedDate);
      setDone(true);
      setText(''); setItems([]); setCaption('');
    } else if (savedCount > 0) {
      setSummary(`Sebagian berhasil: ${summaryText}. Periksa catatan di bawah.`);
      setSavedDate(detectedDate);
    }
  };

  const copyCaption = () =>
    navigator.clipboard.writeText(caption)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })
      .catch(() => alert('Gagal menyalin otomatis, silakan blok & copy manual.'));

  const reset = () => {
    setText(''); setItems([]); setCaption(''); setWarns([]); setSummary(''); setDone(false); setMode(null);
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <h2><IconFileText size={18} /> Input Resi Penjualan</h2>
          <p className="hint-text" style={{ margin: '4px 0 0' }}>
            Tempel pesan resi langsung dari WhatsApp atau format standar. Stok retail dan stok bulk diproses secara terpisah.
          </p>
        </div>
      </div>

      <div className="format-hint">
        <details>
          <summary>
            <IconChevronDown size={15} />
            <span>Panduan format yang didukung (multi-SKU, Kaporit 20g, SKU bulk, dan auto-SKU)</span>
          </summary>
          <div className="hint-body">
            <div>
              <strong>Multi-SKU dalam 1 Produk (cukup tulis Product satu kali):</strong>
              <pre>{`Product: Nitric Acid\nSKU: IND-NA-1KG\nQty: 3\n\nSKU: IND-NA-5KG\nQty: 1`}</pre>
            </div>
            <div>
              <strong>Kaporit Kecil (1 tablet = 20g; varian 200g = Qty 10):</strong>
              <pre>{`Product: Kaporit Kecil\nSKU: IND-KAPK-20G\nQty: 10`}</pre>
            </div>
            <div>
              <strong>Penjualan Bulk (sesuai kemasan utuh importir/distributor, Qty = jumlah wadah):</strong>
              <pre>{`Product: MSG\nSKU: FOOD-MSG-BULK\nQty: 1`}</pre>
            </div>
            <div>
              <strong>Ukuran Custom / Eceran Baru (otomatis dibuatkan SKU jika grade &amp; kode produk benar):</strong>
              <pre>{`Product: Castor Oil\nSKU: COS-CASTOR-20KG\nQty: 1`}</pre>
            </div>
          </div>
        </details>
      </div>

      {done ? (
        <div className="done-box">
          <div className="banner-success">
            <IconCheckCircle size={18} />
            <span style={{ flex: 1 }}>{summary}.</span>
          </div>
          <div className="row-actions">
            {onOpenRecap && (
              <button type="button" className="btn-primary" onClick={() => onOpenRecap(savedDate)}>
                <IconImage size={16} /> Buka Gambar Rekap Harian (PNG)
              </button>
            )}
            <button type="button" onClick={reset}>Input Resi Baru</button>
          </div>
          {warns.length > 0 && (
            <ul className="warn-list">{warns.map((w, i) => <li key={i}>{w}</li>)}</ul>
          )}
        </div>
      ) : (
        <>
          <textarea
            rows={9}
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder="Tempel caption resi dari WhatsApp atau ketik format Product / SKU / Qty di sini..."
          />

          <div className="toolbar-inline">
            <div className="row-actions" style={{ margin: 0 }}>
              <button type="button" onClick={handleParse}>
                <IconRefresh size={15} /> Parse / Pratinjau
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={handleSimpan}
                disabled={!evaluated.length || saving || validCount === 0}
              >
                <IconSave size={15} /> {saving ? 'Menyimpan...' : `Simpan & Potong Stok (${validCount})`}
              </button>
            </div>
            {mode && (
              <span className="mode-badge">
                {mode === 'wa' ? 'Format WhatsApp' : 'Format Standar'}
              </span>
            )}
          </div>

          {summary && (
            <div className="banner-success" style={{ marginTop: 12 }}>
              <IconCheckCircle size={16} />
              <span>{summary}</span>
            </div>
          )}

          {warns.length > 0 && (
            <div className="banner-warn" style={{ marginTop: 12 }}>
              <div className="banner-warn-title"><IconAlert size={15} /> Catatan Proses</div>
              <ul className="warn-list">{warns.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </div>
          )}

          {evaluated.length > 0 && (
            <div className="preview">
              <div className="preview-head">
                <h3>Pratinjau Item ({validCount} valid dari {evaluated.length})</h3>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Produk</th>
                      <th>SKU</th>
                      <th style={{ textAlign: 'center' }}>Qty</th>
                      {mode === 'wa' && <><th>Waktu</th><th>Pengirim</th></>}
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evaluated.map((it, i) => (
                      <tr key={i} className={it.status === 'error' ? 'row-warn' : ''}>
                        <td>
                          <div className="cell-strong">{it.product}</div>
                          {it.aliasNote && <div className="alias-note">{it.aliasNote}</div>}
                        </td>
                        <td>
                          <code>{it.skuCode ?? '-'}</code>
                          {it.isBulk && (
                            <span className="tag-bulk">
                              Bulk{it.bulkKg ? ` ${it.bulkKg} kg` : ''}
                            </span>
                          )}
                        </td>
                        <td className="num-cell">{it.qty}</td>
                        {mode === 'wa' && (
                          <>
                            <td className="meta-cell">
                              {it.timestamp
                                ? new Date(it.timestamp).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
                                : '-'}
                            </td>
                            <td className="meta-cell">{it.sender ?? '-'}</td>
                          </>
                        )}
                        <td className="status-cell">
                          {it.status === 'error' ? (
                            <span className="st-err">{it.statusMsg}</span>
                          ) : it.status === 'auto' ? (
                            <span className="st-auto">SKU baru otomatis ({it.autoMeta?.label}) · Perlu Cek</span>
                          ) : (
                            <div className="st-stack">
                              <span className="st-ok">
                                Valid · stok {it.isBulk ? 'bulk' : 'retail'}: {it.curQty}
                                {it.isBulk && it.bulkKg ? ` wadah (${round3(it.qty * it.bulkKg)} kg)` : ''}
                              </span>
                              {it.lowStock && (
                                <span className="st-warn">Stok kurang (sisa jadi 0, tidak memotong stok lain)</span>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {caption && (
                <div className="caption-block">
                  <div className="preview-head">
                    <h3>Caption Terformat</h3>
                    <button type="button" className="btn-sm-flat" onClick={copyCaption}>
                      {copied ? <><IconCheck size={14} /> Tersalin</> : <><IconCopy size={14} /> Salin Caption</>}
                    </button>
                  </div>
                  <textarea rows={Math.min(14, validCount * 3 + 3)} readOnly value={caption} />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
