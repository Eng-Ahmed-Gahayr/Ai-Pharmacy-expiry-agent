const mongoose = require('mongoose');
const { Pharmacy, User, Medicine, Batch } = require('../../models');
const { connectDb } = require('../db');
const { hashPassword } = require('../auth');
const { runExpiryJob } = require('../jobs');
const { refreshDailySummary } = require('../helpers');

function dateOffset(days) {
  const eatNowMs = Date.now() + 3 * 3600000;
  return new Date(`${new Date(eatNowMs + days * 86400000).toISOString().slice(0, 10)}T00:00:00.000Z`);
}

async function main() {
  const explicitUri = (process.env.MONGODB_URI || '').trim();
  if (!explicitUri) {
    console.error('Set MONGODB_URI explicitly to your MongoDB Atlas connection string before running seed:atlas.');
    process.exit(1);
  }

  const adminName = (process.env.ADMIN_NAME || 'Admin').trim();
  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || '';

  const demoPharmacyName = (process.env.DEMO_PHARMACY_NAME || 'Demo Pharmacy').trim();
  const demoOwnerName = (process.env.DEMO_OWNER_NAME || 'Demo Owner').trim();
  const demoOwnerEmail = (process.env.DEMO_OWNER_EMAIL || 'demo.owner@pharmacy.example').trim().toLowerCase();
  const demoOwnerPassword = process.env.DEMO_OWNER_PASSWORD || '';

  if (!adminEmail || adminPassword.length < 8) {
    console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD (min 8 chars) before running seed:atlas.');
    process.exit(1);
  }
  if (!demoOwnerEmail || demoOwnerPassword.length < 8) {
    console.error('Set DEMO_OWNER_EMAIL and DEMO_OWNER_PASSWORD (min 8 chars) before running seed:atlas.');
    process.exit(1);
  }

  await connectDb(explicitUri);
  try {
    // 1. Admin account (idempotent)
    let admin = await User.findOne({ email: adminEmail }).lean();
    if (!admin) {
      admin = await User.create({
        name: adminName,
        email: adminEmail,
        passwordHash: hashPassword(adminPassword),
        role: 'admin',
        active: true,
      });
      console.log(`Created admin account for ${adminEmail}.`);
    } else {
      console.log(`Admin account already exists for ${adminEmail}. No password changed.`);
    }

    // 2. Demo pharmacy + owner account (idempotent)
    let owner = await User.findOne({ email: demoOwnerEmail }).lean();
    let pharmacy;
    if (owner) {
      if (owner.role !== 'owner' || !owner.pharmacyId) {
        console.error(`Existing user ${demoOwnerEmail} is not a pharmacy owner.`);
        process.exitCode = 1;
        return;
      }
      pharmacy = await Pharmacy.findById(owner.pharmacyId);
      if (!pharmacy) {
        console.error(`Demo owner ${demoOwnerEmail} has no linked pharmacy.`);
        process.exitCode = 1;
        return;
      }
      console.log(`Demo owner already exists for ${demoOwnerEmail} (pharmacy: ${pharmacy.name}).`);
    } else {
      pharmacy = await Pharmacy.create({
        name: demoPharmacyName,
        city: 'Hargeysa',
        alertEmail: '',
        thresholds: [7, 30, 60, 90],
        active: true,
        subscriptionStatus: 'active',
        subscriptionPlan: 'basic',
        branchLimit: 1,
        monthlyPriceUsd: 0,
      });
      pharmacy.accountPharmacyId = pharmacy._id;
      await pharmacy.save();

      owner = await User.create({
        pharmacyId: pharmacy._id,
        pharmacyIds: [pharmacy._id],
        accountPharmacyId: pharmacy._id,
        name: demoOwnerName,
        email: demoOwnerEmail,
        passwordHash: hashPassword(demoOwnerPassword),
        role: 'owner',
        active: true,
      });
      console.log(`Created demo pharmacy "${pharmacy.name}" and owner ${demoOwnerEmail}.`);
    }

    // 3. Made-up demo medicines and batches (expired, 5d, 20d, 60d missing price, low stock, normal)
    const demoItems = [
      {
        name: 'Amoxicillin',
        strength: '500mg',
        category: 'Capsule',
        lowStockThreshold: 0,
        batch: { batchNo: 'DEMO-EXP-01', quantity: 10, expiryDate: dateOffset(-10), supplier: 'SomMed Wholesale', purchasePrice: 2.5 },
      },
      {
        name: 'Ciprofloxacin',
        strength: '500mg',
        category: 'Tablet',
        lowStockThreshold: 0,
        batch: { batchNo: 'DEMO-D5-01', quantity: 8, expiryDate: dateOffset(5), supplier: 'Hargeisa Pharma Dist', purchasePrice: 3.0 },
      },
      {
        name: 'Paracetamol',
        strength: '500mg',
        category: 'Tablet',
        lowStockThreshold: 0,
        batch: { batchNo: 'DEMO-D20-01', quantity: 25, expiryDate: dateOffset(20), supplier: 'SomMed Wholesale', purchasePrice: 1.2 },
      },
      {
        name: 'Metformin',
        strength: '850mg',
        category: 'Tablet',
        lowStockThreshold: 0,
        batch: { batchNo: 'DEMO-D60-01', quantity: 15, expiryDate: dateOffset(60), supplier: 'RedSea Medical' },
      },
      {
        name: 'ORS Sachet',
        strength: '20.5g',
        category: 'Other',
        lowStockThreshold: 10,
        batch: { batchNo: 'DEMO-LOW-01', quantity: 3, expiryDate: dateOffset(180), supplier: 'SomMed Wholesale', purchasePrice: 0.5 },
      },
      {
        name: 'Vitamin C',
        strength: '1000mg',
        category: 'Tablet',
        lowStockThreshold: 0,
        batch: { batchNo: 'DEMO-OK-01', quantity: 40, expiryDate: dateOffset(240), supplier: 'RedSea Medical', purchasePrice: 1.0 },
      },
    ];

    let batchesCreated = 0;
    for (const item of demoItems) {
      let medDoc = await Medicine.findOne({
        pharmacyId: pharmacy._id,
        name: item.name,
        strength: item.strength,
      }).collation({ locale: 'en', strength: 2 });

      if (!medDoc) {
        medDoc = await Medicine.create({
          pharmacyId: pharmacy._id,
          name: item.name,
          strength: item.strength,
          category: item.category,
          lowStockThreshold: item.lowStockThreshold,
        });
      }

      const existingBatch = await Batch.findOne({
        pharmacyId: pharmacy._id,
        medicineId: medDoc._id,
        batchNo: item.batch.batchNo,
      }).lean();

      if (!existingBatch) {
        await Batch.create({
          pharmacyId: pharmacy._id,
          medicineId: medDoc._id,
          batchNo: item.batch.batchNo,
          quantity: item.batch.quantity,
          expiryDate: item.batch.expiryDate,
          supplier: item.batch.supplier || '',
          purchasePrice: item.batch.purchasePrice,
          status: 'active',
        });
        batchesCreated += 1;
      }
    }

    const jobRes = await runExpiryJob({ pharmacyId: pharmacy._id, recordJobRun: true, sendEmails: false });
    const sumRes = await refreshDailySummary(pharmacy._id, pharmacy);

    console.log(JSON.stringify({
      ok: true,
      adminEmail,
      demoPharmacyName: pharmacy.name,
      demoOwnerEmail,
      batchesCreated,
      alertsCreated: jobRes.alertsCreated,
      lowStockAlertsCreated: jobRes.lowStockAlertsCreated,
      valueAtRisk: sumRes.snapshot.valueAtRisk,
      missingPrice: sumRes.snapshot.missingPrice,
      counts: sumRes.snapshot.counts,
      availableStock: sumRes.snapshot.availableStock,
      expiredStock: sumRes.snapshot.expiredStock,
    }, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(err => {
  console.error('seed:atlas failed:', err.message);
  process.exit(1);
});
