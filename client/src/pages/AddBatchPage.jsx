import { useState } from 'react';
import { Camera, Save, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';

// Client-side preview only; authoritative calculation always runs on the server (server/expiry.js).
function previewExpiry(text) {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(String(text || '').trim());
  if (!m) return null;
  const [y, mo] = [+m[1], +m[2]];
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const d = m[3] ? +m[3] : last;
  if (d < 1 || d > last) return null;
  return `${m[1]}-${m[2]}-${String(d).padStart(2, '0')}`;
}

export default function AddBatchPage({ disabled, geminiConfigured, onSaved }) {
  const [medicineName, setMedicineName] = useState('');
  const [strength, setStrength] = useState('');
  const [categorySelect, setCategorySelect] = useState(SO.addBatch.categories[0]);
  const [customCategory, setCustomCategory] = useState('');
  const [batchNo, setBatchNo] = useState('');
  const [quantity, setQuantity] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [supplier, setSupplier] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');

  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const resolvedPreview = previewExpiry(expiryDate);
  const isCustomCategory = categorySelect === 'Kale';
  const finalCategory = isCustomCategory ? customCategory.trim() : categorySelect;

  async function handleScanFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanMsg('');
    setError('');
    setScanning(true);
    try {
      const form = new FormData();
      form.append('image', file);
      const res = await apiRequest('/scan', { method: 'POST', body: form, isFormData: true });
      const d = res.draft || {};
      if (d.medicineName) setMedicineName(d.medicineName);
      if (d.strength) setStrength(d.strength);
      if (d.batchNo) setBatchNo(d.batchNo);
      if (d.expiryDate) setExpiryDate(d.expiryDate);
      if (d.supplier) setSupplier(d.supplier);
      if (d.category) {
        if (SO.addBatch.categories.includes(d.category)) setCategorySelect(d.category);
        else {
          setCategorySelect('Kale');
          setCustomCategory(d.category);
        }
      }
      setScanMsg(SO.addBatch.scanNotice);
    } catch (err) {
      if (err.code === 'NOT_CONFIGURED' || err.status === 503) setScanMsg(SO.addBatch.scanNotConfigured);
      else setScanMsg(SO.addBatch.scanFailed);
    } finally {
      setScanning(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!resolvedPreview) {
      setError(SO.addBatch.invalidExpiry);
      return;
    }

    setSaving(true);
    try {
      await apiRequest('/batches', {
        method: 'POST',
        body: {
          medicineName: medicineName.trim(),
          strength: strength.trim(),
          category: finalCategory,
          batchNo: batchNo.trim().toUpperCase(),
          quantity: Number(quantity),
          expiryDate: expiryDate.trim(),
          supplier: supplier.trim(),
          purchasePrice: purchasePrice === '' ? undefined : Number(purchasePrice),
        },
      });
      setSuccess(SO.addBatch.saved);
      setMedicineName('');
      setStrength('');
      setBatchNo('');
      setQuantity('');
      setExpiryDate('');
      setSupplier('');
      setPurchasePrice('');
      setScanMsg('');
      if (onSaved) onSaved();
    } catch (err) {
      if (err.status === 409) setError(SO.addBatch.duplicate);
      else if (err.code === 'INVALID_EXPIRY') setError(SO.addBatch.invalidExpiry);
      else setError(err.message || SO.genericError);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 max-w-xl mx-auto">
      <div>
        <h2 className="text-xl font-bold">{SO.addBatch.title}</h2>
        <p className="text-sm text-muted">{SO.addBatch.subtitle}</p>
      </div>

      {/* Optional photo scan (S1): never saves automatically */}
      <div className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">{SO.addBatch.scanTitle}</span>
          {!geminiConfigured && (
            <span className="text-xs font-semibold text-muted">{SO.notConfigured}</span>
          )}
        </div>
        <label className={`w-full inline-flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/50 text-primary font-semibold py-3 cursor-pointer ${disabled ? 'opacity-50 pointer-events-none' : 'hover:bg-primary/5'}`}>
          <Camera className="h-5 w-5" aria-hidden="true" />
          <span>{scanning ? SO.addBatch.scanning : SO.addBatch.scanButton}</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="sr-only"
            disabled={disabled || scanning}
            onChange={handleScanFile}
          />
        </label>
        {scanMsg && <p className="text-xs text-muted">{scanMsg}</p>}
      </div>

      <form onSubmit={handleSubmit} className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200 space-y-4">
        {error && (
          <div role="alert" className="rounded-lg bg-red-50 border border-red-200 text-red-900 p-3 text-sm font-medium">
            {error}
          </div>
        )}
        {success && (
          <div role="status" className="rounded-lg bg-green-50 border border-green-200 text-green-900 p-3 text-sm font-medium flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{success}</span>
          </div>
        )}

        <div>
          <label className="block text-sm font-semibold mb-1">
            {SO.addBatch.medicineName} <span className="text-expired">*</span>
          </label>
          <input
            type="text"
            required
            disabled={disabled}
            value={medicineName}
            onChange={e => setMedicineName(e.target.value)}
            placeholder="Amoxicillin"
            className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base"
          />
          <p className="text-xs text-muted mt-1">{SO.addBatch.medicineNameHint}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-semibold mb-1">
              {SO.addBatch.category} <span className="text-expired">*</span>
            </label>
            <select
              disabled={disabled}
              value={categorySelect}
              onChange={e => setCategorySelect(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base bg-white"
            >
              {SO.addBatch.categories.map(c => (
                <option key={c} value={c}>{c === 'Kale' ? SO.addBatch.categoryOther : c}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">{SO.addBatch.strength}</label>
            <input
              type="text"
              disabled={disabled}
              value={strength}
              onChange={e => setStrength(e.target.value)}
              placeholder={SO.addBatch.strengthPlaceholder}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base"
            />
          </div>
        </div>

        {isCustomCategory && (
          <div>
            <input
              type="text"
              required
              disabled={disabled}
              value={customCategory}
              onChange={e => setCustomCategory(e.target.value)}
              placeholder={SO.addBatch.categoryCustomPlaceholder}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base"
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-semibold mb-1">
              {SO.addBatch.batchNo} <span className="text-expired">*</span>
            </label>
            <input
              type="text"
              required
              disabled={disabled}
              value={batchNo}
              onChange={e => setBatchNo(e.target.value.toUpperCase())}
              placeholder="AMX-01"
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base uppercase"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">
              {SO.addBatch.quantity} <span className="text-expired">*</span>
            </label>
            <input
              type="number"
              required
              min="0"
              step="1"
              inputMode="numeric"
              disabled={disabled}
              value={quantity}
              onChange={e => setQuantity(e.target.value)}
              placeholder="20"
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-semibold mb-1">
            {SO.addBatch.expiryDate} <span className="text-expired">*</span>
          </label>
          <input
            type="text"
            required
            disabled={disabled}
            value={expiryDate}
            onChange={e => setExpiryDate(e.target.value)}
            placeholder="2027-06"
            className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base"
          />
          <p className="text-xs text-muted mt-1">{SO.addBatch.expiryHelp}</p>
          {resolvedPreview && (
            <p className="text-xs font-semibold text-primary mt-1">
              {SO.addBatch.expiryPreview} {resolvedPreview}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-100">
          <div>
            <label className="block text-sm font-semibold mb-1">{SO.addBatch.supplier}</label>
            <input
              type="text"
              disabled={disabled}
              value={supplier}
              onChange={e => setSupplier(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">{SO.addBatch.purchasePrice}</label>
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              disabled={disabled}
              value={purchasePrice}
              onChange={e => setPurchasePrice(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={disabled || saving}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-primary hover:bg-primary-hover text-white font-bold text-base py-3.5 disabled:opacity-50"
        >
          <Save className="h-5 w-5" aria-hidden="true" />
          <span>{saving ? SO.saving : SO.addBatch.submit}</span>
        </button>
      </form>
    </div>
  );
}
