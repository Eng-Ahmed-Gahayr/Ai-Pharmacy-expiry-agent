const { Medicine, Batch, ActionLog, Alert, StockAlert, DailySummary } = require('../models');
const {
  ACTION_REMOVE_TEXT,
  ACTION_DECIDE_TEXT,
  expiryRecommendation,
  parseExpiry,
  daysLeft,
  level,
  statusBucket,
  formatUtcDate,
  mogadishuDateKey,
} = require('../expiry');
const { hasValidCheckDigit } = require('./barcode');
const { buildTemplateSummary, canonicalIntakeCategory } = require('./gemini');

function enrichBatch(batchDoc, medById, thresholds, now = new Date()) {
  const med = medById.get(String(batchDoc.medicineId));
  const days = daysLeft(batchDoc.expiryDate, now);
  const lvl = level(days, thresholds);
  const bucket = statusBucket(days);
  const isActive = batchDoc.status === 'active' && batchDoc.quantity > 0;
  const isExpired = days < 0;

  return {
    id: String(batchDoc._id),
    medicineId: String(batchDoc.medicineId),
    medicineName: med ? med.name : '',
    strength: med ? med.strength : '',
    category: med ? med.category : '',
    batchNo: batchDoc.batchNo,
    quantity: batchDoc.quantity,
    expiryDate: formatUtcDate(batchDoc.expiryDate),
    supplier: batchDoc.supplier || '',
    purchasePrice: batchDoc.purchasePrice ?? null,
    status: batchDoc.status,
    days,
    level: lvl,
    bucket,
    isExpired,
    availableQuantity: isActive && !isExpired ? batchDoc.quantity : 0,
    expiredQuantity: isActive && isExpired ? batchDoc.quantity : 0,
    valueAtRisk: isActive && bucket !== 'normal' && batchDoc.purchasePrice != null
      ? batchDoc.quantity * batchDoc.purchasePrice
      : 0,
    lastCountedAt: batchDoc.lastCountedAt || null,
    createdAt: batchDoc.createdAt,
    updatedAt: batchDoc.updatedAt,
  };
}

async function getEnrichedBatches(pharmacyId, pharmacy, { now = new Date() } = {}) {
  const thresholds = Array.isArray(pharmacy?.thresholds) && pharmacy.thresholds.length > 0
    ? pharmacy.thresholds
    : [7, 30, 60, 90];
  const [meds, batches] = await Promise.all([
    Medicine.find({ pharmacyId }).lean(),
    Batch.find({ pharmacyId }).sort({ expiryDate: 1 }).lean(),
  ]);
  const medById = new Map(meds.map(m => [String(m._id), m]));
  return batches.map(b => enrichBatch(b, medById, thresholds, now));
}

