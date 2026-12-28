import { useEffect, useState, useCallback } from 'react';
import { UserPlus } from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';

export default function StaffPage({ disabled }) {
  const [items, setItems] = useState([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiRequest('/staff');
      setItems(res.items || []);
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function createStaff(e) {
    e.preventDefault();
    setMsg('');
    setError('');
    try {
      await apiRequest('/staff', { method: 'POST', body: { name, email, password } });
      setName('');
      setEmail('');
      setPassword('');
      setMsg(SO.staff.created);
      await load();
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  async function toggleActive(item) {
    try {
      await apiRequest(`/staff/${item.id}`, { method: 'PATCH', body: { active: !item.active } });
      await load();
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  async function resetPassword(item) {
    const newPassword = window.prompt(SO.staff.newPasswordPrompt);
    if (!newPassword) return;
    setMsg('');
    setError('');
    try {
      await apiRequest(`/staff/${item.id}/reset-password`, { method: 'POST', body: { newPassword } });
      setMsg(SO.staff.passwordResetDone);
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  return (
    <div className="space-y-4 max-w-xl mx-auto">
      <h2 className="text-xl font-bold">{SO.staff.title}</h2>
      {msg && <div role="status" className="rounded-xl bg-green-50 text-green-900 p-3 text-sm">{msg}</div>}
      {error && <div role="alert" className="rounded-xl bg-red-50 text-red-900 p-3 text-sm">{error}</div>}

      <form onSubmit={createStaff} className="bg-card rounded-2xl p-4 border border-slate-200 space-y-3">
        <h3 className="font-bold text-sm flex items-center gap-1.5">
          <UserPlus className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>{SO.staff.addTitle}</span>
        </h3>
        <input type="text" required disabled={disabled} placeholder={SO.staff.name} value={name} onChange={e => setName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base" />
        <input type="email" required disabled={disabled} placeholder={SO.staff.email} value={email} onChange={e => setEmail(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base" />
        <input type="password" required minLength={8} disabled={disabled} placeholder={SO.staff.password} value={password} onChange={e => setPassword(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base" />
        <button type="submit" disabled={disabled} className="w-full rounded-xl bg-primary text-white font-bold py-2.5 disabled:opacity-50">
          {SO.staff.create}
        </button>
      </form>

      <div className="space-y-2">
        {items.length === 0 ? (
          <div className="bg-card rounded-2xl p-5 text-center text-muted text-sm border border-slate-200">{SO.staff.empty}</div>
        ) : items.map(s => (
          <div key={s.id} className="bg-card rounded-xl p-4 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-bold">{s.name}</div>
                <div className="text-xs text-muted">{s.email}</div>
              </div>
              <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${s.active ? 'bg-normal text-white' : 'bg-slate-500 text-white'}`}>
                {s.active ? SO.staff.active : SO.staff.disabled}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button disabled={disabled} onClick={() => toggleActive(s)} className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold disabled:opacity-50">
                {s.active ? SO.staff.disable : SO.staff.enable}
              </button>
              <button disabled={disabled} onClick={() => resetPassword(s)} className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold disabled:opacity-50">
                {SO.staff.resetPassword}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
