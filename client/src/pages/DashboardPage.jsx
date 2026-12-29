import { useEffect, useState } from 'react';
import {
  XCircle,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Camera,
  DollarSign,
  Sparkles,
  PackageMinus,
  ChevronRight,
} from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';

function clampLines(text, maxLines = 5) {
  return String(text || '')
    .split(/\r?\n/)
    .map(l => l.trimEnd())
    .filter(l => l.trim().length > 0)
    .slice(0, maxLines)
    .join('\n');
}

function buildTopActions(priorityItems = [], lowStockItems = [], max = 5) {
  const removeItems = priorityItems.filter(i => i.days <= 7 || i.action === 'remove');
  const decideItems = priorityItems.filter(i => i.days > 7 && i.action !== 'remove');

  const combined = [];
  // 1. Always surface expired / <= 7 days first (up to 3 if low stock also exists).
  const removeCap = lowStockItems.length > 0 ? Math.min(removeItems.length, 3) : removeItems.length;
  for (const item of removeItems.slice(0, removeCap)) {
    combined.push({ kind: 'expiry', item });
  }
  // 2. Include low stock ("Wuu sii dhammaanayaa") so it is always visible among the top 5.
  for (const item of lowStockItems) {
    if (combined.length >= max) break;
    combined.push({ kind: 'low_stock', item });
  }
  // 3. Fill remaining slots with remaining urgent/remove items and 8-90 day decisions.
  for (const item of [...removeItems.slice(removeCap), ...decideItems]) {
    if (combined.length >= max) break;
    combined.push({ kind: 'expiry', item });
  }
  return combined.slice(0, max);
}

