const assert = require('assert');
const { parseExpiry, daysLeft, level, report, rankDailyPriorities, ACTION_REMOVE_TEXT, ACTION_DECIDE_TEXT } = require('./expiry');
const { Batch } = require('./models');

assert.equal(parseExpiry('2027-02').toISOString().slice(0, 10), '2027-02-28');
assert.equal(parseExpiry('2027-02-30'), null);
assert.equal(parseExpiry('06/2027'), null);

const now = new Date('2026-12-28T22:00:00Z'); // Hargeysa: 29-ka
assert.equal(daysLeft(parseExpiry('2026-12-29'), now), 0);
assert.deepEqual([-1, 0, 7, 8, 30, 31, 90, 91].map(d => level(d)),
  ['expired', 7, 7, 30, 30, 60, 90, 'normal']);

const ranked = rankDailyPriorities([
  { id: '1', batchNo: 'E1', quantity: 5, purchasePrice: 2, expiryDate: parseExpiry('2026-12-20') }, // -9d
  { id: '2', batchNo: 'D7', quantity: 5, purchasePrice: 2, expiryDate: parseExpiry('2027-01-05') }, // 7d
  { id: '3', batchNo: 'D8', quantity: 5, purchasePrice: 2, expiryDate: parseExpiry('2027-01-06') }, // 8d
  { id: '4', batchNo: 'D90', quantity: 5, purchasePrice: 2, expiryDate: parseExpiry('2027-03-29') }, // 90d
  { id: '5', batchNo: 'D91', quantity: 5, purchasePrice: 2, expiryDate: parseExpiry('2027-03-30') }, // 91d
], now);
assert.equal(ranked.items.length, 4);
assert.equal(ranked.items.find(i => i.batchNo === 'E1').action, 'remove');
assert.equal(ranked.items.find(i => i.batchNo === 'E1').recommendation, ACTION_REMOVE_TEXT);
assert.equal(ranked.items.find(i => i.batchNo === 'D7').action, 'remove');
assert.equal(ranked.items.find(i => i.batchNo === 'D7').recommendation, ACTION_REMOVE_TEXT);
assert.equal(ranked.items.find(i => i.batchNo === 'D8').action, 'pharmacist_decide');
assert.equal(ranked.items.find(i => i.batchNo === 'D8').recommendation, ACTION_DECIDE_TEXT);
assert.equal(ranked.items.find(i => i.batchNo === 'D90').action, 'pharmacist_decide');
assert.equal(ranked.items.find(i => i.batchNo === 'D90').recommendation, ACTION_DECIDE_TEXT);

const r = report([
  { quantity: 10, purchasePrice: 2, expiryDate: parseExpiry('2027-01-10') },
  { quantity: 5, expiryDate: parseExpiry('2026-12-01') },
  { quantity: 0, purchasePrice: 9, expiryDate: parseExpiry('2026-12-01') },
], now);
assert.equal(r.items.length, 2);
assert.equal(r.items[0].level, 'expired');
assert.equal(r.valueAtRisk, 20);
assert.equal(r.missingPrice, 1);

const err = new Batch({ quantity: -1 }).validateSync();
for (const f of ['pharmacyId', 'medicineId', 'batchNo', 'quantity', 'expiryDate']) assert(err.errors[f], f);
console.log('Dhammaan tijaabooyinka way gudbeen');