async function getMedicineStock(pharmacyId, { now = new Date() } = {}) {
  const [medicines, batches] = await Promise.all([
    Medicine.find({ pharmacyId }).sort({ name: 1 }).lean(),
    Batch.find({ pharmacyId, status: { $ne: 'removed' } }).sort({ expiryDate: 1 }).lean(),
  ]);
  const availableByMedicine = new Map(medicines.map(m => [String(m._id), 0]));
  const lastCountByMedicine = new Map();
  const batchesByMedicine = new Map(medicines.map(m => [String(m._id), []]));

  for (const batch of batches) {
    const medicineId = String(batch.medicineId);
    if (!batchesByMedicine.has(medicineId)) continue;

    if (batch.lastCountedAt) {
      const prev = lastCountByMedicine.get(medicineId);
      const ts = new Date(batch.lastCountedAt);
      if (!prev || ts > prev) lastCountByMedicine.set(medicineId, ts);
    }

    const days = daysLeft(batch.expiryDate, now);
    const isExpired = days < 0;
    if (batch.status === 'active' && batch.quantity > 0 && !isExpired) {
      availableByMedicine.set(medicineId, availableByMedicine.get(medicineId) + batch.quantity);
    }

    // Include active batches (and non-removed zero-qty finished batches only if recently counted) for "Tiri kaydka".
    if (batch.status === 'active') {
      batchesByMedicine.get(medicineId).push({
        id: String(batch._id),
        batchNo: batch.batchNo,
        quantity: batch.quantity,
        expiryDate: formatUtcDate(batch.expiryDate),
        days,
        isExpired,
        status: batch.status,
        lastCountedAt: batch.lastCountedAt || null,
      });
    }
  }

  return medicines.map(m => {
    const id = String(m._id);
    const availableQuantity = availableByMedicine.get(id) || 0;
    const lowStockThreshold = Number.isInteger(m.lowStockThreshold) ? m.lowStockThreshold : 0;
    const needsRestock = lowStockThreshold > 0 && availableQuantity <= lowStockThreshold;
    return {
      id,
      name: m.name,
      strength: m.strength || '',
      category: m.category,
      availableQuantity,
      lowStockThreshold,
      needsRestock,
      statusMessage: needsRestock ? 'Low stock' : '',
      lastCountedAt: lastCountByMedicine.get(id) || null,
      batches: batchesByMedicine.get(id) || [],
    };
  });
}

function computeExpiryTotals(items) {
  const activeItems = items.filter(b => b.status === 'active' && b.quantity > 0);
  const counts = { expired: 0, urgent: 0, soon: 0, normal: 0 };
  let availableStock = 0;
  let expiredStock = 0;
  let valueAtRisk = 0;
  let missingPrice = 0;

  for (const item of activeItems) {
    counts[item.bucket] += 1;
    availableStock += item.availableQuantity;
    expiredStock += item.expiredQuantity;
    if (item.bucket !== 'normal') {
      if (item.purchasePrice == null) {
        missingPrice += 1;
      } else {
        valueAtRisk += item.quantity * item.purchasePrice;
      }
    }
  }

  return {
    activeItems,
    counts,
    availableStock,
    expiredStock,
    totalQuantity: availableStock + expiredStock,
    valueAtRisk: Number(valueAtRisk.toFixed(2)),
    missingPrice,
  };
}

function summarizeBatches(items, now = new Date()) {
  const totals = computeExpiryTotals(items);
  return {
    dateKey: mogadishuDateKey(now),
    counts: totals.counts,
    availableStock: totals.availableStock,
    expiredStock: totals.expiredStock,
    totalQuantity: totals.totalQuantity,
    valueAtRisk: totals.valueAtRisk,
    missingPrice: totals.missingPrice,
    topItems: totals.activeItems.filter(b => b.bucket !== 'normal').slice(0, 15),
  };
}

function normalizeStrengthToken(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/,/g, '')
    .replace(/\s+/g, '')
    .replace(/μg|ug/g, 'mcg')
    .trim();
}

function extractStrengthTokens(text) {
  const source = String(text || '');
  // Match combo strengths like 500/125mg or 250mg/5ml, and single strengths like 500mg, 1.5g, 0.5%, 100mcg, 1000iu.
  const regex = /\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|ug|μg|g|ml|l|iu|%)(?:\s*\/\s*\d+(?:[.,]\d+)?\s*(?:mg|mcg|ug|μg|g|ml|l|iu|%)?)?|\b\d+(?:[.,]\d+)?\s*\/\s*\d+(?:[.,]\d+)?\s*(?:mg|mcg|ug|μg|g|ml|l|iu|%)/gi;
  const matches = source.match(regex) || [];
  return [...new Set(matches.map(normalizeStrengthToken).filter(Boolean))];
}

