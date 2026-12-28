import { useCallback, useEffect, useState } from 'react';
import { Boxes, Sparkles } from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';

export default function StockPage({ user, disabled, onChanged, onRestockAsk }) {
  const [items, setItems] = useState([]);
  const [requests, setRequests] = useState([]);
  const [thresholds, setThresholds] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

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
      setThresholds(Object.fromEntries(nextItems.map(item => [item.id, String(item.lowStockThreshold || 0)])));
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

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2">
          <Boxes className="h-5 w-5 text-primary" aria-hidden="true" />
          <span>{SO.stock.title}</span>
        </h2>
        <p className="text-sm text-muted mt-1">{SO.stock.subtitle}</p>
      </div>

      {message && <div role="status" className="rounded-xl bg-green-50 border border-green-200 text-green-900 p-3 text-sm">{message}</div>}
      {error && <div role="alert" className="rounded-xl bg-red-50 border border-red-200 text-red-900 p-3 text-sm">{error}</div>}

      {loading ? <div className="p-6 text-center text-muted">{SO.loading}</div> : items.length === 0 ? (
        <div className="bg-card rounded-2xl p-6 text-center text-muted border border-slate-200">{SO.stock.empty}</div>
      ) : (
        <div className="space-y-3">
          {items.map(item => (
            <article key={item.id} className={`bg-card rounded-2xl border p-4 shadow-sm space-y-3 ${item.needsRestock ? 'border-amber-400' : 'border-slate-200'}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold">{item.name} {item.strength}</h3>
                  <p className="text-xs text-muted">{item.category}</p>
                </div>
                <div className={`rounded-lg px-3 py-2 text-sm font-bold ${item.needsRestock ? 'bg-amber-100 text-amber-950' : 'bg-slate-100 text-ink'}`}>
                  {SO.stock.available}: {item.availableQuantity}
                  {item.needsRestock && <span className="ml-2">{SO.stock.lowLabel}</span>}
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <label className="flex-1 min-w-[150px] text-xs font-semibold">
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
                <button
                  type="button"
                  onClick={() => onRestockAsk?.(item)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/5 text-primary font-semibold px-3.5 py-2.5 text-sm"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  {SO.stock.askAgent}
                </button>
              </div>
              <p className="text-xs text-muted">{SO.stock.zeroNote}</p>
            </article>
          ))}
        </div>
      )}

      <section className="bg-card rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <h3 className="font-bold">{SO.stock.requestsTitle}</h3>
        {requests.length === 0 ? <p className="text-sm text-muted">{SO.stock.requestsEmpty}</p> : (
          <div className="space-y-2">
            {requests.map(request => (
              <div key={request.id} className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm">
                <strong>{request.medicineName} {request.strength}</strong>
                <div className="text-muted">{SO.stock.requestedQuantity}: {request.requestedQuantity} · {SO.stock.requestedStatus}</div>
                {request.supplier && <div className="text-xs text-muted">{SO.agent.chatFieldLabels.supplier}: {request.supplier}</div>}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
