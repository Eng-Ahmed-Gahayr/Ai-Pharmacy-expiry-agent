import { useState } from 'react';
import { ShieldAlert, LogIn, ArrowLeft } from 'lucide-react';
import { apiRequest, setToken } from '../api';
import { SO } from '../so';

export default function LoginPage({ onLogin, onBack }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiRequest('/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      setToken(data.token);
      onLogin(data);
    } catch (err) {
      if (err.status === 429) setError(SO.login.rateLimited);
      else if (err.code === 'ACCOUNT_DISABLED' || err.code === 'PHARMACY_DISABLED') setError(SO.login.disabled);
      else if (err.status === 401) setError(SO.login.invalid);
      else if (err.status && err.message) setError(err.message);
      else setError(SO.networkError);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-shell min-h-screen bg-canvas flex flex-col justify-center px-4 py-8">
      {onBack && (
        <button type="button" onClick={onBack} className="login-back">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {SO.login.backToWebsite}
        </button>
      )}
      <div className="w-full max-w-md mx-auto">
        <div className="bg-primary text-white rounded-t-2xl p-6 text-center">
          <div className="mx-auto mb-3 h-12 w-12 rounded-full bg-white/15 flex items-center justify-center">
            <ShieldAlert className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-bold">{SO.appName}</h1>
          <p className="text-sm text-white/90 mt-1">{SO.appTagline}</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-card rounded-b-2xl shadow-sm p-6 space-y-4">
          <div>
            <h2 className="text-lg font-bold text-ink">{SO.login.title}</h2>
            <p className="text-sm text-muted">{SO.login.subtitle}</p>
          </div>

          {error && (
            <div role="alert" className="rounded-lg bg-red-50 border border-red-200 text-red-900 px-3 py-2 text-sm font-medium">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="login-email" className="block text-sm font-semibold mb-1">
              {SO.login.email}
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              placeholder={SO.login.emailPlaceholder}
              value={email}
              onChange={e => setEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-semibold mb-1">
              {SO.login.password}
            </label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-primary hover:bg-primary-hover text-white font-bold text-base py-3 disabled:opacity-60"
          >
            <LogIn className="h-5 w-5" aria-hidden="true" />
            <span>{loading ? SO.login.submitting : SO.login.submit}</span>
          </button>

          <p className="text-xs text-muted text-center pt-2">{SO.disclaimer}</p>
        </form>
      </div>
    </div>
  );
}