// Detect conflict when medicineName embeds a dosage strength that differs from the separate strength field.
function detectStrengthConflict(medicineName, strength) {
  const nameTokens = extractStrengthTokens(medicineName);
  const fieldTokens = extractStrengthTokens(strength);
  if (nameTokens.length === 0 || fieldTokens.length === 0) {
    return { conflict: false, nameStrengths: nameTokens, fieldStrengths: fieldTokens, message: '' };
  }
  const nameSet = new Set(nameTokens);
  const fieldSet = new Set(fieldTokens);
  const hasMatch = nameTokens.some(t => fieldSet.has(t)) && fieldTokens.every(t => nameSet.has(t));
  if (hasMatch) {
    return { conflict: false, nameStrengths: nameTokens, fieldStrengths: fieldTokens, message: '' };
  }
  const nameStr = nameTokens.join(', ');
  const fieldStr = fieldTokens.join(', ');
  return {
    conflict: true,
    nameStrengths: nameTokens,
    fieldStrengths: fieldTokens,
    message: `The scanned strength (${fieldStr}) differs from the saved medicine strength (${nameStr}). Check which one is correct; both will not be saved.`,
  };
}

function buildLowStockAlertMsg(medicineName, availableQuantity, threshold) {
  return `Stock for ${medicineName} is running low: ${availableQuantity} units are available and the alert threshold is ${threshold}.`;
}

// Live alert reader shared by GET /api/alerts, GET /api/dashboard, and chat list_alerts.
// Excludes alerts whose batch is removed, finished, quantity=0, expiryDate changed, or no longer in alert range.
async function getLiveAlerts(pharmacyId, pharmacy, { unreadOnly = false, level: levelFilter = '', limit = 200, now = new Date() } = {}) {
  const thresholds = Array.isArray(pharmacy?.thresholds) && pharmacy.thresholds.length > 0
    ? pharmacy.thresholds
    : [7, 30, 60, 90];

  const includeExpiry = levelFilter !== 'low_stock';
  const includeLowStock = !levelFilter || levelFilter === 'low_stock';

  const expiryFilter = { pharmacyId };
  if (unreadOnly) expiryFilter.readAt = null;
  if (levelFilter && levelFilter !== 'low_stock') expiryFilter.level = String(levelFilter);

  const alerts = includeExpiry
    ? await Alert.find(expiryFilter).sort({ createdAt: -1 }).limit(Math.max(limit * 2, 200)).lean()
    : [];

  const batchIds = [...new Set(alerts.map(a => String(a.batchId)))];
  const batches = batchIds.length
    ? await Batch.find({ _id: { $in: batchIds }, pharmacyId, status: 'active', quantity: { $gt: 0 } }).lean()
    : [];
  const batchMap = new Map(batches.map(b => [String(b._id), b]));

  const medIds = [...new Set(batches.map(b => String(b.medicineId)))];
  const meds = medIds.length
    ? await Medicine.find({ _id: { $in: medIds }, pharmacyId }).lean()
    : [];
  const medMap = new Map(meds.map(m => [String(m._id), m]));

  const liveExpiryItems = [];
  for (const a of alerts) {
    const b = batchMap.get(String(a.batchId));
    if (!b) continue; // Removed, finished, zero quantity, or deleted batch leaves alerts!
    if (formatUtcDate(b.expiryDate) !== formatUtcDate(a.expiryDate)) continue; // Stale alert after expiry date edit.
    const days = daysLeft(b.expiryDate, now);
    const currentLvl = level(days, thresholds);
    if (currentLvl === 'normal') continue;

    const med = medMap.get(String(b.medicineId));
    liveExpiryItems.push({
      id: String(a._id),
      type: 'expiry',
      batchId: String(a.batchId),
      medicineName: med ? med.name : '',
      strength: med ? med.strength || '' : '',
      batchNo: b.batchNo,
      expiryDate: formatUtcDate(a.expiryDate),
      days,
      level: a.level === 'expired' ? 'expired' : Number(a.level),
      recommendation: expiryRecommendation(days),
      message: a.message,
      readAt: a.readAt || null,
      emailStatus: a.emailStatus || 'not_configured',
      emailError: a.emailError || '',
      createdAt: a.createdAt,
    });
  }

  let stockItems = [];
  if (includeLowStock) {
    const stockFilter = { pharmacyId, active: true };
    if (unreadOnly) stockFilter.readAt = null;
    stockItems = await StockAlert.find(stockFilter).sort({ createdAt: -1 }).limit(limit).lean();
  }
  const stockMedIds = [...new Set(stockItems.map(a => String(a.medicineId)))];
  const stockMeds = stockMedIds.length
    ? await Medicine.find({ _id: { $in: stockMedIds }, pharmacyId }).lean()
    : [];
  const stockMedMap = new Map(stockMeds.map(m => [String(m._id), m]));

  const liveStockItems = stockItems.map(a => {
    const med = stockMedMap.get(String(a.medicineId));
    return {
      id: String(a._id),
      type: 'low_stock',
      medicineId: String(a.medicineId),
      medicineName: med ? med.name : '',
      strength: med ? med.strength || '' : '',
      availableQuantity: a.availableQuantity,
      threshold: a.threshold,
      message: a.message,
      clearedAt: a.clearedAt || null,
      readAt: a.readAt || null,
      emailStatus: a.emailStatus || 'not_configured',
      emailError: a.emailError || '',
      createdAt: a.createdAt,
    };
  });

  const items = [...liveExpiryItems, ...liveStockItems]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, limit);

  return {
    items,
    unreadCount: items.filter(i => !i.readAt).length,
    liveExpiryItems,
    liveStockItems,
  };
}

