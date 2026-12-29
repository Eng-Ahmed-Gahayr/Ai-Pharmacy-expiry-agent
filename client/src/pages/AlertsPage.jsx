import { useEffect, useState, useCallback } from 'react';
import { BellRing, Check, Mail, Play, MessageCircle, Sparkles } from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';
import StatusBadge from '../components/StatusBadge';

function buildWhatsAppUrl(text) {
  return `https://wa.me/?text=${encodeURIComponent(String(text || '').slice(0, 1800))}`;
}

export default function AlertsPage({ user, disabled, onChanged, onRestockAsk }) {
  const [items, setItems] = useState([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [thresholdsText, setThresholdsText] = useState('7,30,60,90');
  const [alertEmail, setAlertEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = unreadOnly ? '?unread=true' : '';
      const [aRes, sRes] = await Promise.all([
        apiRequest(`/alerts${params}`),
        apiRequest('/settings'),
      ]);
      setItems(aRes.items || []);
      setEmailConfigured(Boolean(aRes.emailConfigured));
      setThresholdsText((sRes.thresholds || [7, 30, 60, 90]).join(','));
      setAlertEmail(sRes.alertEmail || '');
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setLoading(false);
    }
  }, [unreadOnly]);

  useEffect(() => { load(); }, [load]);

  async function markRead(id) {
    try {
      await apiRequest(`/alerts/${id}/read`, { method: 'PATCH' });
      await load();
      if (onChanged) onChanged();
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  async function runNow() {
    setRunning(true);
    setMsg('');
    setError('');
    try {
      await apiRequest('/alerts/run', { method: 'POST' });
      setMsg(SO.alerts.runDone);
      await load();
      if (onChanged) onChanged();
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setRunning(false);
    }
  }

  async function saveSettings(e) {
    e.preventDefault();
    setSavingSettings(true);
    setMsg('');
    setError('');
    try {
      const thresholds = thresholdsText
        .split(',')
        .map(s => Number(s.trim()))
        .filter(n => !Number.isNaN(n));
      await apiRequest('/settings', {
        method: 'PATCH',
        body: { thresholds, alertEmail: alertEmail.trim() },
      });
      setMsg(SO.alerts.settingsSaved);
      await load();
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setSavingSettings(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold flex items-center gap-2">
          <BellRing className="h-5 w-5 text-primary" aria-hidden="true" />
          <span>{SO.alerts.title}</span>
        </h2>
        <div className="flex flex-wrap gap-2">
          {items.length > 0 && (
            <a
              href={buildWhatsAppUrl(
                [SO.alerts.whatsappHeader, ...items.slice(0, 10).map(a => `- ${a.message}`)].join('\n')
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-normal text-white font-semibold px-3.5 py-2 text-sm"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              <span>{SO.alerts.sendWhatsAppAll}</span>
            </a>
          )}
          {user.role === 'owner' && (
            <button
              disabled={disabled || running}
              onClick={runNow}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary text-white font-semibold px-3.5 py-2 text-sm disabled:opacity-50"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              <span>{running ? SO.alerts.running : SO.alerts.runNow}</span>
            </button>
          )}
        </div>
      </div>

      {!emailConfigured && (
        <div className="rounded-xl bg-slate-100 border border-slate-300 text-muted p-3 text-sm flex items-center gap-2">
          <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{SO.alerts.emailNotConfiguredNote}</span>
        </div>
      )}

      {msg && <div role="status" className="rounded-xl bg-green-50 border border-green-200 text-green-900 p-3 text-sm">{msg}</div>}
      {error && <div role="alert" className="rounded-xl bg-red-50 border border-red-200 text-red-900 p-3 text-sm">{error}</div>}

      <label className="flex items-center gap-2 text-sm min-h-0">
        <input
          type="checkbox"
          checked={unreadOnly}
          onChange={e => setUnreadOnly(e.target.checked)}
          className="h-4 w-4 min-h-0"
        />
        <span>{SO.alerts.unreadOnly}</span>
      </label>

      {loading ? (
        <div className="p-6 text-center text-muted">{SO.loading}</div>
      ) : items.length === 0 ? (
        <div className="bg-card rounded-2xl p-6 text-center text-muted border border-slate-200">{SO.alerts.empty}</div>
      ) : (
        <div className="space-y-3">
          {items.map(a => (
            <div
              key={a.id}
              className={`bg-card rounded-2xl p-4 shadow-sm border space-y-2 ${
                a.readAt ? 'border-slate-200 opacity-85' : 'border-primary/40'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                {a.type === 'low_stock' ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-950 px-2.5 py-1 text-xs font-bold">
                    <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
                    {SO.stock.lowAlertTitle}
                  </span>
                ) : <StatusBadge level={a.level} compact />}
                <span className="text-xs text-muted">
                  {a.clearedAt ? SO.stock.recovered : (SO.alerts.emailStatus[a.emailStatus] || a.emailStatus)}
                </span>
              </div>
              <p className="text-sm font-medium text-ink">{a.message}</p>
              {a.type === 'low_stock' && (
                <p className="text-xs text-muted">{SO.stock.available}: {a.availableQuantity} · {SO.stock.threshold}: {a.threshold}</p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>{a.expiryDate || new Date(a.createdAt).toLocaleDateString()}</span>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={buildWhatsAppUrl(a.message)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-normal text-white font-semibold px-3 py-1.5 min-h-[36px]"
                  >
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{SO.alerts.sendWhatsApp}</span>
                  </a>
                  {a.type === 'low_stock' && !a.clearedAt && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onRestockAsk?.({ name: a.medicineName, strength: a.strength, availableQuantity: a.availableQuantity, lowStockThreshold: a.threshold })}
                      className="inline-flex items-center gap-1 rounded-lg bg-ai hover:bg-ai-hover text-white font-semibold px-3 py-1.5 min-h-[36px] disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      {SO.stock.askAgent}
                    </button>
                  )}
                  {a.readAt ? (
                    <span className="inline-flex items-center gap-1 text-normal font-semibold">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      {SO.alerts.read}
                    </span>
                  ) : (
                    <button
                      disabled={disabled}
                      onClick={() => markRead(a.id)}
                      className="rounded-lg bg-slate-100 hover:bg-slate-200 text-ink font-semibold px-3 py-1.5 min-h-[36px] disabled:opacity-50"
                    >
                      {SO.alerts.markRead}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {user.role === 'owner' && (
        <form onSubmit={saveSettings} className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
          <h3 className="font-bold text-sm">{SO.alerts.settingsTitle}</h3>
          <div>
            <label className="block text-sm font-semibold mb-1">{SO.alerts.thresholdsLabel}</label>
            <input
              type="text"
              disabled={disabled}
              value={thresholdsText}
              onChange={e => setThresholdsText(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">{SO.alerts.alertEmailLabel}</label>
            <input
              type="email"
              disabled={disabled}
              value={alertEmail}
              onChange={e => setAlertEmail(e.target.value)}
              placeholder="alerts@farmashi.so"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base"
            />
          </div>
          <button
            type="submit"
            disabled={disabled || savingSettings}
            className="rounded-xl bg-primary text-white font-semibold px-4 py-2.5 text-sm disabled:opacity-50"
          >
            {savingSettings ? SO.saving : SO.save}
          </button>
        </form>
      )}
    </div>
  );
}
