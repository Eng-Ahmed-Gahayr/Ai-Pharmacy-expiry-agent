import { useEffect, useState, useCallback } from 'react';
import { Sparkles, CheckCircle2, XCircle, Wrench } from 'lucide-react';
import { apiRequest } from '../api';
import { SO } from '../so';

export default function AgentPage({ disabled, onChanged }) {
  const [summary, setSummary] = useState(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [toolResult, setToolResult] = useState(null);
  const [batches, setBatches] = useState([]);
  const [proposals, setProposals] = useState([]);

  const [batchId, setBatchId] = useState('');
  const [type, setType] = useState('removed');
  const [quantity, setQuantity] = useState('0');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [sRes, bRes, pRes] = await Promise.all([
        apiRequest('/agent/summary'),
        apiRequest('/batches'),
        apiRequest('/agent/proposals'),
      ]);
      setSummary(sRes.summary);
      setGeminiConfigured(Boolean(sRes.geminiConfigured));
      const list = bRes.items || [];
      setBatches(list);
      if (list.length > 0) setBatchId(prev => prev || list[0].id);
      setProposals(pRes.items || []);
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function runSummary() {
    setError('');
    setMsg('');
    try {
      const res = await apiRequest('/agent/summary/generate', { method: 'POST' });
      setSummary(res.summary);
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  async function runTool(name) {
    setError('');
    try {
      const body = name === 'expiring' ? { withinDays: 30 } : {};
      const res = await apiRequest(`/agent/tools/${name}`, { method: 'POST', body });
      setToolResult(res);
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  async function createProposal(e) {
    e.preventDefault();
    setError('');
    setMsg('');
    try {
      await apiRequest('/agent/proposals', {
        method: 'POST',
        body: {
          batchId,
          type,
          quantity: type === 'set_quantity' ? Number(quantity) : undefined,
          note,
        },
      });
      setNote('');
      setMsg(SO.agent.proposalCreated);
      await load();
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  async function confirmProposal(id) {
    setError('');
    setMsg('');
    try {
      await apiRequest(`/agent/proposals/${id}/confirm`, { method: 'POST', body: { confirm: true } });
      setMsg(SO.agent.proposalConfirmed);
      await load();
      if (onChanged) onChanged();
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  async function cancelProposal(id) {
    setError('');
    setMsg('');
    try {
      await apiRequest(`/agent/proposals/${id}/cancel`, { method: 'POST' });
      setMsg(SO.agent.proposalCancelled);
      await load();
    } catch (err) {
      setError(err.message || SO.genericError);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-primary" aria-hidden="true" />
          <span>{SO.agent.title}</span>
        </h2>
        <p className="text-xs text-muted mt-1">{SO.agent.safetyNote}</p>
      </div>

      {msg && <div role="status" className="rounded-xl bg-green-50 text-green-900 p-3 text-sm">{msg}</div>}
      {error && <div role="alert" className="rounded-xl bg-red-50 text-red-900 p-3 text-sm">{error}</div>}

      {/* Daily Somali Summary (A2) */}
      <div className="bg-card rounded-2xl p-4 border border-slate-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-sm">{SO.dashboard.summaryTitle}</h3>
          {!geminiConfigured && <span className="text-xs text-muted">{SO.notConfigured}</span>}
        </div>
        {summary && <p className="text-sm whitespace-pre-line">{summary.summaryText}</p>}
        <button disabled={disabled} onClick={runSummary} className="rounded-xl bg-primary text-white font-semibold px-4 py-2 text-sm disabled:opacity-50">
          {SO.agent.generateSummary}
        </button>
      </div>

      {/* Read-only tools (A1) */}
      <div className="bg-card rounded-2xl p-4 border border-slate-200 space-y-3">
        <h3 className="font-bold text-sm flex items-center gap-1.5">
          <Wrench className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>{SO.agent.toolsTitle}</span>
        </h3>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => runTool('expiring')} className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold">
            {SO.agent.toolExpiring}
          </button>
          <button onClick={() => runTool('actions')} className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold">
            {SO.agent.toolActions}
          </button>
          <button onClick={() => runTool('report')} className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold">
            {SO.agent.toolReport}
          </button>
        </div>
        {toolResult && (
          <pre className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 overflow-x-auto max-h-60">
            {JSON.stringify(toolResult, null, 2)}
          </pre>
        )}
      </div>

      {/* Confirmed proposals (A3) */}
      <div className="bg-card rounded-2xl p-4 border border-slate-200 space-y-3">
        <h3 className="font-bold text-sm">{SO.agent.proposalsTitle}</h3>
        {proposals.length === 0 ? (
          <p className="text-sm text-muted">{SO.agent.noProposals}</p>
        ) : (
          <div className="space-y-2">
            {proposals.map(p => (
              <div key={p.id} className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                <div>
                  <div className="font-bold">{p.medicineName} ({p.batchNo}) — {p.type}</div>
                  {p.quantity != null && <div className="text-xs text-muted">{SO.batches.qtyLabel}: {p.quantity}</div>}
                  {p.note && <div className="text-xs text-muted">{p.note}</div>}
                </div>
                <div className="flex gap-2">
                  <button
                    disabled={disabled}
                    onClick={() => confirmProposal(p.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-primary text-white font-semibold px-3 py-1.5 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>{SO.confirm}</span>
                  </button>
                  <button
                    disabled={disabled}
                    onClick={() => cancelProposal(p.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 text-ink font-semibold px-3 py-1.5 disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    <span>{SO.cancel}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={createProposal} className="pt-3 border-t border-slate-100 space-y-2.5">
          <h4 className="font-semibold text-xs text-muted">{SO.agent.createProposalTitle}</h4>
          <select disabled={disabled} value={batchId} onChange={e => setBatchId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
            {batches.map(b => (
              <option key={b.id} value={b.id}>{b.medicineName} ({b.batchNo}) — {b.quantity}</option>
            ))}
          </select>
          <select disabled={disabled} value={type} onChange={e => setType(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
            <option value="removed">{SO.batches.actionRemove}</option>
            <option value="finished">{SO.batches.actionFinish}</option>
            <option value="set_quantity">{SO.batches.actionSetQty}</option>
          </select>
          {type === 'set_quantity' && (
            <input type="number" min="0" step="1" disabled={disabled} value={quantity} onChange={e => setQuantity(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          )}
          <input type="text" disabled={disabled} placeholder={SO.batches.noteLabel} value={note} onChange={e => setNote(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <button type="submit" disabled={disabled || !batchId} className="rounded-xl bg-slate-800 text-white font-semibold px-4 py-2 text-sm disabled:opacity-50">
            {SO.agent.proposeButton}
          </button>
        </form>
      </div>
    </div>
  );
}