// Reconcile active low-stock alerts immediately after any stock or threshold change (no duplicates).
async function syncStockAlertsForPharmacy(pharmacyId, { now = new Date() } = {}) {
  const [meds, batches] = await Promise.all([
    Medicine.find({ pharmacyId }).lean(),
    Batch.find({ pharmacyId, status: 'active', quantity: { $gt: 0 } }).lean(),
  ]);
  const availableByMedicine = new Map(meds.map(m => [String(m._id), 0]));
  for (const b of batches) {
    if (daysLeft(b.expiryDate, now) < 0) continue;
    const mid = String(b.medicineId);
    if (availableByMedicine.has(mid)) {
      availableByMedicine.set(mid, availableByMedicine.get(mid) + b.quantity);
    }
  }

  let createdCount = 0;
  for (const med of meds) {
    const threshold = Number.isInteger(med.lowStockThreshold) ? med.lowStockThreshold : 0;
    const availableQuantity = availableByMedicine.get(String(med._id)) || 0;
    const activeQuery = { pharmacyId, medicineId: med._id, active: true };
    if (threshold <= 0 || availableQuantity > threshold) {
      await StockAlert.updateOne(activeQuery, { $set: { clearedAt: now, active: false } });
      continue;
    }
    const medicineName = med.strength ? `${med.name} ${med.strength}` : med.name;
    const message = buildLowStockAlertMsg(medicineName, availableQuantity, threshold);
    const existing = await StockAlert.findOne(activeQuery).lean();
    if (existing) {
      await StockAlert.updateOne(
        { _id: existing._id, pharmacyId },
        { $set: { threshold, availableQuantity, message } }
      );
      continue;
    }
    try {
      await StockAlert.create({
        pharmacyId,
        medicineId: med._id,
        threshold,
        availableQuantity,
        message,
        emailStatus: 'not_configured',
      });
      createdCount += 1;
    } catch (err) {
      if (err && err.code !== 11000) throw err;
    }
  }
  return { createdCount };
}

// Recompute and refresh cached DailySummary from live DB totals after any stock change.
async function refreshDailySummary(pharmacyId, pharmacy, { now = new Date() } = {}) {
  const items = await getEnrichedBatches(pharmacyId, pharmacy, { now });
  const snapshot = summarizeBatches(items, now);
  const summaryText = buildTemplateSummary(snapshot);
  const dateKey = mogadishuDateKey(now);
  await DailySummary.findOneAndUpdate(
    { pharmacyId, dateKey },
    { $set: { summaryText, source: 'template', error: '' } },
    { upsert: true, returnDocument: 'after' }
  );
  return { dateKey, summaryText, source: 'template', snapshot };
}

