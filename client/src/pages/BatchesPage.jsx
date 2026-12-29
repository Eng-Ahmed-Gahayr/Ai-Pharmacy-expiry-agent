import { useEffect, useState, useCallback } from 'react';
import { Search, History, X, MessageCircle, PackageCheck } from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';
import StatusBadge from '../components/StatusBadge';

export default function BatchesPage({ disabled, initialLevel = '', onChanged, onCountStock }) {
  const [items, setItems] = useState([]);
  const [logs, setLogs] = useState([]);
  const [availableQty, setAvailableQty] = useState(0);
  const [expiredQty, setExpiredQty] = useState(0);
  const [q, setQ] = useState('');
  const [levelFilter, setLevelFilter] = useState(initialLevel);
  const [showInactive, setShowInactive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [modal, setModal] = useState(null); // { batch, type }
  const [newQty, setNewQty] = useState('');
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [flash, setFlash] = useState('');

  // Item 5: Supplier return message modal
  const [returnModal, setReturnModal] = useState(null); // { message, supplier, phone }

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (levelFilter) params.set('level', levelFilter);
      if (showInactive) params.set('includeInactive', 'true');
      const [bRes, aRes] = await Promise.all([
        apiRequest(`/batches?${params.toString()}`),
        apiRequest('/actions?limit=20'),
      ]);
      setItems(bRes.items || []);
      setAvailableQty(bRes.availableQuantity || 0);
      setExpiredQty(bRes.expiredQuantity || 0);
      setLogs(aRes.items || []);
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setLoading(false);
    }
  }, [q, levelFilter, showInactive]);

  useEffect(() => {
    load();
  }, [load]);

  function openAction(batch, type) {
    setModal({ batch, type });
    setNewQty(type === 'sold' ? '1' : String(batch.quantity));
    setNote('');
    setConfirmed(false);
    setError('');
  }

  async function submitAction(e) {
    e.preventDefault();
    if (!modal || !confirmed) return;
    setSubmitting(true);
    setError('');
    try {
      await apiRequest(`/batches/${modal.batch.id}/actions`, {
        method: 'POST',
        body: {
          type: modal.type,
          quantity: ['set_quantity', 'sold'].includes(modal.type) ? Number(newQty) : undefined,
          note: note.trim(),
          confirm: true,
        },
      });
      setModal(null);
      setFlash(modal.type === 'sold' ? SO.batches.soldDone : SO.batches.actionDone);
      await load();
      if (onChanged) onChanged();
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setSubmitting(false);
    }
  }

  async function openReturnDraft(batch) {
    setError('');
    try {
      const res = await apiRequest('/suppliers/return-draft', {
        method: 'POST',
        body: { batchIds: [batch.id], supplier: batch.supplier || '' },
      });
      setReturnModal({
        supplier: res.supplier || '',
        message: res.message || '',
        phone: '',
      });
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  function buildSupplierWaUrl(phone, text) {
    const digits = String(phone || '').replace(/[^\d]/g, '');
    const encoded = encodeURIComponent(String(text || '').slice(0, 1800));
    return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  }

  const levels = [
    { id: '', label: SO.all },
    { id: 'expired', label: SO.status.expired },
    { id: 'urgent', label: SO.status.urgent },
    { id: 'soon', label: SO.status.soon },
    { id: 'normal', label: SO.status.normal },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">{SO.batches.title}</h2>
        <button
          type="button"
          onClick={onCountStock}
          className="inline-flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm font-bold text-primary hover:bg-primary/20"
        >
          <PackageCheck className="h-4 w-4" aria-hidden="true" />
          {SO.stock.title}
        </button>
      </div>

      <div className="bg-card rounded-2xl p-3 shadow-sm border border-slate-200 space-y-3">
        <div className="relative">
          <Search className="h-4 w-4 text-muted absolute left-3 top-3.5" aria-hidden="true" />
          <input
            type="search"
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={SO.batches.searchPlaceholder}
            className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-base"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {levels.map(l => (
            <button
              key={l.id || 'all'}
              onClick={() => setLevelFilter(l.id)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-semibold min-h-[38px] border ${
                levelFilter === l.id
                  ? 'bg-primary text-white border-primary'
                  : 'bg-white text-ink border-slate-300'
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-2 text-sm min-h-0">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={e => setShowInactive(e.target.checked)}
            className="h-4 w-4 min-h-0"
          />
          <span>{SO.batches.showInactive}</span>
        </label>

        <div className="flex flex-wrap gap-4 text-sm pt-1 border-t border-slate-100">
          <span>{SO.dashboard.availableStock}: <strong>{availableQty}</strong></span>
          <span className="text-expired">{SO.dashboard.expiredStock}: <strong>{expiredQty}</strong></span>
        </div>
      </div>

      {flash && (
        <div role="status" className="rounded-xl bg-green-50 border border-green-200 text-green-900 p-3 text-sm font-medium">
          {flash}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 text-red-900 p-3 text-sm font-medium">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-6 text-center text-muted">{SO.loading}</div>
      ) : items.length === 0 ? (
        <div className="bg-card rounded-2xl p-6 text-center text-muted border border-slate-200">{SO.batches.empty}</div>
      ) : (
        <div className="space-y-3">
          {items.map(b => (
            <div
              key={b.id}
              className={`bg-card rounded-2xl p-4 shadow-sm border space-y-2.5 ${
                b.isExpired && b.status === 'active' ? 'border-red-400 bg-red-50/30' : 'border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-bold text-base text-ink">
                    {b.medicineName} {b.strength}
                  </h3>
                  <p className="text-xs text-muted">
                    {b.category} · {SO.batches.batchLabel}: <strong>{b.batchNo}</strong>
                  </p>
                </div>
                {b.status === 'active' ? (
                  <StatusBadge level={b.bucket} days={b.days} compact />
                ) : (
                  <StatusBadge level={b.status} compact />
                )}
              </div>

              {b.isExpired && b.status === 'active' && (
                <div className="text-xs font-bold text-expired">{SO.batches.expiredFlag}</div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
                <div><span className="text-muted">{SO.batches.qtyLabel}:</span> <strong>{b.quantity}</strong></div>
                <div><span className="text-muted">{SO.batches.expiryLabel}:</span> <strong>{b.expiryDate}</strong></div>
                <div>
                  <span className="text-muted">{SO.batches.priceLabel}:</span>{' '}
                  <strong>{b.purchasePrice == null ? SO.batches.priceMissing : `$${b.purchasePrice}`}</strong>
                </div>
                {b.supplier && (
                  <div><span className="text-muted">{SO.batches.supplierLabel}:</span> {b.supplier}</div>
                )}
              </div>

              {b.status === 'active' && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                  {!b.isExpired && (
                    <button
                      disabled={disabled}
                      onClick={() => openAction(b, 'sold')}
                      className="rounded-lg bg-primary/10 hover:bg-primary/15 text-primary font-semibold px-3 py-2 text-sm disabled:opacity-50"
                    >
                      {SO.batches.actionSold}
                    </button>
                  )}
                  <button
                    disabled={disabled}
                    onClick={() => openAction(b, 'set_quantity')}
                    className="rounded-lg bg-slate-100 hover:bg-slate-200 text-ink font-semibold px-3 py-2 text-sm disabled:opacity-50"
                  >
                    {SO.batches.actionSetQty}
                  </button>
                  <button
                    disabled={disabled}
                    onClick={() => openAction(b, 'finished')}
                    className="rounded-lg bg-slate-100 hover:bg-slate-200 text-ink font-semibold px-3 py-2 text-sm disabled:opacity-50"
                  >
                    {SO.batches.actionFinish}
                  </button>
                  <button
                    disabled={disabled}
                    onClick={() => openAction(b, 'removed')}
                    className="rounded-lg bg-red-100 hover:bg-red-200 text-red-900 font-semibold px-3 py-2 text-sm disabled:opacity-50"
                  >
                    {SO.batches.actionRemove}
                  </button>
                  {b.bucket !== 'normal' && (
                    <button
                      type="button"
                      onClick={() => openReturnDraft(b)}
                      className="inline-flex items-center gap-1 rounded-lg bg-normal text-white font-semibold px-3 py-2 text-sm"
                    >
                      <MessageCircle className="h-4 w-4" aria-hidden="true" />
                      <span>{SO.batches.supplierReturnBtn}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ActionLog */}
      <div className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200 space-y-2">
        <div className="flex items-center gap-2 font-bold text-sm">
          <History className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>{SO.batches.historyTitle}</span>
        </div>
        {logs.length === 0 ? (
          <p className="text-sm text-muted">{SO.batches.noHistory}</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {logs.map(l => (
              <li key={l.id} className="py-2">
                <div className="font-semibold">
                  {l.medicineName} ({l.batchNo}) — {l.type === 'sold'
                    ? `${SO.batches.soldHistory}: ${l.previousQuantity} → ${l.newQuantity}`
                    : l.action}
                </div>
                <div className="text-xs text-muted">
                  {l.userName} · {new Date(l.createdAt).toLocaleString()} {l.note ? `· ${l.note}` : ''}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Item 5: Editable supplier return WhatsApp draft modal */}
      {returnModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-card rounded-2xl w-full max-w-md p-5 space-y-3 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-bold text-lg">{SO.batches.supplierReturnTitle}</h3>
              <button type="button" onClick={() => setReturnModal(null)} aria-label={SO.close} className="min-h-0 p-1">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-muted">{SO.batches.supplierReturnNote}</p>
            <div>
              <label className="block text-xs font-semibold mb-1">{SO.batches.supplierReturnPhone}</label>
              <input
                type="tel"
                value={returnModal.phone}
                onChange={e => setReturnModal(prev => ({ ...prev, phone: e.target.value }))}
                placeholder="25263xxxxxxx"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <textarea
              rows={6}
              value={returnModal.message}
              onChange={e => setReturnModal(prev => ({ ...prev, message: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setReturnModal(null)}
                className="flex-1 rounded-xl border border-slate-300 py-2.5 font-semibold"
              >
                {SO.cancel}
              </button>
              <a
                href={buildSupplierWaUrl(returnModal.phone, returnModal.message)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-normal text-white py-2.5 font-bold"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                <span>{SO.batches.supplierReturnSend}</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation modal: human confirms every stock action */}
      {modal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4">
          <form onSubmit={submitAction} className="bg-card rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-bold text-lg">
                {modal.type === 'set_quantity'
                  ? SO.batches.modalTitleSetQty
                  : modal.type === 'sold'
                    ? SO.batches.modalTitleSold
                  : modal.type === 'finished'
                    ? SO.batches.modalTitleFinish
                    : SO.batches.modalTitleRemove}
              </h3>
              <button type="button" onClick={() => setModal(null)} aria-label={SO.close} className="min-h-0 p-1">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-sm text-muted">
              {modal.batch.medicineName} — {modal.batch.batchNo} ({modal.batch.quantity} {SO.dashboard.units})
            </p>
            {['set_quantity', 'sold'].includes(modal.type) && (
              <div>
                <label className="block text-sm font-semibold mb-1">
                  {modal.type === 'sold' ? SO.batches.soldQuantityLabel : SO.batches.newQtyLabel}
                </label>
                <input
                  type="number"
                  min={modal.type === 'sold' ? '1' : '0'}
                  max={modal.type === 'sold' ? modal.batch.quantity : undefined}
                  step="1"
                  required
                  value={newQty}
                  onChange={e => setNewQty(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base"
                />
                {modal.type === 'sold' && (
                  <p className="mt-1 text-xs text-muted">
                    {SO.batches.remainingAfterSold}: {Math.max(0, modal.batch.quantity - (Number(newQty) || 0))} {SO.dashboard.units}
                  </p>
                )}
              </div>
            )}
            <div>
              <label className="block text-sm font-semibold mb-1">{SO.batches.noteLabel}</label>
              <input
                type="text"
                value={note}
                onChange={e => setNote(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base"
              />
            </div>
            <label className="flex items-center gap-2 text-sm min-h-0">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={e => setConfirmed(e.target.checked)}
                className="h-5 w-5 min-h-0"
              />
              <span>{SO.batches.confirmCheckbox}</span>
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setModal(null)}
                className="flex-1 rounded-xl border border-slate-300 py-2.5 font-semibold"
              >
                {SO.cancel}
              </button>
              <button
                type="submit"
                disabled={!confirmed || submitting}
                className="flex-1 rounded-xl bg-primary text-white py-2.5 font-bold disabled:opacity-50"
              >
                {SO.confirm}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