export default function DashboardPage({ user, pharmacy, onNavigate, refreshKey }) {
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

  if (loading) {
    return <div className="py-12 text-center text-base text-muted">{SO.loading}</div>;
  }
  if (error) {
    return (
      <div role="alert" className="rounded-2xl bg-red-50 border border-red-200 text-red-900 p-5 text-base font-medium">
        {error}
      </div>
    );
  }
  if (!data) return null;

  const actions = buildTopActions(priorities?.items || [], data.lowStockItems || [], 5);
  const summary = data.latestSummary;
  const summaryText = summary ? clampLines(summary.summaryText, 5) : '';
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

  const displayName = user?.name ? `, ${user.name}` : '';

  return (
    <div className="space-y-6 py-2">
      {/* Greeting */}
      <section className="space-y-1">
        <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-ink">
          {SO.dashboard.greeting}{displayName}
        </h2>
        <p className="text-base text-muted">
          {pharmacy?.name ? `${pharmacy.name} · ` : ''}{SO.dashboard.greetingSubtitle}
        </p>
      </section>

      {data.jobWarning?.warning && (
        <div role="alert" className="rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 p-4 text-sm space-y-1">
          <div className="font-bold flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
            <span>{SO.jobWarningTitle}</span>
          </div>
          <p>{SO.jobWarningBody}</p>
        </div>
      )}

      {/* Three big numbers: Expired, Within 30 days, Money at risk */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('batches', { level: 'expired' })}
          className="bg-card rounded-2xl p-6 shadow-sm border border-slate-200 hover:border-expired/50 text-left space-y-3 transition active:scale-[0.99]"
        >
          <div className="inline-flex items-center gap-2 rounded-full bg-expired text-expired-text px-3 py-1 text-sm font-bold">
            <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{SO.dashboard.metricExpired}</span>
          </div>
          <div className="text-4xl font-extrabold tracking-tight text-expired">
            {data.counts.expired}
          </div>
          <div className="text-sm text-muted">
            {data.expiredStock} {SO.dashboard.units} · {SO.dashboard.batchesLabel}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('batches', { level: 'urgent' })}
          className="bg-card rounded-2xl p-6 shadow-sm border border-slate-200 hover:border-urgent/50 text-left space-y-3 transition active:scale-[0.99]"
        >
          <div className="inline-flex items-center gap-2 rounded-full bg-urgent text-urgent-text px-3 py-1 text-sm font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{SO.dashboard.metricUrgent30}</span>
          </div>
          <div className="text-4xl font-extrabold tracking-tight text-urgent">
            {data.counts.urgent}
          </div>
          <div className="text-sm text-muted">
            {SO.dashboard.batchesLabel}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="bg-card rounded-2xl p-6 shadow-sm border border-slate-200 hover:border-primary/50 text-left space-y-3 transition active:scale-[0.99]"
        >
          <div className="inline-flex items-center gap-2 rounded-full bg-primary/10 text-primary px-3 py-1 text-sm font-bold">
            <DollarSign className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{SO.dashboard.metricMoneyAtRisk}</span>
          </div>
          <div className="text-4xl font-extrabold tracking-tight text-ink">
            {SO.dashboard.currencyUnit}{Number(data.valueAtRisk || 0).toFixed(2)}
          </div>
          <div className="text-sm text-muted">
            {SO.dashboard.missingPrice}: <strong className="text-ink">{data.missingPrice}</strong> {SO.dashboard.batchesLabel}
          </div>
        </button>
      </section>

      {/* Primary CTA: Sawir daawo */}
      <section>
        <button
          type="button"
          onClick={() => onNavigate('add')}
          className="w-full min-h-[60px] rounded-2xl bg-primary hover:bg-primary-hover text-white shadow-sm px-6 py-4 text-lg font-extrabold inline-flex items-center justify-center gap-3 transition active:scale-[0.99]"
        >
          <Camera className="h-6 w-6 shrink-0" aria-hidden="true" />
          <span>{SO.dashboard.scanMedicineCta}</span>
        </button>
      </section>

      {/* Up to 5 actions including low stock */}
      <section className="bg-card rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-ink">{SO.dashboard.actionsTitle}</h3>
            <p className="text-sm text-muted">{SO.dashboard.actionsSubtitle}</p>
          </div>
          {priorities && priorities.items.length > 0 && (
            <button
              type="button"
              disabled={explainBusy}
              onClick={handleExplainPriorities}
              className="inline-flex items-center gap-1.5 rounded-xl bg-ai hover:bg-ai-hover text-white font-bold px-4 py-2.5 text-sm min-h-[44px] disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{explainBusy ? SO.dashboard.prioritiesLoading : SO.dashboard.prioritiesExplain}</span>
            </button>
          )}
        </div>

        {actions.length === 0 ? (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-5 flex items-center gap-3 text-base text-ink">
            <CheckCircle2 className="h-6 w-6 shrink-0 text-normal" aria-hidden="true" />
            <span>{SO.dashboard.actionsEmpty}</span>
          </div>
        ) : (
          <div className="space-y-3">
            {actions.map((entry, idx) => {
              if (entry.kind === 'low_stock') {
                const item = entry.item;
                return (
                  <button
                    key={`low-${item.id}`}
                    type="button"
                    onClick={() => onNavigate('stock')}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 p-4 text-left flex flex-wrap items-center justify-between gap-3 transition"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-base font-bold text-ink truncate">
                        {item.name}{item.strength ? ` ${item.strength}` : ''}
                      </div>
                      <div className="text-sm text-muted">
                        {SO.dashboard.lowStockActionMeta}: <strong className="text-ink">{item.availableQuantity}</strong> / {item.lowStockThreshold} {SO.dashboard.units}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-urgent text-urgent-text px-3 py-1.5 text-xs font-bold">
                        <PackageMinus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{SO.stock.lowLabel}</span>
                      </span>
                      <ChevronRight className="h-5 w-5 text-muted shrink-0" aria-hidden="true" />
                    </div>
                  </button>
                );
              }

              const item = entry.item;
              const isRemove = item.days <= 7 || item.action === 'remove';
              const isExpired = item.days < 0;
              return (
                <button
                  key={`exp-${item.id}-${idx}`}
                  type="button"
                  onClick={() => onNavigate('batches', { level: isExpired ? 'expired' : item.days <= 30 ? 'urgent' : 'soon' })}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 p-4 text-left flex flex-wrap items-center justify-between gap-3 transition"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="text-base font-bold text-ink truncate">
                      {item.medicineName} <span className="font-semibold text-muted">({item.batchNo})</span>
                    </div>
                    <div className="text-sm text-muted">
                      {isExpired
                        ? `${Math.abs(item.days)} ${SO.expiredDaysAgo}`
                        : item.days === 0
                          ? SO.today
                          : `${item.days} ${SO.daysLeftSuffix}`}
                      {item.value > 0 ? ` · $${item.value.toFixed(2)}` : ` · ${SO.batches.priceMissing}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${
                      isExpired
                        ? 'bg-expired text-expired-text'
                        : isRemove
                          ? 'bg-urgent text-urgent-text'
                          : 'bg-soon text-soon-text'
                    }`}>
                      {isExpired
                        ? <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        : isRemove
                          ? <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          : <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                      <span>{item.recommendation || SO.dashboard.priorityAction[item.action] || item.action}</span>
                    </span>
                    <ChevronRight className="h-5 w-5 text-muted shrink-0" aria-hidden="true" />
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {priorities?.explanation && priorities.source !== 'template' && (
          <div className="rounded-xl border border-ai/25 bg-violet-50/50 p-4 text-sm whitespace-pre-line text-ink leading-relaxed">
            {clampLines(priorities.explanation, 5)}
          </div>
        )}
      </section>

      {/* Summary below, strictly max 5 lines */}
      <section className="bg-card rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-3">
        <div className="flex items-center gap-2 text-base font-bold text-ink">
          <Sparkles className="h-5 w-5 text-ai shrink-0" aria-hidden="true" />
          <span>{SO.dashboard.summaryTitle}</span>
        </div>
        {summary ? (
          <>
            <p className="text-base whitespace-pre-line text-ink leading-relaxed line-clamp-5">
              {summaryText}
            </p>
            <p className="text-xs text-muted">{summary.dateKey} — {summarySourceLabel}</p>
          </>
        ) : (
          <p className="text-base text-muted">
            {data.integrations?.geminiConfigured ? SO.dashboard.noSummaryYet : SO.dashboard.summaryNotConfigured}
          </p>
        )}
      </section>

      <p className="text-xs text-muted text-center pb-2">{SO.disclaimer}</p>
    </div>
  );
}