async function onStockChanged(pharmacyId, pharmacy, { now = new Date() } = {}) {
  await Promise.all([
    syncStockAlertsForPharmacy(pharmacyId, { now }),
    refreshDailySummary(pharmacyId, pharmacy, { now }),
  ]);
}

function validateRegisterInput(input = {}) {
  const medicineName = String(input.medicineName || '').trim();
  const category = String(input.category || '').trim();
  const strength = String(input.strength || '').trim();
  const batchNo = String(input.batchNo || '').trim().toUpperCase();
  const barcodeInput = input.barcode;
  const barcodeInputInvalidType = barcodeInput !== undefined && barcodeInput !== null && typeof barcodeInput !== 'string';
  const barcode = typeof barcodeInput === 'string' ? barcodeInput.trim() : '';
  const supplier = String(input.supplier || '').trim();
  const expiryRaw = String(input.expiryDate || '').trim();
  const expiryDate = expiryRaw ? parseExpiry(expiryRaw) : null;

  const missingFields = [];
  if (!medicineName) missingFields.push('medicineName');
  if (!category) missingFields.push('category');
  if (!batchNo) missingFields.push('batchNo');

  let quantity = null;
  if (input.quantity !== undefined && input.quantity !== null && input.quantity !== '') {
    const q = Number(input.quantity);
    if (Number.isInteger(q) && q >= 0) quantity = q;
    else missingFields.push('quantity');
  } else {
    missingFields.push('quantity');
  }

  let normalizedExpiry = '';
  if (expiryDate) {
    normalizedExpiry = /^\d{4}-\d{2}$/.test(expiryRaw) ? expiryRaw : formatUtcDate(expiryDate);
  } else {
    missingFields.push('expiryDate');
  }

  let purchasePrice = null;
  let priceError = false;
  if (input.purchasePrice !== undefined && input.purchasePrice !== null && input.purchasePrice !== '') {
    const p = Number(input.purchasePrice);
    if (Number.isFinite(p) && p >= 0) purchasePrice = p;
    else priceError = true;
  }

  const strengthConflict = detectStrengthConflict(medicineName, strength);
  if (strengthConflict.conflict) {
    missingFields.push('strength');
  }

  return {
    draft: {
      medicineName,
      strength,
      category,
      batchNo,
      barcode,
      quantity,
      expiryDate: normalizedExpiry,
      resolvedExpiryDate: expiryDate ? formatUtcDate(expiryDate) : '',
      supplier,
      purchasePrice,
    },
    expiryDate,
    missingFields,
    strengthConflict,
    priceError,
    barcodeError: barcodeInputInvalidType || barcode.length > 128 || /[\u0000-\u001f\u007f]/.test(barcode),
    barcodeCheckDigitError: /^\d+$/.test(barcode) && [8, 12, 13, 14].includes(barcode.length)
      && !hasValidCheckDigit(barcode),
  };
}

