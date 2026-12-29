import { useEffect, useState } from 'react';
import {
  XCircle,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Bell,
  PlusCircle,
  Package,
  DollarSign,
  Sparkles,
} from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';

export default function DashboardPage({ onNavigate, refreshKey }) {
  const [data, setData] = useState(null);
  const [priorities, setPriorities] = useState(null);
  const [explainBusy, setExplainBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([apiRequest('/dashboard'), apiRequest('/priorities')])
      .then(([dashRes, prioRes]) => {
        if (active) {
          setData(dashRes);
          setPriorities(prioRes);
        }
      })
      .catch(err => { if (active) setError(err.message || SO.genericError); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refreshKey]);

  async function handleExplainPriorities() {
    setExplainBusy(true);
    try {
      const res = await apiRequest('/priorities?explain=true');
      setPriorities(res);
    } catch {
      // Keep deterministic explanation on failure.
    } finally {
      setExplainBusy(false);
    }
  }

  if (loading) return <div className="p-6 text-center text-muted">{SO.loading}</div>;
  if (error) return <div className="p-4 rounded-xl bg-red-50 text-red-900 text-sm">{error}</div>;
  if (!data) return null;

  const cards = [
    { key: 'expired', count: data.counts.expired, className: 'bg-expired text-expired-text', Icon: XCircle, label: SO.statusBand.expired },
    { key: 'urgent', count: data.counts.urgent, className: 'bg-urgent text-urgent-text', Icon: AlertTriangle, label: SO.statusBand.urgent },
    { key: 'soon', count: data.counts.soon, className: 'bg-soon text-soon-text', Icon: Clock, label: SO.statusBand.soon },
    { key: 'normal', count: data.counts.normal, className: 'bg-normal text-normal-text', Icon: CheckCircle2, label: SO.statusBand.normal },
  ];

  const summary = data.latestSummary;
  const summarySourceLabel = summary
    ? (summary.source === 'gemini'
      ? SO.dashboard.summarySourceGemini
      : summary.source === 'claude'
        ? SO.dashboard.summarySourceClaude
        : summary.source === 'rate_limited'
          ? SO.dashboard.summaryRateLimited
          : summary.source === 'not_configured'
            ? SO.dashboard.summaryNotConfigured
            : SO.dashboard.summarySourceTemplate)
    : '';

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xl font-bold">{SO.dashboard.title}</h2>
        <button
          onClick={() => onNavigate('add')}
          className="inline-flex items-center gap-1.5 rounded-xl bg-primary hover:bg-primary-hover text-white font-semibold px-4 py-2 text-sm"
        >
          <PlusCircle className="h-4 w-4" aria-hidden="true" />
          <span>{SO.nav.add}</span>
        </button>
      </div>

      {data.jobWarning?.warning && (
        <div role="alert" className="rounded-xl bg-amber-100 border border-amber-400 text-amber-950 p-3.5 text-sm">
          <div className="font-bold flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{SO.jobWarningTitle}</span>
          </div>
          <p className="mt-1">{SO.jobWarningBody}</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map(({ key, count, className, Icon, label }) => (
          <button
            key={key}
            onClick={() => onNavigate('batches', { level: key })}
            className={`rounded-2xl p-4 text-left shadow-sm transition active:scale-[0.99] ${className}`}
          >
            <div className="flex items-center justify-between gap-2">
              <Icon className="h-6 w-6 shrink-0" aria-hidden="true" />
              <span className="text-3xl font-extrabold">{count}</span>
            </div>
            <div className="text-xs font-semibold mt-2 opacity-95">{label}</div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200">
          <div className="flex items-center gap-2 text-sm font-semibold text-muted">
            <Package className="h-4 w-4 text-normal" aria-hidden="true" />
            <span>{SO.dashboard.availableStock}</span>
          </div>
          <div className="text-2xl font-bold mt-1">{data.availableStock} {SO.dashboard.units}</div>
          <p className="text-xs text-muted mt-1">{SO.dashboard.expiredHiddenNote}</p>
        </div>

        <div className="bg-card rounded-2xl p-4 shadow-sm border border-red-200">
          <div className="flex items-center gap-2 text-sm font-semibold text-expired">
            <XCircle className="h-4 w-4" aria-hidden="true" />
            <span>{SO.dashboard.expiredStock}</span>
          </div>
          <div className="text-2xl font-bold text-expired mt-1">{data.expiredStock} {SO.dashboard.units}</div>
        </div>

        <div className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200">
          <div className="flex items-center gap-2 text-sm font-semibold text-muted">
            <DollarSign className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>{SO.dashboard.valueAtRisk}</span>
          </div>
          <div className="text-2xl font-bold mt-1">
            {SO.dashboard.currencyUnit}{Number(data.valueAtRisk || 0).toFixed(2)}
          </div>
          <p className="text-xs text-muted mt-1">
            {SO.dashboard.missingPrice}: <strong className="text-ink">{data.missingPrice}</strong> {SO.dashboard.batchesLabel}
          </p>
        </div>
      </div>

      <button
        onClick={() => onNavigate('alerts')}
        className="w-full bg-card rounded-2xl p-4 shadow-sm border border-slate-200 flex items-center justify-between text-left"
      >
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-full bg-primary/10 text-primary flex items-center justify-center">
            <Bell className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="text-sm font-semibold">{SO.dashboard.unreadAlerts}</div>
            <div className="text-xs text-muted">{SO.dashboard.openAlerts}</div>
          </div>
        </div>
        <span className="text-2xl font-extrabold text-primary">{data.unreadAlerts}</span>
      </button>

      {/* Item 4: Maxaan maanta qabtaa? */}
      {priorities && (
        <div className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-base text-primary">{SO.dashboard.prioritiesTitle}</h3>
              <p className="text-xs text-muted">{SO.dashboard.prioritiesSubtitle}</p>
            </div>
            <button
              type="button"
              disabled={explainBusy}
              onClick={handleExplainPriorities}
              className="inline-flex items-center gap-1 rounded-xl bg-primary text-white font-semibold px-3 py-1.5 text-xs min-h-[36px] disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{explainBusy ? SO.dashboard.prioritiesLoading : SO.dashboard.prioritiesExplain}</span>
            </button>
          </div>
          {priorities.items.length === 0 ? (
            <p className="text-sm text-muted">{SO.dashboard.prioritiesEmpty}</p>
          ) : (
            <>
              <div className="space-y-2">
                {priorities.items.slice(0, 5).map(item => (
                  <div
                    key={item.id}
                    className={`rounded-xl border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                      item.action === 'remove'
                        ? 'border-red-300 bg-red-50/60'
                        : item.action === 'contact_supplier'
                          ? 'border-amber-300 bg-amber-50/60'
                          : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div>
                      <strong className="text-ink">{item.medicineName} ({item.batchNo})</strong>
                      <div className="text-muted">
                        {item.days < 0 ? `${Math.abs(item.days)} ${SO.expiredDaysAgo}` : `${item.days} ${SO.daysLeftSuffix}`}
                        {item.value > 0 ? ` · $${item.value.toFixed(2)}` : ` · ${SO.batches.priceMissing}`}
                      </div>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full font-bold ${
                      item.action === 'remove'
                        ? 'bg-expired text-expired-text'
                        : item.action === 'contact_supplier'
                          ? 'bg-soon text-soon-text'
                          : 'bg-primary text-white'
                    }`}>
                      {item.recommendation || SO.dashboard.priorityAction[item.action] || item.action}
                    </span>
                  </div>
                ))}
              </div>
              {priorities.explanation && (
                <p className="text-xs whitespace-pre-line text-ink bg-slate-50 rounded-lg p-2.5 border border-slate-200">
                  {priorities.explanation}
                </p>
              )}
            </>
          )}
        </div>
      )}

      <div className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200">
        <div className="flex items-center gap-2 font-bold text-sm mb-2">
          <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>{SO.dashboard.summaryTitle}</span>
        </div>
        {summary ? (
          <>
            <p className="text-sm whitespace-pre-line text-ink leading-relaxed">{summary.summaryText}</p>
            <p className="text-xs text-muted mt-2">{summary.dateKey} — {summarySourceLabel}</p>
          </>
        ) : (
          <p className="text-sm text-muted">
            {data.integrations?.geminiConfigured ? SO.dashboard.noSummaryYet : SO.dashboard.summaryNotConfigured}
          </p>
        )}
      </div>

      <p className="text-xs text-muted text-center">{SO.disclaimer}</p>
    </div>
  );
}
