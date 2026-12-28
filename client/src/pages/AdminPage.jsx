import { useEffect, useState, useCallback } from 'react';
import { Building2, Users, FileText } from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';

export default function AdminPage() {
  const [tab, setTab] = useState('pharmacies');
  const [pharmacies, setPharmacies] = useState([]);
  const [users, setUsers] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [errors, setErrors] = useState([]);
  const [jobWarning, setJobWarning] = useState(null);

  const [name, setName] = useState('');
  const [city, setCity] = useState('Hargeysa');
  const [alertEmail, setAlertEmail] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [pRes, uRes, jRes, eRes] = await Promise.all([
        apiRequest('/admin/pharmacies'),
        apiRequest('/admin/users'),
        apiRequest('/admin/jobs'),
        apiRequest('/admin/errors'),
      ]);
      setPharmacies(pRes.items || []);
      setUsers(uRes.items || []);
      setJobs(jRes.items || []);
      setJobWarning(jRes.warning || null);
      setErrors(eRes.items || []);
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function createPharmacy(e) {
    e.preventDefault();
    setMsg('');
    setError('');
    try {
      await apiRequest('/admin/pharmacies', {
        method: 'POST',
        body: {
          name,
          city,
          alertEmail,
          owner: { name: ownerName, email: ownerEmail, password: ownerPassword },
        },
      });
      setName('');
      setAlertEmail('');
      setOwnerName('');
      setOwnerEmail('');
      setOwnerPassword('');
      setMsg(SO.admin.pharmacyCreated);
      await load();
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  async function toggleSubscription(p) {
    const next = p.subscriptionStatus === 'unpaid' ? 'active' : 'unpaid';
    try {
      await apiRequest(`/admin/pharmacies/${p.id}`, {
        method: 'PATCH',
        body: { subscriptionStatus: next },
      });
      await load();
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  async function resetPassword(u) {
    const newPassword = window.prompt(SO.staff.newPasswordPrompt);
    if (!newPassword) return;
    setMsg('');
    setError('');
    try {
      await apiRequest(`/admin/users/${u.id}/reset-password`, {
        method: 'POST',
        body: { newPassword },
      });
      setMsg(SO.staff.passwordResetDone);
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-bold">{SO.admin.title}</h2>

      <div className="flex flex-wrap gap-2">
        <button onClick={() => setTab('pharmacies')} className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold ${tab === 'pharmacies' ? 'bg-primary text-white' : 'bg-white border border-slate-300'}`}>
          <Building2 className="h-4 w-4" aria-hidden="true" />
          <span>{SO.admin.pharmaciesTab}</span>
        </button>
        <button onClick={() => setTab('users')} className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold ${tab === 'users' ? 'bg-primary text-white' : 'bg-white border border-slate-300'}`}>
          <Users className="h-4 w-4" aria-hidden="true" />
          <span>{SO.admin.usersTab}</span>
        </button>
        <button onClick={() => setTab('logs')} className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold ${tab === 'logs' ? 'bg-primary text-white' : 'bg-white border border-slate-300'}`}>
          <FileText className="h-4 w-4" aria-hidden="true" />
          <span>{SO.admin.logsTab}</span>
        </button>
      </div>

      {msg && <div role="status" className="rounded-xl bg-green-50 text-green-900 p-3 text-sm">{msg}</div>}
      {error && <div role="alert" className="rounded-xl bg-red-50 text-red-900 p-3 text-sm">{error}</div>}

      {tab === 'pharmacies' && (
        <div className="space-y-4">
          <form onSubmit={createPharmacy} className="bg-card rounded-2xl p-4 border border-slate-200 space-y-3">
            <h3 className="font-bold text-sm">{SO.admin.createPharmacy}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input required placeholder={SO.admin.pharmacyName} value={name} onChange={e => setName(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input placeholder={SO.admin.city} value={city} onChange={e => setCity(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input type="email" placeholder={SO.admin.alertEmail} value={alertEmail} onChange={e => setAlertEmail(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required placeholder={SO.admin.ownerName} value={ownerName} onChange={e => setOwnerName(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required type="email" placeholder={SO.admin.ownerEmail} value={ownerEmail} onChange={e => setOwnerEmail(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input required type="password" minLength={8} placeholder={SO.admin.ownerPassword} value={ownerPassword} onChange={e => setOwnerPassword(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <button type="submit" className="rounded-xl bg-primary text-white font-bold px-5 py-2.5 text-sm">
              {SO.admin.createPharmacy}
            </button>
          </form>

          <div className="space-y-2.5">
            {pharmacies.map(p => (
              <div key={p.id} className="bg-card rounded-xl p-4 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold">{p.name} ({p.city})</div>
                  <div className="text-xs text-muted">{p.alertEmail || '—'}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${p.subscriptionStatus === 'unpaid' ? 'bg-expired text-white' : 'bg-normal text-white'}`}>
                    {p.subscriptionStatus === 'unpaid' ? SO.admin.subUnpaid : SO.admin.subActive}
                  </span>
                  <button onClick={() => toggleSubscription(p)} className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold">
                    {p.subscriptionStatus === 'unpaid' ? SO.admin.setActive : SO.admin.setUnpaid}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-2">
          {users.map(u => (
            <div key={u.id} className="bg-card rounded-xl p-4 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold">{u.name} <span className="text-xs text-muted">({u.role})</span></div>
                <div className="text-xs text-muted">{u.email}</div>
              </div>
              <button onClick={() => resetPassword(u)} className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold">
                {SO.admin.resetPassword}
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'logs' && (
        <div className="space-y-4">
          {jobWarning?.warning && (
            <div className="rounded-xl bg-amber-100 border border-amber-400 p-3 text-sm text-amber-950 font-semibold">
              {SO.jobWarningTitle}
            </div>
          )}
          <div className="bg-card rounded-2xl p-4 border border-slate-200 space-y-2">
            <h3 className="font-bold text-sm">{SO.admin.jobsTitle}</h3>
            {jobs.length === 0 ? <p className="text-sm text-muted">{SO.admin.noLogs}</p> : (
              <ul className="divide-y divide-slate-100 text-xs">
                {jobs.map(j => (
                  <li key={j._id} className="py-2">
                    <strong>{j.runDate}</strong> — {j.status} · alerts: {j.alertsCreated} · emails sent/failed: {j.emailsSent}/{j.emailsFailed}
                    {j.error && <div className="text-expired mt-0.5">{j.error}</div>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="bg-card rounded-2xl p-4 border border-slate-200 space-y-2">
            <h3 className="font-bold text-sm">{SO.admin.errorsTitle}</h3>
            {errors.length === 0 ? <p className="text-sm text-muted">{SO.admin.noLogs}</p> : (
              <ul className="divide-y divide-slate-100 text-xs">
                {errors.map(e => (
                  <li key={e._id} className="py-2">
                    <strong>{e.context}</strong>: {e.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
