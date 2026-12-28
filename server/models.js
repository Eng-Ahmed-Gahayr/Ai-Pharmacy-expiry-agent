const { Schema, model } = require('mongoose');

const ref = name => ({ type: Schema.Types.ObjectId, ref: name, required: true });
const text = { type: String, required: true, trim: true };
const opts = { timestamps: true };

const pharmacy = new Schema({
  name: text,
  city: { type: String, default: 'Hargeysa' },
  thresholds: { type: [Number], default: [7, 30, 60, 90] },
  active: { type: Boolean, default: true },
}, opts);

const user = new Schema({
  pharmacyId: { ...ref('Pharmacy'), required() { return this.role !== 'admin'; } },
  name: text,
  email: { ...text, lowercase: true, unique: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['owner', 'employee', 'admin'], required: true },
}, opts);

const medicine = new Schema({
  pharmacyId: ref('Pharmacy'),
  name: text,
  strength: { type: String, trim: true, default: '' },
  category: text,
}, opts);
medicine.index({ pharmacyId: 1, name: 1, strength: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

const batch = new Schema({
  pharmacyId: ref('Pharmacy'),
  medicineId: ref('Medicine'),
  batchNo: { ...text, uppercase: true },
  quantity: { type: Number, required: true, min: 0, validate: Number.isInteger },
  expiryDate: { type: Date, required: true },
  supplier: String,
  purchasePrice: { type: Number, min: 0 }, // qiimaha hal xabbo
  status: { type: String, enum: ['active', 'removed', 'finished'], default: 'active' },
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
}, opts);
// Hal digniin heer kasta; haddii taariikhda la saxo, mid cusub ayaa la oggol yahay.
alert.index({ batchId: 1, level: 1, expiryDate: 1 }, { unique: true });

const actionLog = new Schema({
  pharmacyId: ref('Pharmacy'),
  userId: ref('User'),
  batchId: ref('Batch'),
  action: text,
  note: String,
}, opts);

module.exports = {
  Pharmacy: model('Pharmacy', pharmacy),
  User: model('User', user),
  Medicine: model('Medicine', medicine),
  Batch: model('Batch', batch),
  Alert: model('Alert', alert),
  ActionLog: model('ActionLog', actionLog),
};
