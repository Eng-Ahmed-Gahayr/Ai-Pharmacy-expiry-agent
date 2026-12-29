const { Schema, model } = require('mongoose');

const ref = name => ({ type: Schema.Types.ObjectId, ref: name, required: true });
const text = { type: String, required: true, trim: true };
const opts = { timestamps: true };

const pharmacy = new Schema({
  name: text,
  city: { type: String, default: 'Hargeysa' },
  alertEmail: { type: String, trim: true, lowercase: true, default: '' },
  thresholds: { type: [Number], default: [7, 30, 60, 90] },
  active: { type: Boolean, default: true },
  subscriptionStatus: { type: String, enum: ['active', 'unpaid'], default: 'active' },
  accountPharmacyId: { type: Schema.Types.ObjectId, ref: 'Pharmacy', default: null },
  subscriptionPlan: { type: String, enum: ['basic', 'pro'], default: 'basic' },
  branchLimit: { type: Number, min: 1, max: 50, default: 1 },
  monthlyPriceUsd: { type: Number, min: 0, max: 100000, default: 0 },
}, opts);

const user = new Schema({
  pharmacyId: { ...ref('Pharmacy'), required() { return this.role !== 'admin'; } },
  pharmacyIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Pharmacy' }], default: [] },
  accountPharmacyId: { type: Schema.Types.ObjectId, ref: 'Pharmacy', default: null },
  name: text,
  email: { ...text, lowercase: true, unique: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['owner', 'employee', 'admin'], required: true },
  active: { type: Boolean, default: true },
}, opts);

