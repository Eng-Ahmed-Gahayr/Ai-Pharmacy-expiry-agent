import { useEffect, useState, useCallback } from 'react';
import { Building2, PlusCircle } from 'lucide-react';
import { apiRequest, setActivePharmacyId, setToken } from '../api';
import { SO } from '../so';

const money = value => `$${Number(value || 0).toFixed(2)}`;

export default function BranchesPage({ disabled, onCreated }) {
  const [data, setData] = useState({ items: [], totals: {}, plan: 'basic', branchLimit: 1, monthlyPriceUsd: 0, canAddBranch: false });
  const [name, setName] = useState('');
  const [city, setCity] = useState('Hargeysa');
  const [alertEmail, setAlertEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await apiRequest('/branches'));
      setError('');
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function createBranch(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    try {
      const result = await apiRequest('/branches', {
        method: 'POST',
        body: { name, city, alertEmail },
      });
      setToken(result.token);
      setActivePharmacyId(result.item.id);
      setName('');
      setCity('Hargeysa');
      setAlertEmail('');
      setMessage(SO.branches.created);
      await load();
      await onCreated?.();
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  const totals = data.totals || {};
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Building2 className="h-5 w-5 text-primary" aria-hidden="true" />
        <h2 className="text-xl font-bold">{SO.branches.title}</h2>
      </div>

      {message && <div role="status" className="rounded-xl bg-green-50 text-green-900 p-3 text-sm">{message}</div>}
      {error && <div role="alert" className="rounded-xl bg-red-50 text-red-900 p-3 text-sm">{error}</div>}

      <div className="bg-card rounded-2xl border border-slate-200 p-4 space-y-2">
        <div className="font-bold">{data.plan === 'pro' ? SO.branches.pro : SO.branches.basic}</div>
        <p className="text-sm text-muted">{SO.branches.limit}: {data.items.length} / {data.branchLimit}</p>
        {data.plan === 'pro' && (
          <p className="text-sm text-muted">{SO.branches.price}: {money(data.monthlyPriceUsd)} {SO.branches.perBranch} · {SO.branches.estimatedTotal}: {money(data.monthlyPriceUsd * data.items.length)}</p>
        )}
        {data.plan !== 'pro' && <p className="text-sm text-muted">{SO.branches.upgrade}</p>}
      </div>

      {data.plan === 'pro' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Metric label={SO.branches.totalBranches} value={totals.branches || 0} />
          <Metric label={SO.branches.expiringBatches} value={totals.expiringBatchCount || 0} />
          <Metric label={SO.branches.expiredQuantity} value={totals.expiredQuantity || 0} />
          <Metric label={SO.branches.valueAtRisk} value={money(totals.valueAtRisk)} />
        </div>
      )}

      {data.plan === 'pro' && data.canAddBranch && (
        <form onSubmit={createBranch} className="bg-card rounded-2xl border border-slate-200 p-4 space-y-3">
          <h3 className="font-bold text-sm flex items-center gap-1.5"><PlusCircle className="h-4 w-4 text-primary" aria-hidden="true" />{SO.branches.addTitle}</h3>
          <input required maxLength={120} disabled={disabled} value={name} onChange={event => setName(event.target.value)} placeholder={SO.branches.name} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <input required maxLength={120} disabled={disabled} value={city} onChange={event => setCity(event.target.value)} placeholder={SO.branches.city} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <input type="email" disabled={disabled} value={alertEmail} onChange={event => setAlertEmail(event.target.value)} placeholder={SO.branches.email} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <button type="submit" disabled={disabled} className="rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{SO.branches.add}</button>
        </form>
      )}
      {data.plan === 'pro' && !data.canAddBranch && <p className="rounded-xl bg-slate-100 p-3 text-sm text-muted">{SO.branches.limitReached}</p>}

      {loading ? <div className="p-5 text-center text-muted">{SO.loading}</div> : (
        <div className="space-y-2">
          {(data.items || []).map(branch => (
            <div key={branch.id} className="bg-card rounded-xl border border-slate-200 p-4">
              <div className="font-bold">{branch.name} <span className="font-normal text-muted">({branch.city})</span></div>
              {data.plan === 'pro' && <div className="mt-1 text-xs text-muted">{SO.branches.expiringBatches}: {branch.expiringBatchCount} · {SO.branches.valueAtRisk}: {money(branch.valueAtRisk)}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Metric({ label, value }) {
  return <div className="rounded-2xl border border-slate-200 bg-card p-3.5"><div className="text-xs text-muted">{label}</div><div className="mt-1 text-lg font-bold">{value}</div></div>;
}
