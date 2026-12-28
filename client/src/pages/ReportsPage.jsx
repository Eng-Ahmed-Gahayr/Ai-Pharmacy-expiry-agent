import { useEffect, useState, useCallback } from 'react';
import { Download, Printer, Filter } from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';
import StatusBadge from '../components/StatusBadge';

export default function ReportsPage() {
  const [level, setLevel] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [category, setCategory] = useState('');
  const [supplier, setSupplier] = useState('');
  const [includeNormal, setIncludeNormal] = useState(false);

  const [report, setReport] = useState({
    items: [],
    valueAtRisk: 0,
    missingPrice: 0,
    availableQuantity: 0,
    expiredQuantity: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams();
      if (level) p.set('level', level);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (category.trim()) p.set('category', category.trim());
      if (supplier.trim()) p.set('supplier', supplier.trim());
      if (includeNormal) p.set('includeNormal', 'true');
      const res = await apiRequest(`/reports/expiry?${p.toString()}`);
      setReport(res);
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setLoading(false);
    }
  }, [level, from, to, category, supplier, includeNormal]);

  useEffect(() => { load(); }, [load]);

  function exportCsv() {
    const headers = ['Medicine', 'Category', 'Batch', 'Expiry', 'DaysLeft', 'Status', 'Quantity', 'UnitPrice', 'ValueAtRisk', 'Supplier'];
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = report.items.map(i => [
      i.medicineName,
      i.category,
      i.batchNo,
      i.expiryDate,
      i.days,
      i.bucket,
      i.quantity,
      i.purchasePrice ?? '',
      i.valueAtRisk,
      i.supplier,
    ].map(esc).join(','));
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `expiry-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">{SO.reports.title}</h2>
        <div className="flex gap-2 print:hidden">
          <button
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{SO.reports.exportCsv}</span>
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>{SO.reports.print}</span>
          </button>
        </div>
      </div>

      <div className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3 print:hidden">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Filter className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>{SO.reports.apply}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{SO.reports.filterLevel}</label>
            <select value={level} onChange={e => setLevel(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
              <option value="">{SO.all}</option>
              <option value="expired">{SO.status.expired}</option>
              <option value="urgent">{SO.status.urgent}</option>
              <option value="soon">{SO.status.soon}</option>
              <option value="normal">{SO.status.normal}</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{SO.reports.filterFrom}</label>
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{SO.reports.filterTo}</label>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{SO.reports.filterCategory}</label>
            <input type="text" value={category} onChange={e => setCategory(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{SO.reports.filterSupplier}</label>
            <input type="text" value={supplier} onChange={e => setSupplier(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <label className="flex items-center gap-2 text-sm pt-4 min-h-0">
            <input type="checkbox" checked={includeNormal} onChange={e => setIncludeNormal(e.target.checked)} className="h-4 w-4 min-h-0" />
            <span>{SO.reports.includeNormal}</span>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-card rounded-2xl p-3.5 border border-slate-200">
          <div className="text-xs text-muted">{SO.reports.valueAtRisk}</div>
          <div className="text-xl font-bold mt-1">${Number(report.valueAtRisk || 0).toFixed(2)}</div>
        </div>
        <div className="bg-card rounded-2xl p-3.5 border border-slate-200">
          <div className="text-xs text-muted">{SO.reports.missingPrices}</div>
          <div className="text-xl font-bold mt-1">{report.missingPrice}</div>
        </div>
        <div className="bg-card rounded-2xl p-3.5 border border-slate-200">
          <div className="text-xs text-muted">{SO.reports.availableQty}</div>
          <div className="text-xl font-bold mt-1">{report.availableQuantity}</div>
        </div>
        <div className="bg-card rounded-2xl p-3.5 border border-red-200">
          <div className="text-xs text-expired">{SO.reports.expiredQty}</div>
          <div className="text-xl font-bold text-expired mt-1">{report.expiredQuantity}</div>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl bg-red-50 text-red-900 p-3 text-sm">{error}</div>}

      {loading ? (
        <div className="p-6 text-center text-muted">{SO.loading}</div>
      ) : report.items.length === 0 ? (
        <div className="bg-card rounded-2xl p-6 text-center text-muted border border-slate-200">{SO.reports.empty}</div>
      ) : (
        <div className="space-y-2.5">
          {report.items.map(i => (
            <div key={i.id} className="bg-card rounded-xl p-3.5 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-sm">{i.medicineName} {i.strength} ({i.batchNo})</div>
                <div className="text-xs text-muted">
                  {i.expiryDate} · {SO.batches.qtyLabel}: {i.quantity} ·{' '}
                  {i.purchasePrice == null ? SO.batches.priceMissing : `$${i.purchasePrice}`}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge level={i.bucket} days={i.days} compact />
                <span className="text-sm font-bold">${Number(i.valueAtRisk || 0).toFixed(2)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