// Shared batch registration logic reused by POST /api/batches and confirmed A5 chat drafts.
async function createBatchRecord({ pharmacyId, pharmacy, userId, input, source = 'user', logAction = false }) {
  const checked = validateRegisterInput(input);
  const { draft, expiryDate, priceError, barcodeError, barcodeCheckDigitError, strengthConflict } = checked;

  if (strengthConflict?.conflict) {
    return {
      ok: false,
      status: 400,
      error: 'STRENGTH_CONFLICT',
      message: strengthConflict.message,
      strengthConflict,
    };
  }

  if (priceError) {
    return { ok: false, status: 400, error: 'VALIDATION_ERROR', message: 'Purchase price must be 0 or greater' };
  }
  if (barcodeError) {
    return { ok: false, status: 400, error: 'INVALID_BARCODE', message: 'Barcode is invalid' };
  }
  if (barcodeCheckDigitError) {
    return { ok: false, status: 400, error: 'INVALID_BARCODE_CHECK_DIGIT', message: 'Barcode check digit is invalid' };
  }
  if (!draft.medicineName || !draft.category || !draft.batchNo) {
    return {
      ok: false,
      status: 400,
      error: 'VALIDATION_ERROR',
      message: 'medicineName, category, and batchNo are required',
    };
  }
  if (draft.quantity === null) {
    return {
      ok: false,
      status: 400,
      error: 'VALIDATION_ERROR',
      message: 'quantity must be a non-negative integer',
    };
  }
  if (!expiryDate) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_EXPIRY',
      message: 'expiryDate must be YYYY-MM or YYYY-MM-DD',
    };
  }

  const medByBarcode = draft.barcode
    ? await Medicine.findOne({ pharmacyId, barcode: draft.barcode })
    : null;
  let med = await Medicine.findOne({
    pharmacyId,
    name: draft.medicineName,
    strength: draft.strength,
  }).collation({ locale: 'en', strength: 2 });

  if (medByBarcode) {
    if (med && String(med._id) !== String(medByBarcode._id)) {
      return { ok: false, status: 409, error: 'BARCODE_CONFLICT', message: 'Barcode is already linked to another medicine' };
    }
    const sameName = medByBarcode.name.toLocaleLowerCase() === draft.medicineName.toLocaleLowerCase();
    const sameStrength = (medByBarcode.strength || '').toLocaleLowerCase() === draft.strength.toLocaleLowerCase();
    const sameCategory = canonicalIntakeCategory(medByBarcode.category).toLowerCase() === canonicalIntakeCategory(draft.category).toLowerCase();
    if (!sameName || !sameStrength || !sameCategory) {
      return { ok: false, status: 409, error: 'BARCODE_CONFLICT', message: 'Barcode is already linked to another medicine' };
    }
    med = medByBarcode;
  }

  if (med && draft.barcode && med.barcode && med.barcode !== draft.barcode) {
    return { ok: false, status: 409, error: 'BARCODE_CONFLICT', message: 'Medicine already has a different barcode' };
  }

  if (!med) {
    med = await Medicine.create({
      pharmacyId,
      name: draft.medicineName, // stored exactly as entered
      strength: draft.strength,
      category: draft.category,
      ...(draft.barcode ? { barcode: draft.barcode } : {}),
    });
  } else if (draft.barcode && !med.barcode) {
    med.barcode = draft.barcode;
    await med.save();
  }

  const batch = await Batch.create({
    pharmacyId,
    medicineId: med._id,
    batchNo: draft.batchNo,
    quantity: draft.quantity,
    expiryDate,
    supplier: draft.supplier,
    purchasePrice: draft.purchasePrice === null ? undefined : draft.purchasePrice,
    status: draft.quantity === 0 ? 'finished' : 'active',
  });

  let log = null;
  if (logAction) {
    log = await ActionLog.create({
      pharmacyId,
      userId,
      batchId: batch._id,
      action: `register_batch:0->${draft.quantity}`,
      type: 'register_batch',
      previousQuantity: 0,
      newQuantity: draft.quantity,
      source,
      note: draft.supplier ? `Supplier: ${draft.supplier}` : '',
    });
  }

  const medById = new Map([[String(med._id), med.toObject()]]);
  return {
    ok: true,
    item: enrichBatch(batch.toObject(), medById, pharmacy?.thresholds),
    batch,
    log,
  };
}

