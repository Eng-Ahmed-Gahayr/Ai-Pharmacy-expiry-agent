const { Medicine, Batch, ActionLog } = require('../models');
const { parseExpiry, daysLeft, level, statusBucket, formatUtcDate, mogadishuDateKey } = require('../expiry');
const { hasValidCheckDigit } = require('./barcode');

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
    Batch.find({ pharmacyId, status: 'active', quantity: { $gt: 0 } }).lean(),
  ]);
  const availableByMedicine = new Map(medicines.map(m => [String(m._id), 0]));
  for (const batch of batches) {
    if (daysLeft(batch.expiryDate, now) < 0) continue;
    const medicineId = String(batch.medicineId);
    if (availableByMedicine.has(medicineId)) {
      availableByMedicine.set(medicineId, availableByMedicine.get(medicineId) + batch.quantity);
    }
  }
  return medicines.map(m => {
    const availableQuantity = availableByMedicine.get(String(m._id)) || 0;
    const lowStockThreshold = Number.isInteger(m.lowStockThreshold) ? m.lowStockThreshold : 0;
    return {
      id: String(m._id),
      name: m.name,
      strength: m.strength || '',
      category: m.category,
      availableQuantity,
      lowStockThreshold,
      needsRestock: lowStockThreshold > 0 && availableQuantity <= lowStockThreshold,
    };
  });
}

function summarizeBatches(items, now = new Date()) {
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
    dateKey: mogadishuDateKey(now),
    counts,
    availableStock,
    expiredStock,
    totalQuantity: availableStock + expiredStock,
    valueAtRisk: Number(valueAtRisk.toFixed(2)),
    missingPrice,
    topItems: activeItems.filter(b => b.bucket !== 'normal').slice(0, 15),
  };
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
    priceError,
    barcodeError: barcodeInputInvalidType || barcode.length > 128 || /[\u0000-\u001f\u007f]/.test(barcode),
    barcodeCheckDigitError: /^\d+$/.test(barcode) && [8, 12, 13, 14].includes(barcode.length)
      && !hasValidCheckDigit(barcode),
  };
}

// Shared batch registration logic reused by POST /api/batches and confirmed A5 chat drafts.
async function createBatchRecord({ pharmacyId, pharmacy, userId, input, source = 'user', logAction = false }) {
  const checked = validateRegisterInput(input);
  const { draft, expiryDate, priceError, barcodeError, barcodeCheckDigitError } = checked;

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
    if (!sameName || !sameStrength || medByBarcode.category !== draft.category) {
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
      note: draft.supplier ? `Keene: ${draft.supplier}` : '',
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
      return { ok: false, status: 400, error: 'VALIDATION_ERROR', message: 'Tirada la iibiyey waa inay noqotaa tiro dhan oo ka weyn eber.' };
    }
    if (batch.status !== 'active') {
      return { ok: false, status: 400, error: 'BATCH_NOT_ACTIVE', message: 'Batch-kan hadda kayd firfircoon kuma jiro.' };
    }
    if (daysLeft(batch.expiryDate, new Date()) < 0) {
      return { ok: false, status: 400, error: 'EXPIRED_BATCH', message: 'Batch dhacay lagama diiwaangelin karo iib.' };
    }
    if (soldQuantity > prevQty) {
      return { ok: false, status: 400, error: 'INSUFFICIENT_STOCK', message: 'Tirada la iibiyey waxay ka badan tahay tirada batch-ka ku jirta.' };
    }

    const updated = await Batch.findOneAndUpdate(
      { _id: batch._id, pharmacyId, status: 'active', quantity: { $gte: soldQuantity } },
      { $inc: { quantity: -soldQuantity } },
      { returnDocument: 'after' }
    );
    if (!updated) {
      return { ok: false, status: 409, error: 'STOCK_CHANGED', message: 'Kaydku wuu isbeddelay. Dib u cusboonaysii batch-ka oo mar kale hubi.' };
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
  const safePharmacy = String(pharmacyName || 'Farmashiga').trim();
  const lines = [
    `Asc ${cleanSupplier || 'keenaha'},`,
    `Waxaan nahay ${safePharmacy}. Waxaan jeclaan lahayn inaan kala hadalno soo celinta ama beddelka dawooyinkan:`,
  ];
  let totalKnownValue = 0;
  let missingPrice = 0;

  for (const b of batches) {
    const valStr = b.purchasePrice != null
      ? ` ($${(b.quantity * b.purchasePrice).toFixed(2)})`
      : ' (qiimo aan ku qornayn)';
    if (b.purchasePrice != null) totalKnownValue += b.quantity * b.purchasePrice;
    else missingPrice += 1;
    const label = b.isExpired ? 'DHACAY' : `${b.days} maalmood haray`;
    lines.push(`- ${b.medicineName}${b.strength ? ' ' + b.strength : ''} | Batch: ${b.batchNo} | Tiro: ${b.quantity} | Dhacaya: ${b.expiryDate} (${label})${valStr}`);
  }
  if (totalKnownValue > 0) {
    lines.push(`Wadarta qiimaha la yaqaan: $${totalKnownValue.toFixed(2)}${missingPrice > 0 ? ` (${missingPrice} batch qiimo ma leh)` : ''}.`);
  }
  lines.push('Fadlan nala soo xidhiidh si aan u xaqiijinno tallaabada xigta. Mahadsanid.');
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
    return 'Maanta ma jiraan batch-yo dhacay ama 90 maalmood gudahood dhacaya. Si caadi ah u sii wad la socodka.';
  }
  const top = ranked.items.slice(0, 4).map(i => {
    const verb = i.action === 'remove'
      ? 'Ka saar (dhacay — lama iibin karo)'
      : i.action === 'contact_supplier'
        ? `La xidhiidh keenaha (${i.supplier})`
        : 'Hore u iibi';
    return `- ${i.medicineName} (${i.batchNo}): ${verb} — ${i.days < 0 ? Math.abs(i.days) + ' maalmood dhaafay' : i.days + ' maalmood haray'}${i.value > 0 ? `, $${i.value.toFixed(2)}` : ''}.`;
  });
  return [`Mudnaanta maanta (${ranked.items.length} batch):`, ...top].join('\n');
}

module.exports = {
  enrichBatch,
  getEnrichedBatches,
  getMedicineStock,
  summarizeBatches,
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
