import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Clock, Sparkles, X } from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';

function formatCountDate(value) {
  if (!value) return SO.stock.neverCounted;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return SO.stock.neverCounted;
  return d.toLocaleDateString('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

export default function StockPage({ user, disabled, onChanged, onRestockAsk }) {
  const [items, setItems] = useState([]);
  const [requests, setRequests] = useState([]);
  const [lastCountedAt, setLastCountedAt] = useState(null);
  const [thresholds, setThresholds] = useState({});
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [countModal, setCountModal] = useState(null); // array of { batchId, medicineName, batchNo, previousQuantity, remainingQuantity }
  const [confirmed, setConfirmed] = useState(false);
  const [submittingCount, setSubmittingCount] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [stockRes, requestRes] = await Promise.all([
        apiRequest('/stock'),
        apiRequest('/restock-requests'),
      ]);
      const nextItems = stockRes.items || [];
      setItems(nextItems);
      setLastCountedAt(stockRes.lastCountedAt || null);
      setThresholds(Object.fromEntries(nextItems.map(item => [item.id, String(item.lowStockThreshold || 0)])));
      setCounts({});
      setRequests(requestRes.items || []);
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function saveThreshold(item) {
    const value = thresholds[item.id] ?? '';
    setSavingId(item.id);
    setError('');
    setMessage('');
    try {
      await apiRequest(`/medicines/${item.id}/low-stock-threshold`, {
        method: 'PATCH',
        body: { lowStockThreshold: value === '' ? '' : Number(value) },
      });
      setMessage(SO.stock.thresholdSaved);
      await load();
      if (onChanged) onChanged();
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setSavingId('');
    }
  }

  function openCountReview() {
    setError('');
    setMessage('');
    const entries = [];
    for (const item of items) {
      for (const b of item.batches || []) {
        const raw = counts[b.id];
        if (raw === undefined || raw === '') continue;
        const parsed = Number(raw);
        if (!Number.isInteger(parsed) || parsed < 0) {
          setError(`${item.name} (${b.batchNo}): ${SO.stock.remainingLabel} waa inay noqotaa tiro dhan >= 0.`);
          return;
        }
        entries.push({
          batchId: b.id,
          medicineName: `${item.name}${item.strength ? ` ${item.strength}` : ''}`,
          batchNo: b.batchNo,
          previousQuantity: b.quantity,
          remainingQuantity: parsed,
        });
      }
    }
    if (entries.length === 0) {
      setError(SO.stock.countNoChanges);
      return;
    }
    setConfirmed(false);
    setCountModal(entries);
  }

  async function submitCount(e) {
    e.preventDefault();
    if (!countModal || !confirmed) return;
    setSubmittingCount(true);
    setError('');
    setMessage('');
    try {
      await apiRequest('/stock/count', {
        method: 'POST',
        body: {
          confirm: true,
          counts: countModal.map(entry => ({
            batchId: entry.batchId,
            remainingQuantity: entry.remainingQuantity,
          })),
        },
      });
      setCountModal(null);
      setMessage(SO.stock.countSaved);
      await load();
      if (onChanged) onChanged();
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setSubmittingCount(false);
    }
  }

  const enteredCount = Object.values(counts).filter(v => v !== '' && v !== undefined).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <ClipboardCheck className="h-6 w-6 text-primary" aria-hidden="true" />
            <span>{SO.stock.title}</span>
          </h2>
          <p className="text-sm text-muted mt-1">{SO.stock.subtitle}</p>
          <p className="text-xs text-muted mt-1 flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{SO.stock.lastCountDate}: <strong className="text-ink">{formatCountDate(lastCountedAt)}</strong></span>
          </p>
        </div>

        <button
          type="button"
          disabled={disabled || enteredCount === 0}
          onClick={openCountReview}
          className="inline-flex items-center gap-2 rounded-xl bg-primary hover:bg-primary-hover text-white font-bold px-4 py-2.5 text-sm disabled:opacity-50"
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          <span>{SO.stock.reviewCount}{enteredCount > 0 ? ` (${enteredCount})` : ''}</span>
        </button>
      </div>

      {message && <div role="status" className="rounded-xl bg-green-50 border border-green-200 text-green-900 p-3 text-sm font-medium">{message}</div>}
      {error && <div role="alert" className="rounded-xl bg-red-50 border border-red-200 text-red-900 p-3 text-sm font-medium">{error}</div>}

      {loading ? <div className="p-6 text-center text-muted">{SO.loading}</div> : items.length === 0 ? (
        <div className="bg-card rounded-2xl p-6 text-center text-muted border border-slate-200">{SO.stock.empty}</div>
      ) : (
        <div className="space-y-3">
          {items.map(item => (
            <article key={item.id} className={`bg-card rounded-2xl border p-4 shadow-sm space-y-3 ${item.needsRestock ? 'border-urgent/60' : 'border-slate-200'}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-base">{item.name} {item.strength}</h3>
                  <p className="text-xs text-muted">
                    {item.category} · {SO.stock.lastCountDate}: <strong className="text-ink">{formatCountDate(item.lastCountedAt)}</strong>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-slate-100 text-ink px-3 py-1 text-sm font-bold">
                    {SO.stock.available}: {item.availableQuantity}
                  </span>
                  {item.needsRestock && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-urgent text-urgent-text px-3 py-1 text-xs font-bold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{SO.stock.lowLabel}</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Per-batch remaining quantity inputs ("Tiri kaydka") */}
              {(!item.batches || item.batches.length === 0) ? (
                <p className="text-xs text-muted">{SO.stock.noActiveBatches}</p>
              ) : (
                <div className="space-y-2 border-t border-slate-100 pt-2.5">
                  {item.batches.map(b => (
                    <div key={b.id} className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-3 ${b.isExpired ? 'border-red-200 bg-red-50/40' : 'border-slate-200 bg-slate-50/60'}`}>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-ink">
                          {SO.batches.batchLabel}: {b.batchNo}
                          <span className="ml-2 font-normal text-muted">({b.expiryDate})</span>
                        </div>
                        <div className="text-xs text-muted">
                          {SO.batches.qtyLabel}: <strong className="text-ink">{b.quantity}</strong> · {SO.stock.lastCountDate}: {formatCountDate(b.lastCountedAt)}
                          {b.isExpired && <span className="ml-2 text-expired font-semibold">{SO.stock.expiredBatchNote}</span>}
                        </div>
                      </div>
                      <label className="flex items-center gap-2 text-xs font-semibold">
                        <span>{SO.stock.remainingLabel}</span>
                        <input
                          type="number"
                          min="0"
                          max="1000000"
                          step="1"
                          inputMode="numeric"
                          disabled={disabled}
                          value={counts[b.id] ?? ''}
                          placeholder={String(b.quantity)}
                          onChange={e => setCounts(prev => ({ ...prev, [b.id]: e.target.value }))}
                          className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base font-bold text-center disabled:bg-slate-100"
                        />
                      </label>
                    </div>
                  ))}
                </div>
              )}

              {/* Optional minimum per medicine */}
              <div className="flex flex-wrap items-end gap-2 pt-2 border-t border-slate-100">
                <label className="flex-1 min-w-[160px] text-xs font-semibold">
                  {SO.stock.thresholdLabel}
                  <input
                    type="number"
                    min="0"
                    max="1000000"
                    step="1"
                    disabled={disabled || user.role !== 'owner'}
                    value={thresholds[item.id] ?? '0'}
                    onChange={event => setThresholds(prev => ({ ...prev, [item.id]: event.target.value }))}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                  />
                </label>
                {user.role === 'owner' && (
                  <button
                    type="button"
                    disabled={disabled || savingId === item.id}
                    onClick={() => saveThreshold(item)}
                    className="rounded-xl bg-primary text-white font-semibold px-3.5 py-2.5 text-sm disabled:opacity-50"
                  >
                    {savingId === item.id ? SO.saving : SO.stock.saveThreshold}
                  </button>
                )}
                {item.needsRestock && (
                  <button
                    type="button"
                    onClick={() => onRestockAsk?.(item)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/5 text-primary font-semibold px-3.5 py-2.5 text-sm"
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    {SO.stock.askAgent}
                  </button>
                )}
              </div>
              <p className="text-xs text-muted">{SO.stock.zeroNote}</p>
            </article>
          ))}
        </div>
      )}

      {requests.length > 0 && (
        <section className="bg-card rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <h3 className="font-bold">{SO.stock.requestsTitle}</h3>
          <div className="space-y-2">
            {requests.map(request => (
              <div key={request.id} className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm">
                <strong>{request.medicineName} {request.strength}</strong>
                <div className="text-muted">{SO.stock.requestedQuantity}: {request.requestedQuantity} · {SO.stock.requestedStatus}</div>
                {request.supplier && <div className="text-xs text-muted">{SO.agent.chatFieldLabels.supplier}: {request.supplier}</div>}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Explicit Xaqiiji confirmation modal for "Tiri kaydka" */}
      {countModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
          <form onSubmit={submitCount} className="bg-card rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-bold text-lg">{SO.stock.countModalTitle}</h3>
              <button type="button" onClick={() => setCountModal(null)} aria-label={SO.close} className="min-h-0 p-1">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-muted">{SO.stock.countModalHint}</p>
            <div className="space-y-2">
              {countModal.map(entry => (
                <div key={entry.batchId} className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-sm flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold">{entry.medicineName}</div>
                    <div className="text-xs text-muted">{entry.batchNo}</div>
                  </div>
                  <div className="font-bold text-primary">
                    {entry.previousQuantity} → {entry.remainingQuantity}
                  </div>
                </div>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm min-h-0">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={e => setConfirmed(e.target.checked)}
                className="h-5 w-5 min-h-0"
              />
              <span>{SO.stock.countConfirmCheckbox}</span>
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCountModal(null)}
                className="flex-1 rounded-xl border border-slate-300 py-2.5 font-semibold"
              >
                {SO.cancel}
              </button>
              <button
                type="submit"
                disabled={!confirmed || submittingCount}
                className="flex-1 rounded-xl bg-primary text-white py-2.5 font-bold disabled:opacity-50"
              >
                {submittingCount ? SO.saving : SO.confirm}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
