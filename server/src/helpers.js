const { Medicine, Batch, ActionLog } = require('../models');
const { daysLeft, level, statusBucket, formatUtcDate, mogadishuDateKey } = require('../expiry');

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

// Shared deterministic stock action execution (used by direct actions B4 and confirmed agent proposals A3).
async function applyStockAction({ pharmacyId, userId, batchId, type, quantity, note, source = 'user' }) {
  const batch = await Batch.findOne({ _id: batchId, pharmacyId });
  if (!batch) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Batch not found' };
  }

  const prevQty = batch.quantity;
  let newQty = prevQty;
  let actionLabel = '';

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

module.exports = {
  enrichBatch,
  getEnrichedBatches,
  summarizeBatches,
  applyStockAction,
  escapeRegex,
  isValidEmail,
  parseThresholds,
  filterReportItems,
};
