import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Save,
  Send,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react';
import { apiRequest, downloadFile } from '../api';
import { decodeBarcodeImage } from '../barcodeReader';
import { resizeImageForUpload } from '../imageResize';
import { SO } from '../so';

const EMPTY_DRAFT = {
  medicineName: '',
  strength: '',
  category: '',
  batchNo: '',
  quantity: '',
  expiryDate: '',
  supplier: '',
  purchasePrice: '',
};

// Client-side preview only; authoritative calculation always runs on the server (server/expiry.js).
function previewExpiry(text) {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(String(text || '').trim());
  if (!m) return null;
  const [y, mo] = [+m[1], +m[2]];
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const d = m[3] ? +m[3] : last;
  if (d < 1 || d > last) return null;
  return `${m[1]}-${m[2]}-${String(d).padStart(2, '0')}`;
}

function fillTemplate(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) => vars[key] ?? '');
}

function computeMissingFields(draft) {
  const missing = [];
  if (!String(draft?.medicineName || '').trim()) missing.push('medicineName');
  if (!String(draft?.category || '').trim()) missing.push('category');
  if (!String(draft?.batchNo || '').trim()) missing.push('batchNo');
  if (!/^\d+$/.test(String(draft?.quantity ?? '').trim())) missing.push('quantity');
  if (!previewExpiry(draft?.expiryDate)) missing.push('expiryDate');
  return missing;
}

