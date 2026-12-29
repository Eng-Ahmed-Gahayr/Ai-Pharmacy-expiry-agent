import { useEffect, useState, useCallback, useRef } from 'react';
import {
  Sparkles,
  CheckCircle2,
  XCircle,
  Wrench,
  Send,
  Paperclip,
  Edit3,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { apiRequest } from '../api';
import { decodeBarcodeImage } from '../barcodeReader';
import { SO } from '../so';

function DraftCard({ draft, disabled, onConfirm, onCancel, onUpdated }) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const p = draft.payload || {};
  const [medicineName, setMedicineName] = useState(p.medicineName || draft.medicineName || '');
  const [strength, setStrength] = useState(p.strength || '');
  const [category, setCategory] = useState(p.category || '');
  const [batchNo, setBatchNo] = useState(p.batchNo || draft.batchNo || '');
  const [quantity, setQuantity] = useState(
    draft.kind === 'register_batch'
      ? (p.quantity != null ? String(p.quantity) : '')
      : draft.kind === 'restock_request'
        ? (p.requestedQuantity != null ? String(p.requestedQuantity) : '')
        : (draft.quantity != null ? String(draft.quantity) : '')
  );
  const [expiryDate, setExpiryDate] = useState(p.expiryDate || '');
  const [supplier, setSupplier] = useState(p.supplier || '');
  const [purchasePrice, setPurchasePrice] = useState(p.purchasePrice != null ? String(p.purchasePrice) : '');
  const [actionType, setActionType] = useState(draft.type || 'removed');
  const [note, setNote] = useState(draft.note || '');

  const missing = Array.isArray(draft.missingFields) ? draft.missingFields : [];
  const canConfirm = !disabled && missing.length === 0;

  async function saveEdit(e) {
    e.preventDefault();
    setErr('');
    setSaving(true);
    try {
      const body = draft.kind === 'register_batch'
        ? {
          payload: {
            medicineName: medicineName.trim(),
            strength: strength.trim(),
            category: category.trim(),
            batchNo: batchNo.trim().toUpperCase(),
            quantity: quantity === '' ? '' : Number(quantity),
            expiryDate: expiryDate.trim(),
            supplier: supplier.trim(),
            purchasePrice: purchasePrice === '' ? '' : Number(purchasePrice),
          },
        }
        : draft.kind === 'restock_request'
          ? {
            payload: {
              requestedQuantity: quantity === '' ? '' : Number(quantity),
              supplier: supplier.trim(),
              note: note.trim(),
            },
          }
          : {
          type: actionType,
          quantity: actionType === 'set_quantity' ? (quantity === '' ? '' : Number(quantity)) : undefined,
          note: note.trim(),
        };
      const res = await apiRequest(`/agent/proposals/${draft.id}`, { method: 'PATCH', body });
      setEditing(false);
      if (onUpdated) onUpdated(res.item);
    } catch (error) {
      setErr(error.message || SO.genericError);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border-2 border-primary/30 bg-slate-50 p-3.5 space-y-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-primary">
          {draft.kind === 'register_batch'
            ? SO.agent.chatKindRegister
            : draft.kind === 'restock_request' ? SO.agent.chatKindRestock : SO.agent.chatKindAction}
        </span>
        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-soon text-soon-text">
          {SO.agent.chatDraftBadge}
        </span>
      </div>

      {missing.length > 0 && (
        <div className="rounded-lg bg-amber-100 border border-amber-300 text-amber-950 px-2.5 py-2 text-xs flex items-start gap-1.5">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <strong>{SO.agent.chatMissingLabel}</strong>{' '}
            {missing.map(f => SO.agent.chatFieldLabels[f] || f).join(', ')}
          </div>
        </div>
      )}

      {err && <div className="rounded-lg bg-red-50 text-red-900 px-2.5 py-1.5 text-xs">{err}</div>}

      {!editing ? (
        draft.kind === 'register_batch' ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            {draft.barcodeSource === 'catalogue' && <div className="col-span-2"><span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-950">{SO.addBatch.barcode.verifyName}</span></div>}
            <div><span className="text-muted">{SO.agent.chatFieldLabels.medicineName}:</span> <strong>{p.medicineName || '—'} {p.strength || ''}</strong></div>
            <div><span className="text-muted">{SO.agent.chatFieldLabels.category}:</span> <strong>{p.category || '—'}</strong></div>
            {p.barcode && <div className="col-span-2"><span className="text-muted">{SO.agent.chatFieldLabels.barcode}:</span> <code className="break-all">{p.barcode}</code></div>}
            <div><span className="text-muted">{SO.agent.chatFieldLabels.batchNo}:</span> <strong>{p.batchNo || '—'}</strong></div>
            <div><span className="text-muted">{SO.agent.chatFieldLabels.quantity}:</span> <strong>{p.quantity != null ? p.quantity : '—'}</strong></div>
            <div><span className="text-muted">{SO.agent.chatFieldLabels.expiryDate}:</span> <strong>{p.resolvedExpiryDate || p.expiryDate || '—'}</strong></div>
            <div><span className="text-muted">{SO.agent.chatFieldLabels.purchasePrice}:</span> <strong>{p.purchasePrice != null ? `$${p.purchasePrice}` : '—'}</strong></div>
            {p.supplier && <div className="col-span-2"><span className="text-muted">{SO.agent.chatFieldLabels.supplier}:</span> <strong>{p.supplier}</strong></div>}
          </div>
        ) : draft.kind === 'restock_request' ? (
          <div className="text-xs space-y-0.5">
            <div className="font-bold">{p.medicineName || draft.medicineName} {p.strength || ''}</div>
            <div>{SO.stock.available}: <strong>{p.availableQuantity ?? '—'}</strong> · {SO.stock.threshold}: <strong>{p.lowStockThreshold ?? '—'}</strong></div>
            <div>{SO.stock.requestedQuantity}: <strong>{p.requestedQuantity ?? '—'}</strong></div>
            {p.supplier && <div>{SO.agent.chatFieldLabels.supplier}: <strong>{p.supplier}</strong></div>}
            {p.note && <div className="text-muted">{p.note}</div>}
          </div>
        ) : (
          <div className="text-xs space-y-0.5">
            <div className="font-bold">{draft.medicineName} ({draft.batchNo})</div>
            <div>
              {SO.agent.actionType}: <strong>{SO.agent.chatActionLabels[draft.type] || draft.type}</strong>
              {draft.type === 'set_quantity' && (
                <> · {SO.batches.qtyLabel}: <strong>{draft.quantity != null ? draft.quantity : '—'}</strong></>
              )}
            </div>
            {draft.note && <div className="text-muted">{draft.note}</div>}
          </div>
        )
      ) : (
        <form onSubmit={saveEdit} className="space-y-2">
          {draft.kind === 'register_batch' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {draft.barcodeSource === 'catalogue' && <p className="sm:col-span-2 text-xs font-bold text-amber-900">{SO.addBatch.barcode.verifyName}</p>}
              <input value={medicineName} onChange={e => setMedicineName(e.target.value)} placeholder={SO.agent.chatFieldLabels.medicineName} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
              <input value={strength} onChange={e => setStrength(e.target.value)} placeholder={SO.addBatch.strengthPlaceholder} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
              <input value={category} onChange={e => setCategory(e.target.value)} placeholder={SO.agent.chatFieldLabels.category} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
              <input value={batchNo} onChange={e => setBatchNo(e.target.value.toUpperCase())} placeholder={SO.agent.chatFieldLabels.batchNo} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm uppercase" />
              <input type="number" min="0" step="1" value={quantity} onChange={e => setQuantity(e.target.value)} placeholder={SO.agent.chatFieldLabels.quantity} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
              <input value={expiryDate} onChange={e => setExpiryDate(e.target.value)} placeholder="YYYY-MM / YYYY-MM-DD" className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
              <input value={supplier} onChange={e => setSupplier(e.target.value)} placeholder={SO.addBatch.supplier} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
              <input type="number" min="0" step="0.01" value={purchasePrice} onChange={e => setPurchasePrice(e.target.value)} placeholder={SO.addBatch.purchasePrice} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
            </div>
          ) : draft.kind === 'restock_request' ? (
            <div className="space-y-2">
              <label className="block text-xs font-semibold">{SO.stock.requestedQuantity}</label>
              <input type="number" min="1" step="1" value={quantity} onChange={e => setQuantity(e.target.value)} placeholder={SO.stock.requestedQuantity} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
              <input value={supplier} onChange={e => setSupplier(e.target.value)} placeholder={SO.agent.chatFieldLabels.supplier} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
              <input value={note} onChange={e => setNote(e.target.value)} placeholder={SO.agent.chatFieldLabels.note} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
            </div>
          ) : (
            <div className="space-y-2">
              <select value={actionType} onChange={e => setActionType(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm">
                <option value="set_quantity">{SO.agent.chatActionLabels.set_quantity}</option>
                <option value="finished">{SO.agent.chatActionLabels.finished}</option>
                <option value="removed">{SO.agent.chatActionLabels.removed}</option>
              </select>
              {actionType === 'set_quantity' && (
                <input type="number" min="0" step="1" value={quantity} onChange={e => setQuantity(e.target.value)} placeholder={SO.batches.newQtyLabel} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
              )}
              <input value={note} onChange={e => setNote(e.target.value)} placeholder={SO.batches.noteLabel} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm" />
            </div>
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={saving || disabled} className="rounded-lg bg-primary text-white font-semibold px-3 py-1.5 text-sm disabled:opacity-50">
              {saving ? SO.saving : SO.agent.chatSaveDraft}
            </button>
            <button type="button" onClick={() => setEditing(false)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold">
              {SO.cancel}
            </button>
          </div>
        </form>
      )}

      {!editing && (
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => onConfirm(draft)}
            className="inline-flex items-center gap-1 rounded-lg bg-primary text-white font-bold px-3.5 py-2 text-sm disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>{SO.agent.chatConfirmButton}</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-300 text-ink font-semibold px-3.5 py-2 text-sm disabled:opacity-50"
          >
            <Edit3 className="h-4 w-4" aria-hidden="true" />
            <span>{SO.agent.chatEditButton}</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onCancel(draft.id)}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-200 text-ink font-semibold px-3.5 py-2 text-sm disabled:opacity-50"
          >
            <XCircle className="h-4 w-4" aria-hidden="true" />
            <span>{SO.agent.chatCancelDraft}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default function AgentPage({ disabled, onChanged, initialMessage = '', onInitialMessageUsed }) {
  const [summary, setSummary] = useState(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [toolResult, setToolResult] = useState(null);
  const [batches, setBatches] = useState([]);
  const [proposals, setProposals] = useState([]);

  // Chat state (A4/A5)
  const [activeTab, setActiveTab] = useState('chat');
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [chatBarcode, setChatBarcode] = useState('');
  const [chatBarcodeFormat, setChatBarcodeFormat] = useState('');
  const [chatBarcodeNotice, setChatBarcodeNotice] = useState('');
  const [barcodeDecoding, setBarcodeDecoding] = useState(false);
  const [sending, setSending] = useState(false);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const scrollBoxRef = useRef(null);
  const stickToBottomRef = useRef(true);

  // Manual fallback proposal form state (A3)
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

  useEffect(() => {
    if (!initialMessage) return;
    setActiveTab('chat');
    setInput(initialMessage);
    if (onInitialMessageUsed) onInitialMessageUsed();
  }, [initialMessage, onInitialMessageUsed]);

  const handleChatScroll = useCallback(() => {
    const el = scrollBoxRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distance < 80;
    stickToBottomRef.current = atBottom;
    if (atBottom) setShowScrollBtn(false);
  }, []);

  const scrollToBottom = useCallback((behavior = 'smooth') => {
    const el = scrollBoxRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    stickToBottomRef.current = true;
    setShowScrollBtn(false);
  }, []);

  useEffect(() => {
    if (activeTab !== 'chat') return;
    if (stickToBottomRef.current) {
      scrollToBottom(messages.length <= 1 ? 'auto' : 'smooth');
    } else if (messages.length > 0) {
      setShowScrollBtn(true);
    }
  }, [messages, sending, activeTab, scrollToBottom]);

  async function handleChatImage(file) {
    if (!file) return;
    setError('');
    setChatBarcode('');
    setChatBarcodeFormat('');
    setChatBarcodeNotice(SO.agent.chatBarcodeScanning);
    setBarcodeDecoding(true);
    try {
      const decoded = await decodeBarcodeImage(file);
      setChatBarcode(decoded.barcode);
      setChatBarcodeFormat(decoded.format);
      setChatBarcodeNotice(SO.agent.chatBarcodeFound);
    } catch (err) {
      setChatBarcode('');
      setChatBarcodeFormat('');
      if (err.code === 'INVALID_IMAGE_TYPE') setChatBarcodeNotice(SO.agent.chatBarcodeImageType);
      else if (err.code === 'IMAGE_TOO_LARGE') setChatBarcodeNotice(SO.agent.chatBarcodeImageTooLarge);
      else if (err.code === 'INVALID_BARCODE_CHECK_DIGIT') setChatBarcodeNotice(SO.agent.chatBarcodeInvalid);
      else setChatBarcodeNotice(SO.agent.chatBarcodeNotFound);
    } finally {
      setBarcodeDecoding(false);
    }
  }

  async function sendChatMessage(overrideText) {
    const text = (overrideText !== undefined ? overrideText : input).trim();
    const barcode = chatBarcode.trim();
    const barcodeMessage = Boolean(barcode) || /(?<!\d)\d{8,14}(?!\d)/.test(text);
    if ((!text && !barcode) || sending || barcodeDecoding) return;

    setError('');
    setMsg('');
    const historyForApi = messages
      .filter(m => m.text && !m.barcodeMessage)
      .slice(-12)
      .map(m => ({ role: m.role, text: m.text }));

    // Sending a message from the user always pins back to bottom to show their message and reply.
    stickToBottomRef.current = true;
    setMessages(prev => [
      ...prev,
      { role: 'user', text: text || `${SO.agent.chatBarcodeLabel}: ${barcode}`, barcodeMessage },
    ]);
    if (overrideText === undefined) setInput('');
    setSending(true);

    try {
      const res = await apiRequest('/agent/chat', {
        method: 'POST',
        body: {
          message: text,
          messages: historyForApi,
          ...(barcode ? { barcode, barcodeFormat: chatBarcodeFormat } : {}),
        },
      });
      setChatBarcode('');
      setChatBarcodeFormat('');
      setChatBarcodeNotice('');

      setMessages(prev => [
        ...prev,
        {
          role: 'model',
          text: res.reply || SO.genericError,
          failed: !res.ok,
          reason: res.reason || null,
          draftIds: (res.drafts || []).map(d => d.id),
        },
      ]);
      if (res.drafts && res.drafts.length > 0) {
        await load();
      }
    } catch (err) {
      if (err.code === 'INVALID_BARCODE_CHECK_DIGIT') setChatBarcodeNotice(SO.agent.chatBarcodeInvalid);
      setMessages(prev => [
        ...prev,
        { role: 'model', text: err.message || SO.agent.chatDraftNotConfigured, failed: true },
      ]);
    } finally {
      setSending(false);
    }
  }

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

  async function confirmProposal(draft) {
    setError('');
    setMsg('');
    try {
      await apiRequest(`/agent/proposals/${draft.id}/confirm`, { method: 'POST', body: { confirm: true } });
      setMsg(draft.kind === 'register_batch'
        ? SO.agent.chatDraftConfirmedRegister
        : draft.kind === 'restock_request' ? SO.agent.chatDraftConfirmedRestock : SO.agent.proposalConfirmed);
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

  async function handleDraftUpdated() {
    setMsg(SO.agent.chatDraftUpdated);
    await load();
  }

  const proposalById = new Map(proposals.map(p => [p.id, p]));

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
      <div className="shrink-0 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold flex items-center gap-1.5 leading-tight">
            <Sparkles className="h-5 w-5 text-ai shrink-0" aria-hidden="true" />
            <span className="truncate">{SO.agent.title}</span>
          </h2>
          <p className="text-[11px] text-muted truncate">{SO.agent.safetyNote}</p>
        </div>
        <div className="shrink-0 flex gap-1 bg-slate-200/70 p-0.5 rounded-xl">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`px-3 py-1.5 text-xs font-bold rounded-lg min-h-[36px] ${
              activeTab === 'chat' ? 'bg-ai text-white' : 'text-ink'
            }`}
          >
            {SO.agent.chatTab}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('tools')}
            className={`px-3 py-1.5 text-xs font-bold rounded-lg min-h-[36px] ${
              activeTab === 'tools' ? 'bg-primary text-white' : 'text-ink'
            }`}
          >
            {SO.agent.toolsTab}{proposals.length > 0 ? ` (${proposals.length})` : ''}
          </button>
        </div>
      </div>

      {msg && <div role="status" className="shrink-0 rounded-xl bg-green-50 border border-green-200 text-green-900 px-3 py-2 text-xs">{msg}</div>}
      {error && <div role="alert" className="shrink-0 rounded-xl bg-red-50 border border-red-200 text-red-900 px-3 py-2 text-xs">{error}</div>}

      {/* A4/A5 Fixed-height Kaaliye Somali Chat Panel */}
      {activeTab === 'chat' ? (
        <div className="relative flex-1 min-h-0 bg-card rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="shrink-0 px-3 py-2 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-bold text-sm leading-tight truncate">{SO.agent.chatTitle}</h3>
              {!geminiConfigured && <p className="text-[11px] text-muted">{SO.notConfigured}</p>}
            </div>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => { setMessages([]); setShowScrollBtn(false); stickToBottomRef.current = true; }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-ink px-2 py-1 min-h-[34px]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{SO.agent.chatClear}</span>
              </button>
            )}
          </div>

          <div
            ref={scrollBoxRef}
            onScroll={handleChatScroll}
            className="flex-1 min-h-0 p-3 space-y-3 overflow-y-auto overscroll-contain bg-canvas/50"
          >
            {messages.length === 0 ? (
              <div className="space-y-3">
                <p className="text-sm text-muted">{SO.agent.chatEmpty}</p>
                <div className="flex flex-wrap gap-2">
                  {[SO.dashboard.prioritiesTitle, SO.agent.chatQuick1, SO.agent.chatQuick2, SO.agent.chatQuick3].map(q => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendChatMessage(q)}
                      className="rounded-full bg-white border border-slate-300 px-3 py-1.5 text-xs font-semibold text-ink hover:border-primary min-h-[36px]"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m, idx) => (
                <div key={idx} className="space-y-2">
                  <div className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-line break-words ${
                        m.role === 'user'
                          ? 'bg-primary text-white rounded-br-sm'
                          : m.failed
                            ? 'bg-amber-50 border border-amber-300 text-amber-950 rounded-bl-sm'
                            : 'bg-white border border-slate-200 text-ink rounded-bl-sm'
                      }`}
                    >
                      {m.photoName && (
                        <div className="text-xs opacity-85 mb-1 flex items-center gap-1">
                          <Paperclip className="h-3 w-3" aria-hidden="true" />
                          <span>{m.photoName}</span>
                        </div>
                      )}
                      {m.text}
                    </div>
                  </div>
                  {Array.isArray(m.draftIds) && m.draftIds.map(id => {
                    const d = proposalById.get(id);
                    if (!d) return null;
                    return (
                      <DraftCard
                        key={d.id}
                        draft={d}
                        disabled={disabled}
                        onConfirm={confirmProposal}
                        onCancel={cancelProposal}
                        onUpdated={handleDraftUpdated}
                      />
                    );
                  })}
                </div>
              ))
            )}
            {sending && (
              <div className="text-xs text-muted italic">{SO.agent.chatSending}</div>
            )}
          </div>

          {showScrollBtn && (
            <button
              type="button"
              onClick={() => scrollToBottom('smooth')}
              className="absolute bottom-[74px] right-3 rounded-full bg-primary text-white text-xs font-bold px-3 py-1.5 shadow-md min-h-[34px]"
            >
              ↓ {SO.agent.scrollDown}
            </button>
          )}

          <form
            onSubmit={e => { e.preventDefault(); sendChatMessage(); }}
            className="shrink-0 p-2.5 border-t border-slate-100 bg-white space-y-1.5"
          >
            {chatBarcodeNotice && (
              <div role="status" className="rounded-lg bg-blue-50 border border-blue-200 text-blue-950 px-3 py-2 text-xs space-y-1.5">
                <p>{barcodeDecoding ? SO.agent.chatBarcodeScanning : chatBarcodeNotice}</p>
                {(chatBarcode || chatBarcodeNotice === SO.agent.chatBarcodeNotFound || chatBarcodeNotice === SO.agent.chatBarcodeInvalid) && (
                  <label className="block space-y-1">
                    <span className="font-semibold">{SO.agent.chatBarcodeInputLabel}</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={128}
                      disabled={sending || barcodeDecoding}
                      value={chatBarcode}
                      onChange={event => {
                        setChatBarcode(event.target.value);
                        setChatBarcodeFormat('');
                      }}
                      placeholder={SO.agent.chatBarcodePlaceholder}
                      className="w-full rounded-lg border border-blue-300 bg-white px-2.5 py-2 text-sm"
                    />
                  </label>
                )}
              </div>
            )}
            <div className="flex items-end gap-2">
              <label
                title={SO.agent.chatAttachPhoto}
                className={`shrink-0 inline-flex items-center justify-center rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-ink h-[46px] w-[46px] ${barcodeDecoding ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}
              >
                <Paperclip className="h-5 w-5" aria-hidden="true" />
                <span className="sr-only">{SO.agent.chatAttachPhoto}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  disabled={disabled || sending || barcodeDecoding}
                  onChange={e => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) handleChatImage(f);
                  }}
                />
              </label>
              <input
                type="text"
                value={input}
                onChange={e => setInput(e.target.value)}
                placeholder={SO.agent.chatPlaceholder}
                className="flex-1 min-w-0 rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <button
                type="submit"
                disabled={sending || barcodeDecoding || (!input.trim() && !chatBarcode.trim())}
                className="shrink-0 inline-flex items-center justify-center gap-1 rounded-xl bg-primary hover:bg-primary-hover text-white font-bold px-4 h-[46px] text-sm disabled:opacity-50"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">{SO.agent.chatSend}</span>
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pb-2">
          {/* Pending draft cards (A3/A5) */}
          <div className="bg-card rounded-2xl p-4 border border-slate-200 space-y-3">
            <h3 className="font-bold text-sm">{SO.agent.proposalsTitle}</h3>
            {proposals.length === 0 ? (
              <p className="text-sm text-muted">{SO.agent.noProposals}</p>
            ) : (
              <div className="space-y-2.5">
                {proposals.map(p => (
                  <DraftCard
                    key={p.id}
                    draft={p}
                    disabled={disabled}
                    onConfirm={confirmProposal}
                    onCancel={cancelProposal}
                    onUpdated={handleDraftUpdated}
                  />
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

          {/* Daily Somali Summary (A2) */}
          <div className="bg-card rounded-2xl p-4 border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-sm">{SO.dashboard.summaryTitle}</h3>
              {!geminiConfigured && <span className="text-xs text-muted">{SO.notConfigured}</span>}
            </div>
            {summary && <p className="text-sm whitespace-pre-line">{summary.summaryText}</p>}
            <button disabled={disabled} onClick={runSummary} className="rounded-xl bg-ai hover:bg-ai-hover text-white font-semibold px-4 py-2 text-sm disabled:opacity-50">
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
        </div>
      )}
    </div>
  );
}