// Shared deterministic stock action execution (used by direct actions B4 and confirmed agent proposals A3/A5).
async function applyStockAction({ pharmacyId, userId, batchId, type, quantity, note, source = 'user' }) {
  const batch = await Batch.findOne({ _id: batchId, pharmacyId });
  if (!batch) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Batch not found' };
  }

  const prevQty = batch.quantity;
  let newQty = prevQty;
  let actionLabel = '';

  if (type === 'sold') {
    const soldQuantity = Number(quantity);
    if (!Number.isInteger(soldQuantity) || soldQuantity < 1) {
      return { ok: false, status: 400, error: 'VALIDATION_ERROR', message: 'The sold quantity must be a whole number greater than zero.' };
    }
    if (batch.status !== 'active') {
      return { ok: false, status: 400, error: 'BATCH_NOT_ACTIVE', message: 'This batch is not currently active.' };
    }
    if (daysLeft(batch.expiryDate, new Date()) < 0) {
      return { ok: false, status: 400, error: 'EXPIRED_BATCH', message: 'An expired batch cannot be recorded as a sale.' };
    }
    if (soldQuantity > prevQty) {
      return { ok: false, status: 400, error: 'INSUFFICIENT_STOCK', message: 'The sold quantity exceeds the quantity in this batch.' };
    }

    const updated = await Batch.findOneAndUpdate(
      { _id: batch._id, pharmacyId, status: 'active', quantity: { $gte: soldQuantity } },
      { $inc: { quantity: -soldQuantity } },
      { returnDocument: 'after' }
    );
    if (!updated) {
      return { ok: false, status: 409, error: 'STOCK_CHANGED', message: 'Stock changed. Refresh the batch and review it again.' };
    }
    newQty = updated.quantity;
    if (newQty === 0) {
      await Batch.updateOne(
        { _id: updated._id, pharmacyId, status: 'active', quantity: 0 },
        { $set: { status: 'finished' } }
      );
      updated.status = 'finished';
    }
    actionLabel = `sold:${newQty + soldQuantity}->${newQty}`;
    const log = await ActionLog.create({
      pharmacyId,
      userId,
      batchId: updated._id,
      action: actionLabel,
      type: 'sold',
      previousQuantity: newQty + soldQuantity,
      newQuantity: newQty,
      source,
      note: typeof note === 'string' ? note.trim().slice(0, 300) : '',
    });
    return { ok: true, batch: updated, log };
  }

  if (type === 'set_quantity') {
    const parsed = Number(quantity);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return { ok: false, status: 400, error: 'VALIDATION_ERROR', message: 'Quantity must be a non-negative integer' };
    }
    newQty = parsed;
    batch.quantity = parsed;
    if (parsed === 0 && batch.status === 'active') {
      batch.status = 'finished';
    } else if (parsed > 0 && batch.status !== 'active') {
      batch.status = 'active';
    }
    actionLabel = `set_quantity:${prevQty}->${newQty}`;
  } else if (type === 'finished') {
    newQty = 0;
    batch.quantity = 0;
    batch.status = 'finished';
    actionLabel = 'finished';
  } else if (type === 'removed') {
    newQty = 0;
    batch.quantity = 0;
    batch.status = 'removed';
    actionLabel = 'removed';
  } else {
    return { ok: false, status: 400, error: 'VALIDATION_ERROR', message: 'Invalid action type' };
  }

  await batch.save();
  const log = await ActionLog.create({
    pharmacyId,
    userId,
    batchId: batch._id,
    action: actionLabel,
    type,
    previousQuantity: prevQty,
    newQuantity: newQty,
    source,
    note: typeof note === 'string' ? note.trim().slice(0, 300) : '',
  });

  return { ok: true, batch, log };
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function parseThresholds(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > 8) return null;
  const nums = [...new Set(input.map(Number))].sort((a, b) => a - b);
  if (nums.some(n => !Number.isInteger(n) || n < 0 || n > 365)) return null;
  return nums;
}

