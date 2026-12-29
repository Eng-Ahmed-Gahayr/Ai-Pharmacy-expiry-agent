import { useEffect, useState, useCallback } from 'react';
import { Building2, Users, FileText, Barcode, AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';

export default function AdminPage() {
  const [tab, setTab] = useState('pharmacies');
  const [pharmacies, setPharmacies] = useState([]);
  const [users, setUsers] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [errors, setErrors] = useState([]);
  const [barcodeCatalogue, setBarcodeCatalogue] = useState([]);
  const [barcodeCatalogueDraft, setBarcodeCatalogueDraft] = useState(null);
  const [barcodeCatalogueSaving, setBarcodeCatalogueSaving] = useState(false);
  const [planDrafts, setPlanDrafts] = useState({});
  const [branchDraft, setBranchDraft] = useState(null); // { pharmacyId, name, city, alertEmail }
  const [branchSaving, setBranchSaving] = useState(false);
  const [jobWarning, setJobWarning] = useState(null);
  const [backups, setBackups] = useState([]);
  const [backupWarning, setBackupWarning] = useState(null);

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
      const [pRes, uRes, jRes, eRes, cRes, bRes] = await Promise.all([
        apiRequest('/admin/pharmacies'),
        apiRequest('/admin/users'),
        apiRequest('/admin/jobs'),
        apiRequest('/admin/errors'),
        apiRequest('/admin/barcode-catalogue'),
        apiRequest('/admin/backups'),
      ]);
      setPharmacies(pRes.items || []);
      setUsers(uRes.items || []);
      setJobs(jRes.items || []);
      setJobWarning(jRes.warning || null);
      setErrors(eRes.items || []);
      setBarcodeCatalogue(cRes.items || []);
      setBackups(bRes.items || []);
      setBackupWarning(bRes.warning || null);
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

  function planDraft(p) {
    return planDrafts[p.id] || {
      subscriptionPlan: p.subscriptionPlan || 'basic',
      branchLimit: p.branchLimit || 1,
      monthlyPriceUsd: p.monthlyPriceUsd || 0,
    };
  }

  async function savePlan(event, p) {
    event.preventDefault();
    setError('');
    setMsg('');
    const draft = planDraft(p);
    try {
      await apiRequest(`/admin/pharmacies/${p.id}`, {
        method: 'PATCH',
        body: {
          subscriptionPlan: draft.subscriptionPlan,
          branchLimit: draft.subscriptionPlan === 'pro' ? Number(draft.branchLimit) : 1,
          monthlyPriceUsd: Number(draft.monthlyPriceUsd),
        },
      });
      setMsg(SO.admin.planSaved);
      await load();
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  async function createAdminBranch(event, p) {
    event.preventDefault();
    if (!branchDraft || branchDraft.pharmacyId !== p.id) return;
    setError('');
    setMsg('');
    setBranchSaving(true);
    try {
      await apiRequest(`/admin/pharmacies/${p.id}/branches`, {
        method: 'POST',
        body: {
          name: branchDraft.name.trim(),
          city: branchDraft.city.trim(),
          alertEmail: branchDraft.alertEmail.trim(),
        },
      });
      setBranchDraft(null);
      setMsg(SO.admin.branchCreated);
      await load();
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setBranchSaving(false);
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

  async function saveBarcodeCatalogueEntry(event) {
    event.preventDefault();
    if (!barcodeCatalogueDraft) return;
    setMsg('');
    setError('');
    setBarcodeCatalogueSaving(true);
    try {
      await apiRequest(`/admin/barcode-catalogue/${encodeURIComponent(barcodeCatalogueDraft.barcode)}`, {
        method: 'PATCH',
        body: {
          name: barcodeCatalogueDraft.name,
          strength: barcodeCatalogueDraft.strength,
          form: barcodeCatalogueDraft.form,
        },
      });
      setBarcodeCatalogueDraft(null);
      setMsg(SO.admin.barcodeCatalogueSaved);
      await load();
    } catch (err) {
      setError(err.message || SO.genericError);
    } finally {
      setBarcodeCatalogueSaving(false);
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
        <button onClick={() => setTab('barcode-catalogue')} className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold ${tab === 'barcode-catalogue' ? 'bg-primary text-white' : 'bg-white border border-slate-300'}`}>
          <Barcode className="h-4 w-4" aria-hidden="true" />
          <span>{SO.admin.barcodeCatalogueTab}</span>
        </button>
      </div>

      {msg && <div role="status" className="rounded-xl bg-green-50 text-green-900 p-3 text-sm">{msg}</div>}
      {error && <div role="alert" className="rounded-xl bg-red-50 text-red-900 p-3 text-sm">{error}</div>}

      {backupWarning?.warning && (
        <div role="alert" className="rounded-xl bg-expired/10 border border-expired text-expired p-4 text-sm space-y-1">
          <div className="font-bold flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{backupWarning.reason === 'never_ran' ? SO.admin.backupWarningNever : SO.admin.backupWarningStale}</span>
          </div>
          <p className="text-ink">
            {SO.admin.backupWarningHint}
            {backupWarning.lastSuccessAt && (
              <> ({SO.admin.backupLastSuccess}: {new Date(backupWarning.lastSuccessAt).toLocaleString()})</>
            )}
          </p>
        </div>
      )}

      {tab === 'pharmacies' && (
        <div className="space-y-4">
          <form onSubmit={createPharmacy} autoComplete="off" className="bg-card rounded-2xl p-4 border border-slate-200 space-y-3">
            <h3 className="font-bold text-sm">{SO.admin.createPharmacy}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs font-semibold text-muted">
                <span className="mb-1 block">{SO.admin.pharmacyName}</span>
                <input required name="pharmacyName" autoComplete="off" placeholder={SO.admin.pharmacyName} value={name} onChange={e => setName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-muted">
                <span className="mb-1 block">{SO.admin.city}</span>
                <input name="city" autoComplete="off" placeholder={SO.admin.city} value={city} onChange={e => setCity(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-muted">
                <span className="mb-1 block">{SO.admin.alertEmail}</span>
                <input type="email" name="alertEmail" autoComplete="off" placeholder={SO.admin.alertEmail} value={alertEmail} onChange={e => setAlertEmail(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-muted">
                <span className="mb-1 block">{SO.admin.ownerName}</span>
                <input required name="ownerName" autoComplete="off" placeholder={SO.admin.ownerName} value={ownerName} onChange={e => setOwnerName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-muted">
                <span className="mb-1 block">{SO.admin.ownerEmail}</span>
                <input required type="email" name="ownerEmail" autoComplete="new-password" placeholder={SO.admin.ownerEmail} value={ownerEmail} onChange={e => setOwnerEmail(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-muted">
                <span className="mb-1 block">{SO.admin.ownerPassword}</span>
                <input required type="password" name="ownerPassword" autoComplete="new-password" minLength={8} placeholder={SO.admin.ownerPassword} value={ownerPassword} onChange={e => setOwnerPassword(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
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
                  {(!p.accountPharmacyId || p.accountPharmacyId === p.id) ? (
                    <>
                      <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${p.subscriptionStatus === 'unpaid' ? 'bg-expired text-white' : 'bg-normal text-white'}`}>
                        {p.subscriptionStatus === 'unpaid' ? SO.admin.subUnpaid : SO.admin.subActive}
                      </span>
                      <button onClick={() => toggleSubscription(p)} className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold">
                        {p.subscriptionStatus === 'unpaid' ? SO.admin.setActive : SO.admin.setUnpaid}
                      </button>
                    </>
                  ) : <span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-bold text-blue-900">{SO.admin.branchInAccount}</span>}
                </div>
                {(!p.accountPharmacyId || p.accountPharmacyId === p.id) && (
                  <form onSubmit={event => savePlan(event, p)} className="basis-full mt-2 grid grid-cols-1 sm:grid-cols-4 items-end gap-2 border-t border-slate-100 pt-3">
                    <label className="text-xs font-semibold">
                      {SO.admin.plan}
                      <select
                        value={planDraft(p).subscriptionPlan}
                        onChange={event => setPlanDrafts(previous => ({ ...previous, [p.id]: { ...planDraft(p), subscriptionPlan: event.target.value, branchLimit: event.target.value === 'pro' ? Math.max(2, Number(planDraft(p).branchLimit) || 2) : 1 } }))}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"
                      >
                        <option value="basic">{SO.admin.basicPlan}</option>
                        <option value="pro">{SO.admin.proPlan}</option>
                      </select>
                    </label>
                    <label className="text-xs font-semibold">
                      {SO.admin.branchLimit}
                      <input type="number" min="2" max="50" disabled={planDraft(p).subscriptionPlan !== 'pro'} value={planDraft(p).branchLimit} onChange={event => setPlanDrafts(previous => ({ ...previous, [p.id]: { ...planDraft(p), branchLimit: event.target.value } }))} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm disabled:bg-slate-100" />
                    </label>
                    <label className="text-xs font-semibold">
                      {SO.admin.monthlyPriceUsd}
                      <input type="number" min="0" max="100000" step="0.01" value={planDraft(p).monthlyPriceUsd} onChange={event => setPlanDrafts(previous => ({ ...previous, [p.id]: { ...planDraft(p), monthlyPriceUsd: event.target.value } }))} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm" />
                    </label>
                    <button type="submit" className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white">{SO.admin.savePlan}</button>
                  </form>
                )}
                {(!p.accountPharmacyId || p.accountPharmacyId === p.id) && p.subscriptionPlan === 'pro' && (
                  <div className="basis-full mt-2 border-t border-slate-100 pt-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-muted">
                        {SO.branches.limit}: <strong className="text-ink">{p.branchCount || 1} / {p.branchLimit || 1}</strong>
                      </span>
                      {(p.branchCount || 1) < (p.branchLimit || 1) ? (
                        <button
                          type="button"
                          onClick={() => setBranchDraft(prev => prev?.pharmacyId === p.id ? null : { pharmacyId: p.id, name: '', city: p.city || 'Hargeysa', alertEmail: '' })}
                          className="rounded-lg border border-primary/40 bg-primary/5 text-primary px-3 py-1.5 text-xs font-bold"
                        >
                          {SO.admin.addBranchBtn}
                        </button>
                      ) : (
                        <span className="rounded-full bg-amber-100 text-amber-950 px-2.5 py-1 text-xs font-bold">
                          {SO.admin.branchLimitReached} ({p.branchCount || 1}/{p.branchLimit || 1})
                        </span>
                      )}
                    </div>
                    {branchDraft?.pharmacyId === p.id && (
                      <form onSubmit={event => createAdminBranch(event, p)} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                        <input required maxLength={120} placeholder={SO.branches.name} value={branchDraft.name} onChange={e => setBranchDraft(prev => ({ ...prev, name: e.target.value }))} className="rounded-lg border border-slate-300 px-2 py-2 text-sm" />
                        <input required maxLength={120} placeholder={SO.branches.city} value={branchDraft.city} onChange={e => setBranchDraft(prev => ({ ...prev, city: e.target.value }))} className="rounded-lg border border-slate-300 px-2 py-2 text-sm" />
                        <input type="email" placeholder={SO.branches.email} value={branchDraft.alertEmail} onChange={e => setBranchDraft(prev => ({ ...prev, alertEmail: e.target.value }))} className="rounded-lg border border-slate-300 px-2 py-2 text-sm" />
                        <button type="submit" disabled={branchSaving} className="rounded-lg bg-primary px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{SO.branches.add}</button>
                      </form>
                    )}
                  </div>
                )}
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
            <h3 className="font-bold text-sm">{SO.admin.backupsTitle}</h3>
            {backups.length === 0 ? <p className="text-sm text-muted">{SO.admin.noLogs}</p> : (
              <ul className="divide-y divide-slate-100 text-xs">
                {backups.map(b => (
                  <li key={b.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold">
                        {b.status === 'success' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-normal text-normal-text px-2 py-0.5 text-[11px] font-bold">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            <span>{SO.admin.backupStatusSuccess}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-expired text-expired-text px-2 py-0.5 text-[11px] font-bold">
                            <XCircle className="h-3 w-3" aria-hidden="true" />
                            <span>{b.status === 'failed' ? SO.admin.backupStatusFailed : SO.admin.backupStatusRunning}</span>
                          </span>
                        )}
                        <span>{new Date(b.startedAt).toLocaleString()}</span>
                      </div>
                      <div className="text-muted mt-0.5 break-all">
                        {b.fileName || '—'} · {(b.sizeBytes / 1024).toFixed(1)} KB ·{' '}
                        {b.copyStatus === 'copied'
                          ? SO.admin.backupCopyCopied
                          : b.copyStatus === 'failed'
                            ? SO.admin.backupCopyFailed
                            : SO.admin.backupCopyNotConfigured}
                      </div>
                      {b.error && <div className="text-expired mt-0.5">{b.error}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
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

      {tab === 'barcode-catalogue' && (
        <div className="space-y-3">
          <h3 className="font-bold text-sm">{SO.admin.barcodeCatalogueTitle}</h3>
          {barcodeCatalogue.length === 0 ? <p className="text-sm text-muted">{SO.admin.barcodeCatalogueEmpty}</p> : (
            <div className="space-y-2">
              {barcodeCatalogue.map(entry => (
                <div key={entry.barcode} className="bg-card rounded-xl p-4 border border-slate-200">
                  {barcodeCatalogueDraft?.barcode === entry.barcode ? (
                    <form onSubmit={saveBarcodeCatalogueEntry} className="space-y-2">
                      <code className="block text-xs break-all text-muted">{entry.barcode}</code>
                      <input required maxLength={200} aria-label={SO.admin.barcodeCatalogueName} placeholder={SO.admin.barcodeCatalogueName} value={barcodeCatalogueDraft.name} onChange={event => setBarcodeCatalogueDraft(prev => ({ ...prev, name: event.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                      <input maxLength={80} aria-label={SO.admin.barcodeCatalogueStrength} placeholder={SO.admin.barcodeCatalogueStrength} value={barcodeCatalogueDraft.strength} onChange={event => setBarcodeCatalogueDraft(prev => ({ ...prev, strength: event.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                      <input required maxLength={80} aria-label={SO.admin.barcodeCatalogueForm} placeholder={SO.admin.barcodeCatalogueForm} value={barcodeCatalogueDraft.form} onChange={event => setBarcodeCatalogueDraft(prev => ({ ...prev, form: event.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                      <div className="flex gap-2">
                        <button type="submit" disabled={barcodeCatalogueSaving} className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{SO.admin.barcodeCatalogueSave}</button>
                        <button type="button" disabled={barcodeCatalogueSaving} onClick={() => setBarcodeCatalogueDraft(null)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold">{SO.admin.barcodeCatalogueCancel}</button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <strong>{entry.name}</strong>
                        <div className="text-xs text-muted">{entry.strength || '—'} · {entry.form}</div>
                        <code className="block text-xs break-all text-muted">{entry.barcode}</code>
                      </div>
                      <button type="button" onClick={() => setBarcodeCatalogueDraft({ ...entry })} className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold">{SO.admin.barcodeCatalogueEdit}</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