export default function AddBatchPage({ disabled, geminiConfigured, onSaved }) {
  // AI-driven draft (single source of truth for the Add page)
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [strengthConflict, setStrengthConflict] = useState(null);
  const [chatMessages, setChatMessages] = useState([{ role: 'assistant', text: SO.addBatch.intake.greeting }]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const chatScrollRef = useRef(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Optional barcode/photo/invoice/Excel intake
  const [barcode, setBarcode] = useState('');
  const [barcodeSource, setBarcodeSource] = useState('');
  const [barcodeScanOpen, setBarcodeScanOpen] = useState(false);
  const [barcodeBusy, setBarcodeBusy] = useState(false);
  const [barcodeImageBusy, setBarcodeImageBusy] = useState(false);
  const [manualBarcode, setManualBarcode] = useState('');
  const [barcodeMsg, setBarcodeMsg] = useState('');
  const [barcodeErr, setBarcodeErr] = useState('');
  const videoRef = useRef(null);
  const scannerControlsRef = useRef(null);
  const barcodeHandledRef = useRef(false);

  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState('');

  // Excel import state (B8)
  const [excelBusy, setExcelBusy] = useState(false);
  const [excelPreview, setExcelPreview] = useState(null);
  const [excelMsg, setExcelMsg] = useState('');
  const [excelErr, setExcelErr] = useState('');

  // Invoice photo import state (S2)
  const [invBusy, setInvBusy] = useState(false);
  const [invPreview, setInvPreview] = useState(null);
  const [invRows, setInvRows] = useState([]);
  const [invMsg, setInvMsg] = useState('');
  const [invErr, setInvErr] = useState('');

  const missingFields = computeMissingFields(draft);
  const resolvedPreview = draft.resolvedExpiryDate || previewExpiry(draft.expiryDate);
  const draftHasAny = Object.values(EMPTY_DRAFT).some(key => String(draft[key] || '').trim() !== '');

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chatMessages, chatBusy]);

  useEffect(() => {
    if (!barcodeScanOpen) return undefined;

    let active = true;
    let reader = null;
    barcodeHandledRef.current = false;

    async function startReader() {
      try {
        const [{ BrowserMultiFormatReader }, { BarcodeFormat }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        if (!active) return;

        reader = new BrowserMultiFormatReader();
        reader.possibleFormats = [
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.DATA_MATRIX,
        ];

        const controls = await reader.decodeFromVideoDevice(undefined, videoRef.current, (result, _error, activeControls) => {
          if (!result || barcodeHandledRef.current) return;
          barcodeHandledRef.current = true;
          activeControls.stop();
          scannerControlsRef.current = null;
          setBarcodeScanOpen(false);
          handleBarcodeResult(result.getText(), BarcodeFormat[result.getBarcodeFormat()]);
        });
        if (active) scannerControlsRef.current = controls;
        else controls.stop();
      } catch {
        if (!active) return;
        setBarcodeErr(SO.addBatch.barcode.cameraFailed);
        setBarcodeScanOpen(false);
      }
    }

    startReader();

    return () => {
      active = false;
      scannerControlsRef.current?.stop();
      scannerControlsRef.current = null;
      reader?.reset();
    };
  }, [barcodeScanOpen]);

  async function handleBarcodeResult(rawBarcode, format) {
    setBarcodeBusy(true);
    setBarcodeErr('');
    setBarcodeMsg('');
    setBarcodeSource('');
    setError('');
    setStrengthConflict(null);
    try {
      const result = await apiRequest('/medicines/barcode-lookup', {
        method: 'POST',
        body: { barcode: rawBarcode, format },
      });
      setBarcode(result.barcode);
      setBarcodeSource(result.source || 'unknown');
      setManualBarcode(result.barcode);
      const nextDraft = {
        ...EMPTY_DRAFT,
        medicineName: result.medicine?.name || '',
        strength: result.medicine?.strength || '',
        category: result.medicine?.category || '',
        batchNo: result.batchNo || '',
        expiryDate: result.expiryDate || '',
      };
      setDraft(nextDraft);
      let assistantText;
      if (result.medicine) {
        const fromCatalogue = result.source === 'catalogue';
        setBarcodeMsg(fromCatalogue ? SO.addBatch.barcode.catalogueFound : SO.addBatch.barcode.found);
        const label = [result.medicine.name, result.medicine.strength, result.medicine.category].filter(Boolean).join(' · ');
        assistantText = fillTemplate(
          fromCatalogue ? SO.addBatch.barcode.chatCatalogue : SO.addBatch.barcode.chatFound,
          { barcode: result.barcode, name: label }
        );
      } else {
        setBarcodeMsg(SO.addBatch.barcode.unknown);
        assistantText = fillTemplate(SO.addBatch.barcode.chatUnknown, { barcode: result.barcode });
      }
      setChatMessages(prev => [...prev, { role: 'assistant', text: assistantText }]);
    } catch (err) {
      if (err.code === 'INVALID_BARCODE_CHECK_DIGIT') setBarcodeErr(SO.addBatch.barcode.checkDigitInvalid);
      else setBarcodeErr(SO.addBatch.barcode.lookupFailed);
    } finally {
      setBarcodeBusy(false);
    }
  }

  function stopBarcodeScan() {
    scannerControlsRef.current?.stop();
    scannerControlsRef.current = null;
    setBarcodeScanOpen(false);
  }

  async function handleBarcodeImage(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBarcodeErr('');
    setBarcodeMsg('');
    setBarcodeImageBusy(true);
    try {
      const result = await decodeBarcodeImage(file);
      await handleBarcodeResult(result.barcode, result.format);
    } catch (err) {
      if (err.code === 'INVALID_IMAGE_TYPE') setBarcodeErr(SO.addBatch.barcode.imageType);
      else if (err.code === 'IMAGE_TOO_LARGE') setBarcodeErr(SO.addBatch.barcode.imageTooLarge);
      else if (err.code === 'INVALID_BARCODE_CHECK_DIGIT') setBarcodeErr(SO.addBatch.barcode.checkDigitInvalid);
      else setBarcodeErr(SO.addBatch.barcode.imageNoCode);
    } finally {
      setBarcodeImageBusy(false);
    }
  }

  function handleManualBarcodeLookup() {
    const value = manualBarcode.trim();
    if (!value) {
      setBarcodeErr(SO.addBatch.barcode.numberRequired);
      return;
    }
    handleBarcodeResult(value, '');
  }

  async function handleScanFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanMsg('');
    setError('');
    setStrengthConflict(null);
    setScanning(true);
    try {
      const resized = await resizeImageForUpload(file);
      const form = new FormData();
      form.append('image', resized);
      const res = await apiRequest('/scan', { method: 'POST', body: form, isFormData: true });
      const d = res.draft || {};
      setDraft(prev => ({
        ...prev,
        ...(d.medicineName ? { medicineName: d.medicineName } : {}),
        ...(res.strengthConflict?.conflict ? { strength: '' } : (d.strength ? { strength: d.strength } : {})),
        ...(d.category ? { category: d.category } : {}),
        ...(d.batchNo ? { batchNo: d.batchNo } : {}),
        ...(d.expiryDate ? { expiryDate: d.expiryDate } : {}),
        ...(d.supplier ? { supplier: d.supplier } : {}),
      }));
      if (res.strengthConflict?.conflict) {
        setStrengthConflict(res.strengthConflict);
        setError(res.strengthConflict.message);
      }
      setScanMsg(SO.addBatch.scanNotice);
    } catch (err) {
      if (err.code === 'IMAGE_TOO_LARGE') setScanMsg(SO.addBatch.imageTooLarge);
      else if (err.code === 'NOT_CONFIGURED' || err.status === 503) setScanMsg(SO.addBatch.scanNotConfigured);
      else setScanMsg(SO.addBatch.scanFailed);
    } finally {
      setScanning(false);
    }
  }

  async function sendChatMessage(rawText) {
    const text = String(rawText ?? chatInput).trim();
    if (!text || disabled || chatBusy) return;
    setError('');
    setSuccess('');
    const history = chatMessages.slice(-8).map(m => ({ role: m.role, text: m.text }));
    setChatMessages(prev => [...prev, { role: 'user', text }]);
    setChatInput('');
    setChatBusy(true);
    try {
      const res = await apiRequest('/agent/intake/chat', {
        method: 'POST',
        body: { message: text, history, draft },
      });
      setDraft({ ...EMPTY_DRAFT, ...(res.draft || {}) });
      setStrengthConflict(res.strengthConflict || null);
      setChatMessages(prev => [...prev, { role: 'assistant', text: res.reply || '' }]);
    } catch (err) {
      let reply = SO.addBatch.intake.failed;
      if (err.code === 'NOT_CONFIGURED' || err.status === 503) reply = SO.addBatch.intake.notConfigured;
      else if (err.code === 'RATE_LIMITED' || err.status === 429) reply = SO.addBatch.intake.rateLimited;
      setChatMessages(prev => [...prev, { role: 'assistant', text: reply, isError: true }]);
    } finally {
      setChatBusy(false);
    }
  }

  function handleChatSubmit(e) {
    e.preventDefault();
    if (!chatInput.trim()) {
      setError(SO.addBatch.intake.empty);
      return;
    }
    sendChatMessage();
  }

  function handleChatKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (chatInput.trim()) sendChatMessage();
    }
  }

  function resetConversation() {
    setDraft(EMPTY_DRAFT);
    setStrengthConflict(null);
    setChatMessages([{ role: 'assistant', text: SO.addBatch.intake.greeting }]);
    setChatInput('');
    setBarcode('');
    setBarcodeSource('');
    setBarcodeMsg('');
    setBarcodeErr('');
    setScanMsg('');
    setError('');
  }

  async function handleConfirmDraft() {
    setError('');
    setSuccess('');
    if (disabled || saving) return;
    if (missingFields.length > 0 || strengthConflict) {
      setError(SO.addBatch.intake.notReady);
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/batches', {
        method: 'POST',
        body: {
          medicineName: String(draft.medicineName || '').trim(),
          strength: String(draft.strength || '').trim(),
          category: String(draft.category || '').trim(),
          barcode: barcode || undefined,
          batchNo: String(draft.batchNo || '').trim().toUpperCase(),
          quantity: Number(draft.quantity),
          expiryDate: String(draft.expiryDate || '').trim(),
          supplier: String(draft.supplier || '').trim(),
          purchasePrice: draft.purchasePrice === '' ? undefined : Number(draft.purchasePrice),
          confirm: barcode ? true : undefined,
        },
      });
      setSuccess(SO.addBatch.saved);
      resetConversation();
      if (onSaved) onSaved();
    } catch (err) {
      if (err.code === 'BARCODE_CONFLICT') setError(SO.addBatch.barcode.conflict);
      else if (err.code === 'STRENGTH_CONFLICT') setError(err.message);
      else if (err.status === 409) setError(SO.addBatch.duplicate);
      else if (err.code === 'INVALID_EXPIRY') setError(SO.addBatch.invalidExpiry);
      else setError(err.message || SO.genericError);
    } finally {
      setSaving(false);
    }
  }

  async function handleDownloadTemplate() {
    setExcelErr('');
    try {
      await downloadFile('/imports/template', 'daawooyin-template.xlsx');
    } catch {
      setExcelErr(SO.addBatch.excel.failed);
    }
  }

  async function handleExcelFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setExcelErr('');
    setExcelMsg('');
    setExcelPreview(null);
    setExcelBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiRequest('/imports/excel/preview', { method: 'POST', body: form, isFormData: true });
      setExcelPreview(res);
    } catch (err) {
      if (err.code === 'SHEET_NOT_FOUND') setExcelErr(SO.addBatch.excel.sheetError);
      else setExcelErr(err.message || SO.addBatch.excel.failed);
    } finally {
      setExcelBusy(false);
    }
  }

  async function handleConfirmExcel() {
    if (!excelPreview) return;
    setExcelErr('');
    setExcelBusy(true);
    try {
      const res = await apiRequest(`/imports/${excelPreview.importId}/confirm`, {
        method: 'POST',
        body: { confirm: true },
      });
      const dupText = (res.duplicateRows || [])
        .map(d => `#${d.rowNumber} ${d.medicineName} (${d.batchNo})`)
        .join(', ');
      setExcelMsg(
        `${SO.addBatch.excel.doneSummary} ${res.inserted} ${SO.addBatch.excel.insertedLabel}, ` +
        `${res.skippedDuplicates} ${SO.addBatch.excel.skippedDupLabel}, ` +
        `${res.skippedInvalid} ${SO.addBatch.excel.skippedInvLabel}` +
        (dupText ? ` — ${dupText}` : '')
      );
      setExcelPreview(null);
      if (onSaved) onSaved();
    } catch (err) {
      setExcelErr(err.message || SO.addBatch.excel.failed);
    } finally {
      setExcelBusy(false);
    }
  }

  async function handleCancelExcel() {
    if (!excelPreview) return;
    setExcelErr('');
    setExcelBusy(true);
    try {
      await apiRequest(`/imports/${excelPreview.importId}/cancel`, { method: 'POST' });
      setExcelPreview(null);
      setExcelMsg(SO.addBatch.excel.cancelled);
    } catch (err) {
      setExcelErr(err.message || SO.addBatch.excel.failed);
    } finally {
      setExcelBusy(false);
    }
  }

  async function handleInvoiceFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setInvErr('');
    setInvMsg('');
    setInvPreview(null);
    setInvRows([]);
    setInvBusy(true);
    try {
      const resized = await resizeImageForUpload(file);
      const form = new FormData();
      form.append('image', resized);
      const res = await apiRequest('/imports/invoice/preview', { method: 'POST', body: form, isFormData: true });
      setInvPreview(res);
      setInvRows((res.rows || []).map(r => ({
        rowNumber: r.rowNumber,
        medicineName: r.medicineName || '',
        strength: r.strength || '',
        category: r.category || '',
        batchNo: r.batchNo || '',
        quantity: r.quantity != null ? String(r.quantity) : '',
        expiryDate: r.expiryDate || '',
        supplier: r.supplier || '',
        purchasePrice: r.purchasePrice != null ? String(r.purchasePrice) : '',
        status: r.status,
        error: r.error || '',
      })));
      if ((res.rows || []).length === 0) setInvMsg(SO.addBatch.invoice.empty);
    } catch (err) {
      if (err.code === 'IMAGE_TOO_LARGE') setInvErr(SO.addBatch.imageTooLarge);
      else if (err.code === 'NOT_CONFIGURED' || err.status === 503) setInvErr(SO.addBatch.invoice.notConfigured);
      else setInvErr(err.message || SO.addBatch.invoice.failed);
    } finally {
      setInvBusy(false);
    }
  }

  function updateInvRow(idx, field, value) {
    setInvRows(prev => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  }

  async function handleSaveInvEdits() {
    if (!invPreview) return;
    setInvErr('');
    setInvBusy(true);
    try {
      const res = await apiRequest(`/imports/${invPreview.importId}/rows`, {
        method: 'PATCH',
        body: { rows: invRows },
      });
      setInvPreview(prev => ({ ...prev, summary: res.summary, rows: res.rows }));
      setInvRows((res.rows || []).map(r => ({
        rowNumber: r.rowNumber,
        medicineName: r.medicineName || '',
        strength: r.strength || '',
        category: r.category || '',
        batchNo: r.batchNo || '',
        quantity: r.quantity != null ? String(r.quantity) : '',
        expiryDate: r.expiryDate || '',
        supplier: r.supplier || '',
        purchasePrice: r.purchasePrice != null ? String(r.purchasePrice) : '',
        status: r.status,
        error: r.error || '',
      })));
    } catch (err) {
      setInvErr(err.message || SO.addBatch.invoice.failed);
    } finally {
      setInvBusy(false);
    }
  }

  async function handleConfirmInvoice() {
    if (!invPreview) return;
    setInvErr('');
    setInvBusy(true);
    try {
      const res = await apiRequest(`/imports/${invPreview.importId}/confirm`, {
        method: 'POST',
        body: { confirm: true },
      });
      setInvMsg(
        `${SO.addBatch.excel.doneSummary} ${res.inserted} ${SO.addBatch.excel.insertedLabel}, ` +
        `${res.skippedDuplicates} ${SO.addBatch.excel.skippedDupLabel}, ` +
        `${res.skippedInvalid} ${SO.addBatch.excel.skippedInvLabel}`
      );
      setInvPreview(null);
      setInvRows([]);
      if (onSaved) onSaved();
    } catch (err) {
      setInvErr(err.message || SO.addBatch.invoice.failed);
    } finally {
      setInvBusy(false);
    }
  }

  async function handleCancelInvoice() {
    if (!invPreview) return;
    setInvErr('');
    setInvBusy(true);
    try {
      await apiRequest(`/imports/${invPreview.importId}/cancel`, { method: 'POST' });
      setInvPreview(null);
      setInvRows([]);
      setInvMsg(SO.addBatch.excel.cancelled);
    } catch (err) {
      setInvErr(err.message || SO.addBatch.invoice.failed);
    } finally {
      setInvBusy(false);
    }
  }

  return (
    <div className="space-y-4 max-w-xl mx-auto">
      <div>
        <h2 className="text-xl font-bold">{SO.addBatch.title}</h2>
        <p className="text-sm text-muted">{SO.addBatch.subtitle}</p>
      </div>

      {/* A7: AI conversational Add — the assistant asks for details and prepares the draft. */}
      <section className="bg-card rounded-2xl p-4 shadow-sm border-2 border-ai/50 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-base flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-ai" aria-hidden="true" />
            <span>{SO.addBatch.intake.title}</span>
          </h3>
          {!geminiConfigured && (
            <span className="text-xs font-semibold text-muted">{SO.notConfigured}</span>
          )}
        </div>
        <p className="text-xs text-muted">{SO.addBatch.intake.subtitle}</p>

        <div
          ref={chatScrollRef}
          aria-live="polite"
          className="max-h-80 overflow-y-auto space-y-2 rounded-xl bg-slate-50 border border-slate-200 p-3"
        >
          {chatMessages.map((m, idx) => (
            <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[88%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words ${
                  m.role === 'user'
                    ? 'bg-primary text-white rounded-br-sm'
                    : m.isError
                      ? 'bg-red-50 border border-red-200 text-red-900 rounded-bl-sm'
                      : 'bg-white border border-slate-200 text-ink rounded-bl-sm'
                }`}
              >
                {m.text}
              </div>
            </div>
          ))}
          {chatBusy && (
            <div className="flex justify-start">
              <div className="max-w-[88%] rounded-2xl px-3 py-2 text-sm bg-white border border-slate-200 text-muted rounded-bl-sm">
                {SO.addBatch.intake.sending}
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={disabled || chatBusy}
            onClick={() => sendChatMessage(SO.addBatch.intake.quickPrompt)}
            className="rounded-full border border-ai/40 bg-ai/5 px-3 py-1.5 text-xs font-semibold text-ai disabled:opacity-50"
          >
            {SO.addBatch.intake.quickPrompt}
          </button>
          <button
            type="button"
            disabled={disabled || chatBusy}
            onClick={() => sendChatMessage(SO.addBatch.intake.quickSchema)}
            className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
          >
            {SO.addBatch.intake.quickSchema}
          </button>
        </div>

        <form onSubmit={handleChatSubmit} className="space-y-2">
          <label htmlFor="ai-intake-chat" className="sr-only">{SO.addBatch.intake.placeholder}</label>
          <textarea
            id="ai-intake-chat"
            rows={2}
            disabled={disabled || chatBusy}
            value={chatInput}
            onChange={e => setChatInput(e.target.value)}
            onKeyDown={handleChatKeyDown}
            placeholder={SO.addBatch.intake.placeholder}
            className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
          />
          <button
            type="submit"
            disabled={disabled || chatBusy}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-ai hover:bg-ai-hover text-white font-bold py-3 disabled:opacity-50"
          >
            <Send className="h-5 w-5" aria-hidden="true" />
            <span>{chatBusy ? SO.addBatch.intake.sending : SO.addBatch.intake.send}</span>
          </button>
        </form>
      </section>

      {/* Read-only draft preview + human confirmation */}
      <section className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
        <div>
          <h3 className="font-bold text-base flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-primary" aria-hidden="true" />
            <span>{SO.addBatch.intake.draftTitle}</span>
          </h3>
          <p className="text-xs text-muted mt-0.5">{SO.addBatch.intake.draftHint}</p>
        </div>

        {error && (
          <div role="alert" className="rounded-lg bg-red-50 border border-red-200 text-red-900 p-3 text-sm font-medium">
            {error}
          </div>
        )}
        {success && (
          <div role="status" className="rounded-lg bg-green-50 border border-green-200 text-green-900 p-3 text-sm font-medium flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{success}</span>
          </div>
        )}
        {strengthConflict?.conflict && (
          <div role="alert" className="rounded-lg bg-red-50 border border-red-200 text-red-900 p-3 text-sm font-medium">
            {strengthConflict.message}
          </div>
        )}
        {draftHasAny && missingFields.length > 0 && (
          <div className="rounded-lg bg-amber-100 border border-amber-300 text-amber-950 px-3 py-2.5 text-xs flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong>{SO.addBatch.intake.missing}:</strong>{' '}
              {missingFields.map(f => SO.addBatch.intake.missingLabels[f] || f).join(', ')}.
            </div>
          </div>
        )}

        {!draftHasAny ? (
          <p className="text-sm text-muted">{SO.addBatch.intake.draftEmpty}</p>
        ) : (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
            <div className="col-span-2">
              <dt className="text-muted">{SO.addBatch.intake.fieldLabels.medicineName}</dt>
              <dd className="font-bold break-words">
                {draft.medicineName || '—'}
                {barcodeSource === 'catalogue' && (
                  <span className="ml-2 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-950">
                    {SO.addBatch.barcode.verifyName}
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-muted">{SO.addBatch.intake.fieldLabels.strength}</dt>
              <dd className="font-bold">{draft.strength || '—'}</dd>
            </div>
            <div>
              <dt className="text-muted">{SO.addBatch.intake.fieldLabels.category}</dt>
              <dd className="font-bold">{draft.category || '—'}</dd>
            </div>
            <div>
              <dt className="text-muted">{SO.addBatch.intake.fieldLabels.batchNo}</dt>
              <dd className="font-bold break-all">{draft.batchNo || '—'}</dd>
            </div>
            <div>
              <dt className="text-muted">{SO.addBatch.intake.fieldLabels.quantity}</dt>
              <dd className="font-bold">{draft.quantity || '—'}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-muted">{SO.addBatch.intake.fieldLabels.expiryDate}</dt>
              <dd className="font-bold">
                {draft.expiryDate || '—'}
                {resolvedPreview && (
                  <span className="ml-2 text-primary font-semibold">
                    ({SO.addBatch.intake.resolvedExpiry}: {resolvedPreview})
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-muted">{SO.addBatch.intake.fieldLabels.supplier}</dt>
              <dd className="font-bold break-words">{draft.supplier || '—'}</dd>
            </div>
            <div>
              <dt className="text-muted">{SO.addBatch.intake.fieldLabels.purchasePrice}</dt>
              <dd className="font-bold">{draft.purchasePrice || '—'}</dd>
            </div>
            {barcode && (
              <div className="col-span-2">
                <dt className="text-muted">{SO.addBatch.barcode.scanned}</dt>
                <dd><code className="break-all">{barcode}</code></dd>
              </div>
            )}
          </dl>
        )}

        <div className="flex flex-col sm:flex-row gap-2">
          <button
            type="button"
            disabled={disabled || saving || chatBusy || missingFields.length > 0 || Boolean(strengthConflict?.conflict)}
            onClick={handleConfirmDraft}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-primary hover:bg-primary-hover text-white font-bold py-3 disabled:opacity-50"
          >
            <Save className="h-5 w-5" aria-hidden="true" />
            <span>{saving ? SO.addBatch.intake.confirming : SO.addBatch.intake.confirm}</span>
          </button>
          <button
            type="button"
            disabled={disabled || saving || chatBusy}
            onClick={resetConversation}
            className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold disabled:opacity-50"
          >
            {SO.addBatch.intake.discard}
          </button>
        </div>
      </section>

      {/* Optional non-manual tools kept accessible in a collapsed section */}
      <details className="bg-card rounded-2xl p-4 shadow-sm border border-slate-200">
        <summary className="cursor-pointer text-sm font-semibold">
          {SO.addBatch.intake.otherOptions}
        </summary>
        <div className="mt-4 space-y-4">

          {/* Optional package photo scan (S1): never saves automatically */}
          <div className="rounded-xl border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">{SO.addBatch.scanTitle}</span>
              {!geminiConfigured && (
                <span className="text-xs font-semibold text-muted">{SO.notConfigured}</span>
              )}
            </div>
            <label className={`w-full inline-flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/50 text-primary font-semibold py-3 cursor-pointer ${disabled ? 'opacity-50 pointer-events-none' : 'hover:bg-primary/5'}`}>
              <Camera className="h-5 w-5" aria-hidden="true" />
              <span>{scanning ? SO.addBatch.scanning : SO.addBatch.scanButton}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                className="sr-only"
                disabled={disabled || scanning}
                onChange={handleScanFile}
              />
            </label>
            {scanMsg && <p className="text-xs text-muted">{scanMsg}</p>}
          </div>

          {/* S3/S4 barcode intake */}
          <div className="rounded-xl border border-slate-200 p-3 space-y-3">
            <div>
              <h3 className="font-bold text-sm">{SO.addBatch.barcode.title}</h3>
              <p className="text-xs text-muted mt-0.5">{SO.addBatch.barcode.subtitle}</p>
            </div>
            <button
              type="button"
              disabled={disabled || barcodeBusy || barcodeScanOpen}
              onClick={() => {
                setBarcodeErr('');
                setBarcodeMsg('');
                setBarcodeScanOpen(true);
              }}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/50 text-primary font-semibold py-3 disabled:opacity-50"
            >
              <Camera className="h-5 w-5" aria-hidden="true" />
              <span>{barcodeBusy ? SO.addBatch.barcode.lookupBusy : SO.addBatch.barcode.button}</span>
            </button>
            <label className={`w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white font-semibold py-3 cursor-pointer ${disabled || barcodeBusy || barcodeImageBusy ? 'opacity-50 pointer-events-none' : 'hover:bg-slate-50'}`}>
              <Upload className="h-5 w-5" aria-hidden="true" />
              <span>{barcodeImageBusy ? SO.addBatch.barcode.imageScanning : SO.addBatch.barcode.imageButton}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={disabled || barcodeBusy || barcodeImageBusy}
                onChange={handleBarcodeImage}
              />
            </label>
            <div className="space-y-1.5">
              <label htmlFor="manual-barcode" className="block text-sm font-semibold">{SO.addBatch.barcode.manualLabel}</label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="manual-barcode"
                  type="text"
                  inputMode="text"
                  maxLength={128}
                  disabled={disabled || barcodeBusy || barcodeImageBusy}
                  value={manualBarcode}
                  onChange={event => setManualBarcode(event.target.value)}
                  placeholder={SO.addBatch.barcode.manualPlaceholder}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-base"
                />
                <button
                  type="button"
                  disabled={disabled || barcodeBusy || barcodeImageBusy}
                  onClick={handleManualBarcodeLookup}
                  className="rounded-xl bg-primary px-4 py-2.5 font-semibold text-white disabled:opacity-50"
                >
                  {SO.addBatch.barcode.manualLookup}
                </button>
              </div>
            </div>
            {barcode && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-sm">
                <span className="font-semibold">{SO.addBatch.barcode.scanned}: </span>
                <code className="break-all">{barcode}</code>
              </div>
            )}
            {barcodeMsg && <p role="status" className="text-xs text-muted">{barcodeMsg}</p>}
            {barcodeErr && <p role="alert" className="text-xs text-red-700">{barcodeErr}</p>}
            {barcodeScanOpen && (
              <div className="fixed inset-0 z-50 bg-slate-950/80 p-4 flex items-center justify-center" role="dialog" aria-modal="true" aria-label={SO.addBatch.barcode.title}>
                <div className="w-full max-w-lg rounded-2xl bg-card p-4 space-y-3">
                  <p className="font-semibold">{SO.addBatch.barcode.cameraHint}</p>
                  <video ref={videoRef} autoPlay muted playsInline className="w-full max-h-[60vh] rounded-xl bg-black object-contain" />
                  <button
                    type="button"
                    onClick={stopBarcodeScan}
                    className="w-full rounded-xl border border-slate-300 bg-white py-3 font-semibold"
                  >
                    {SO.addBatch.barcode.cancel}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* S2 Invoice photo multi-item editable preview */}
          <div className="rounded-xl border border-slate-200 p-3 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm flex items-center gap-2">
                  <Camera className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>{SO.addBatch.invoice.title}</span>
                </h3>
                <p className="text-xs text-muted mt-0.5">{SO.addBatch.invoice.subtitle}</p>
              </div>
              {!geminiConfigured && <span className="text-xs font-semibold text-muted">{SO.notConfigured}</span>}
            </div>

            <label className={`w-full inline-flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/50 text-primary font-semibold py-2.5 text-sm cursor-pointer ${disabled || invBusy ? 'opacity-50 pointer-events-none' : 'hover:bg-primary/5'}`}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{invBusy ? SO.addBatch.invoice.scanning : SO.addBatch.invoice.uploadButton}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                className="sr-only"
                disabled={disabled || invBusy}
                onChange={handleInvoiceFile}
              />
            </label>

            {invErr && <div role="alert" className="rounded-lg bg-red-50 border border-red-200 text-red-900 p-2.5 text-sm">{invErr}</div>}
            {invMsg && <div role="status" className="rounded-lg bg-green-50 border border-green-200 text-green-900 p-2.5 text-sm">{invMsg}</div>}

            {invPreview && (
              <div className="rounded-xl border border-slate-300 bg-slate-50 p-3 space-y-3 text-sm">
                <div className="flex flex-wrap gap-3 text-xs font-semibold">
                  <span>{SO.addBatch.excel.totalLabel}: {invPreview.summary.total}</span>
                  <span className="text-normal">{SO.addBatch.excel.validLabel}: {invPreview.summary.valid}</span>
                  <span className="text-urgent">{SO.addBatch.excel.duplicateLabel}: {invPreview.summary.duplicates}</span>
                  <span className="text-expired">{SO.addBatch.excel.invalidLabel}: {invPreview.summary.invalid}</span>
                </div>

                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {invRows.map((r, idx) => (
                    <div
                      key={idx}
                      className={`rounded-lg p-2.5 border space-y-2 text-xs ${
                        r.status === 'valid'
                          ? 'bg-white border-green-200'
                          : r.status === 'duplicate'
                            ? 'bg-orange-50 border-orange-200'
                            : 'bg-red-50 border-red-200'
                      }`}
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span>{SO.addBatch.excel.rowLabel} {r.rowNumber}</span>
                        <span>
                          {r.status === 'valid' ? SO.addBatch.excel.statusValid : r.status === 'duplicate' ? SO.addBatch.excel.statusDuplicate : SO.addBatch.excel.statusInvalid}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input value={r.medicineName} onChange={e => updateInvRow(idx, 'medicineName', e.target.value)} placeholder={SO.addBatch.medicineName} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs min-h-[36px]" />
                        <input value={r.category} onChange={e => updateInvRow(idx, 'category', e.target.value)} placeholder={SO.addBatch.category} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs min-h-[36px]" />
                        <input value={r.batchNo} onChange={e => updateInvRow(idx, 'batchNo', e.target.value.toUpperCase())} placeholder={SO.addBatch.batchNo} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs uppercase min-h-[36px]" />
                        <input value={r.expiryDate} onChange={e => updateInvRow(idx, 'expiryDate', e.target.value)} placeholder="YYYY-MM / YYYY-MM-DD" className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs min-h-[36px]" />
                        <input type="number" min="0" step="1" value={r.quantity} onChange={e => updateInvRow(idx, 'quantity', e.target.value)} placeholder={SO.addBatch.quantity} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs min-h-[36px]" />
                        <input type="number" min="0" step="0.01" value={r.purchasePrice} onChange={e => updateInvRow(idx, 'purchasePrice', e.target.value)} placeholder={SO.addBatch.purchasePrice} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs min-h-[36px]" />
                      </div>
                      {r.error && <div className="text-expired font-medium">{r.error}</div>}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={disabled || invBusy}
                    onClick={handleSaveInvEdits}
                    className="rounded-xl bg-slate-800 text-white font-semibold px-3.5 py-2 text-xs disabled:opacity-50"
                  >
                    {SO.addBatch.invoice.saveRowEdits}
                  </button>
                  <button
                    type="button"
                    disabled={disabled || invBusy || invPreview.summary.valid === 0}
                    onClick={handleConfirmInvoice}
                    className="inline-flex items-center gap-1 rounded-xl bg-primary text-white font-bold px-4 py-2 text-xs disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>{SO.addBatch.invoice.confirmButton}</span>
                  </button>
                  <button
                    type="button"
                    disabled={disabled || invBusy}
                    onClick={handleCancelInvoice}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white font-semibold px-3.5 py-2 text-xs disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    <span>{SO.addBatch.excel.cancelButton}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* B8 Excel Import */}
          <div className="rounded-xl border border-slate-200 p-3 space-y-3">
            <div>
              <h3 className="font-bold text-sm flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{SO.addBatch.excel.title}</span>
              </h3>
              <p className="text-xs text-muted mt-0.5">{SO.addBatch.excel.subtitle}</p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>{SO.addBatch.excel.downloadTemplate}</span>
              </button>

              <label className={`inline-flex items-center gap-1.5 rounded-xl bg-slate-800 text-white px-3.5 py-2 text-sm font-semibold cursor-pointer ${disabled || excelBusy ? 'opacity-50 pointer-events-none' : ''}`}>
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>{excelBusy ? SO.addBatch.excel.uploading : SO.addBatch.excel.uploadButton}</span>
                <input
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="sr-only"
                  disabled={disabled || excelBusy}
                  onChange={handleExcelFile}
                />
              </label>
            </div>

            {excelErr && <div role="alert" className="rounded-lg bg-red-50 border border-red-200 text-red-900 p-2.5 text-sm">{excelErr}</div>}
            {excelMsg && <div role="status" className="rounded-lg bg-green-50 border border-green-200 text-green-900 p-2.5 text-sm">{excelMsg}</div>}

            {excelPreview && (
              <div className="rounded-xl border border-slate-300 bg-slate-50 p-3 space-y-3 text-sm">
                <div className="flex flex-wrap gap-3 text-xs font-semibold">
                  <span>{SO.addBatch.excel.totalLabel}: {excelPreview.summary.total}</span>
                  <span className="text-normal">{SO.addBatch.excel.validLabel}: {excelPreview.summary.valid}</span>
                  <span className="text-urgent">{SO.addBatch.excel.duplicateLabel}: {excelPreview.summary.duplicates}</span>
                  <span className="text-expired">{SO.addBatch.excel.invalidLabel}: {excelPreview.summary.invalid}</span>
                </div>

                <div className="max-h-60 overflow-y-auto space-y-1.5">
                  {excelPreview.rows.map(r => (
                    <div
                      key={r.rowNumber}
                      className={`rounded-lg px-2.5 py-2 text-xs border ${
                        r.status === 'valid'
                          ? 'bg-white border-green-200'
                          : r.status === 'duplicate'
                            ? 'bg-orange-50 border-orange-200'
                            : 'bg-red-50 border-red-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <strong>{SO.addBatch.excel.rowLabel} {r.rowNumber}: {r.medicineName || '—'} ({r.batchNo || '—'})</strong>
                        <span className="font-bold">
                          {r.status === 'valid' ? SO.addBatch.excel.statusValid : r.status === 'duplicate' ? SO.addBatch.excel.statusDuplicate : SO.addBatch.excel.statusInvalid}
                        </span>
                      </div>
                      <div className="text-muted">
                        {r.quantity != null ? r.quantity : '—'} · {r.resolvedExpiryDate || r.expiryDate || '—'}
                        {r.error ? ` · ${r.error}` : ''}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={disabled || excelBusy || excelPreview.summary.valid === 0}
                    onClick={handleConfirmExcel}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary text-white font-bold px-4 py-2 text-sm disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>{SO.addBatch.excel.confirmButton}</span>
                  </button>
                  <button
                    type="button"
                    disabled={disabled || excelBusy}
                    onClick={handleCancelExcel}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white font-semibold px-4 py-2 text-sm disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    <span>{SO.addBatch.excel.cancelButton}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