function filterReportItems(items, { level: lvlFilter, from, to, category, supplier, includeNormal } = {}) {
  return items.filter(item => {
    if (item.status !== 'active' || item.quantity <= 0) return false;
    if (lvlFilter) {
      if (['expired', 'urgent', 'soon', 'normal'].includes(lvlFilter)) {
        if (item.bucket !== lvlFilter) return false;
      } else if (String(item.level) !== String(lvlFilter)) {
        return false;
      }
    } else if (!includeNormal && item.bucket === 'normal') {
      return false;
    }
    if (from && item.expiryDate < from) return false;
    if (to && item.expiryDate > to) return false;
    if (category && item.category.toLowerCase() !== String(category).trim().toLowerCase()) return false;
    if (supplier && !item.supplier.toLowerCase().includes(String(supplier).trim().toLowerCase())) return false;
    return true;
  });
}

function buildSupplierReturnDraft(batches, { supplier = '', pharmacyName = '' } = {}) {
  const cleanSupplier = String(supplier || batches[0]?.supplier || '').trim();
  const safePharmacy = String(pharmacyName || 'The pharmacy').trim();
  const lines = [
    `Hello ${cleanSupplier || 'supplier'},`,
    `We are ${safePharmacy}. We would like to discuss returning or exchanging these medicines:`,
  ];
  let totalKnownValue = 0;
  let missingPrice = 0;

  for (const b of batches) {
    const valStr = b.purchasePrice != null
      ? ` ($${(b.quantity * b.purchasePrice).toFixed(2)})`
      : ' (no price recorded)';
    if (b.purchasePrice != null) totalKnownValue += b.quantity * b.purchasePrice;
    else missingPrice += 1;
    const label = b.isExpired ? 'EXPIRED' : `${b.days} days left`;
    lines.push(`- ${b.medicineName}${b.strength ? ' ' + b.strength : ''} | Batch: ${b.batchNo} | Quantity: ${b.quantity} | Expires: ${b.expiryDate} (${label})${valStr}`);
  }
  if (totalKnownValue > 0) {
    lines.push(`Known total value: $${totalKnownValue.toFixed(2)}${missingPrice > 0 ? ` (${missingPrice} batches have no price)` : ''}.`);
  }
  lines.push('Please contact us to confirm the next step. Thank you.');
  const message = lines.join('\n');
  return {
    supplier: cleanSupplier,
    message,
    waUrl: `https://wa.me/?text=${encodeURIComponent(message.slice(0, 1800))}`,
    totalKnownValue: Number(totalKnownValue.toFixed(2)),
    missingPrice,
  };
}

function buildPriorityTemplateExplanation(ranked) {
  if (!ranked.items || ranked.items.length === 0) {
    return 'No batches are expired or due to expire within 90 days today. Continue routine monitoring.';
  }
  const top = ranked.items.slice(0, 4).map(i => {
    const verb = i.days <= 7 || i.action === 'remove'
      ? ACTION_REMOVE_TEXT
      : ACTION_DECIDE_TEXT;
    return `- ${i.medicineName} (${i.batchNo}): ${verb} — ${i.days < 0 ? Math.abs(i.days) + ' days ago' : i.days + ' days left'}${i.value > 0 ? `, $${i.value.toFixed(2)}` : ''}.`;
  });
  return [`Today’s priorities (${ranked.items.length} batches):`, ...top].join('\n');
}

module.exports = {
  enrichBatch,
  getEnrichedBatches,
  getMedicineStock,
  computeExpiryTotals,
  summarizeBatches,
  extractStrengthTokens,
  detectStrengthConflict,
  getLiveAlerts,
  syncStockAlertsForPharmacy,
  refreshDailySummary,
  onStockChanged,
  buildLowStockAlertMsg,
  validateRegisterInput,
  createBatchRecord,
  applyStockAction,
  escapeRegex,
  isValidEmail,
  parseThresholds,
  filterReportItems,
  buildSupplierReturnDraft,
  buildPriorityTemplateExplanation,
};