const medicine = new Schema({
  pharmacyId: ref('Pharmacy'),
  name: text,
  strength: { type: String, trim: true, default: '' },
  category: text,
  barcode: { type: String, trim: true, default: '' },
  lowStockThreshold: { type: Number, min: 0, max: 1000000, default: 0, validate: Number.isInteger },
}, opts);
medicine.index({ pharmacyId: 1, name: 1, strength: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
medicine.index(
  { pharmacyId: 1, barcode: 1 },
  { unique: true, partialFilterExpression: { barcode: { $type: 'string', $gt: '' } } }
);

const barcodeCatalogue = new Schema({
  barcode: { type: String, required: true, trim: true, maxlength: 128 },
  name: { type: String, required: true, trim: true, maxlength: 200 },
  strength: { type: String, trim: true, default: '', maxlength: 80 },
  form: { type: String, required: true, trim: true, maxlength: 80 },
}, { versionKey: false, strict: 'throw' });
barcodeCatalogue.index({ barcode: 1 }, { unique: true });

const batch = new Schema({
  pharmacyId: ref('Pharmacy'),
  medicineId: ref('Medicine'),
  batchNo: { ...text, uppercase: true },
  quantity: { type: Number, required: true, min: 0, validate: Number.isInteger },
  expiryDate: { type: Date, required: true },
  supplier: { type: String, trim: true, default: '' },
  purchasePrice: { type: Number, min: 0 }, // qiimaha hal xabbo
  status: { type: String, enum: ['active', 'removed', 'finished'], default: 'active' },
  lastCountedAt: { type: Date, default: null },
}, opts);
batch.index({ pharmacyId: 1, medicineId: 1, batchNo: 1 }, { unique: true });
batch.index({ pharmacyId: 1, expiryDate: 1 });

const alert = new Schema({
  pharmacyId: ref('Pharmacy'),
  batchId: ref('Batch'),
  expiryDate: { type: Date, required: true },
  level: text,
  message: text,
  readAt: Date,
  emailStatus: {
    type: String,
    enum: ['sent', 'failed', 'not_configured', 'skipped'],
    default: 'not_configured',
  },
  emailError: { type: String, default: '' },
  emailSentAt: Date,
}, opts);
// Hal digniin heer kasta; haddii taariikhda la saxo, mid cusub ayaa la oggol yahay.
alert.index({ batchId: 1, level: 1, expiryDate: 1 }, { unique: true });

const stockAlert = new Schema({
  pharmacyId: ref('Pharmacy'),
  medicineId: ref('Medicine'),
  threshold: { type: Number, min: 1, required: true },
  availableQuantity: { type: Number, min: 0, required: true },
  message: text,
  readAt: Date,
  clearedAt: Date,
  active: { type: Boolean, default: true },
  emailStatus: {
    type: String,
    enum: ['sent', 'failed', 'not_configured', 'skipped'],
    default: 'not_configured',
  },
  emailError: { type: String, default: '' },
  emailSentAt: Date,
}, opts);
stockAlert.index(
  { pharmacyId: 1, medicineId: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);

const restockRequest = new Schema({
  pharmacyId: ref('Pharmacy'),
  medicineId: ref('Medicine'),
  requestedQuantity: { type: Number, min: 1, required: true, validate: Number.isInteger },
  supplier: { type: String, trim: true, default: '', maxlength: 160 },
  note: { type: String, trim: true, default: '', maxlength: 300 },
  status: { type: String, enum: ['requested', 'received', 'cancelled'], default: 'requested' },
  createdBy: ref('User'),
}, opts);
restockRequest.index({ pharmacyId: 1, createdAt: -1 });

const actionLog = new Schema({
  pharmacyId: ref('Pharmacy'),
  userId: ref('User'),
  batchId: ref('Batch'),
  action: text,
  type: { type: String, default: '' },
  previousQuantity: Number,
  newQuantity: Number,
  source: { type: String, enum: ['user', 'agent_confirmed'], default: 'user' },
  note: String,
}, opts);

const jobRun = new Schema({
  jobName: { type: String, required: true, default: 'daily_expiry' },
  runDate: { type: String, required: true }, // YYYY-MM-DD in Africa/Mogadishu
  startedAt: { type: Date, required: true },
  finishedAt: Date,
  status: { type: String, enum: ['running', 'success', 'failed'], default: 'running' },
  alertsCreated: { type: Number, default: 0 },
  lowStockAlertsCreated: { type: Number, default: 0 },
  emailsSent: { type: Number, default: 0 },
  emailsFailed: { type: Number, default: 0 },
  error: { type: String, default: '' },
}, opts);
jobRun.index({ jobName: 1, runDate: 1 });

const errorLog = new Schema({
  context: { type: String, required: true },
  message: { type: String, required: true },
  stack: { type: String, default: '' },
  pharmacyId: { type: Schema.Types.ObjectId, ref: 'Pharmacy' },
  userId: { type: Schema.Types.ObjectId, ref: 'User' },
  meta: { type: Schema.Types.Mixed },
}, opts);

const backupRun = new Schema({
  startedAt: { type: Date, required: true },
  finishedAt: Date,
  status: { type: String, enum: ['running', 'success', 'failed'], default: 'running' },
  fileName: { type: String, default: '' },
  sizeBytes: { type: Number, default: 0 },
  copiedTo: { type: String, default: '' },
  copyStatus: {
    type: String,
    enum: ['copied', 'not_configured', 'failed'],
    default: 'not_configured',
  },
  prunedCount: { type: Number, default: 0 },
  error: { type: String, default: '' },
}, opts);
backupRun.index({ status: 1, finishedAt: -1 });

const dailySummary = new Schema({
  pharmacyId: ref('Pharmacy'),
  dateKey: { type: String, required: true },
  summaryText: { type: String, required: true },
  source: {
    type: String,
    enum: ['gemini', 'claude', 'template', 'not_configured', 'rate_limited'],
    required: true,
  },
  error: { type: String, default: '' },
}, opts);
dailySummary.index({ pharmacyId: 1, dateKey: 1 }, { unique: true });

const agentProposal = new Schema({
  pharmacyId: ref('Pharmacy'),
  createdBy: ref('User'),
  kind: { type: String, enum: ['stock_action', 'register_batch', 'restock_request'], default: 'stock_action' },
  barcodeSource: { type: String, enum: ['', 'pharmacy', 'catalogue', 'unknown'], default: '' },
  batchId: {
    type: Schema.Types.ObjectId,
    ref: 'Batch',
    required() { return !['register_batch', 'restock_request'].includes(this.kind); },
  },
  type: {
    type: String,
    enum: ['set_quantity', 'finished', 'removed', 'register_batch', 'restock_request'],
    required: true,
  },
  quantity: { type: Number, min: 0, validate: { validator: v => v == null || Number.isInteger(v) } },
  payload: { type: Schema.Types.Mixed },
  missingFields: { type: [String], default: [] },
  note: { type: String, trim: true, default: '' },
  status: { type: String, enum: ['pending', 'confirmed', 'cancelled'], default: 'pending' },
  resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  resolvedAt: Date,
}, opts);
agentProposal.index({ pharmacyId: 1, status: 1, createdAt: -1 });

const importJob = new Schema({
  pharmacyId: ref('Pharmacy'),
  createdBy: ref('User'),
  filename: { type: String, trim: true, default: '' },
  status: { type: String, enum: ['pending', 'confirmed', 'cancelled'], default: 'pending' },
  rows: { type: [Schema.Types.Mixed], default: [] },
  summary: {
    total: { type: Number, default: 0 },
    valid: { type: Number, default: 0 },
    duplicates: { type: Number, default: 0 },
    invalid: { type: Number, default: 0 },
  },
  result: { type: Schema.Types.Mixed },
  resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  resolvedAt: Date,
}, opts);
importJob.index({ pharmacyId: 1, createdAt: -1 });

module.exports = {
  Pharmacy: model('Pharmacy', pharmacy),
  User: model('User', user),
  Medicine: model('Medicine', medicine),
  BarcodeCatalogue: model('BarcodeCatalogue', barcodeCatalogue),
  Batch: model('Batch', batch),
  Alert: model('Alert', alert),
  StockAlert: model('StockAlert', stockAlert),
  RestockRequest: model('RestockRequest', restockRequest),
  ActionLog: model('ActionLog', actionLog),
  JobRun: model('JobRun', jobRun),
  BackupRun: model('BackupRun', backupRun),
  ErrorLog: model('ErrorLog', errorLog),
  DailySummary: model('DailySummary', dailySummary),
  AgentProposal: model('AgentProposal', agentProposal),
  ImportJob: model('ImportJob', importJob),
};
