const { Pharmacy, Batch, Medicine, Alert, StockAlert, JobRun } = require('../models');
const { daysLeft, level, mogadishuDateKey, mogadishuHour, formatUtcDate, expiryRecommendation } = require('../expiry');
const { getConfig } = require('./config');
const { sendAlertEmail } = require('./email');
const { logError } = require('./errors');

function buildAlertMessage(medicineName, batchNo, expiryDate, lvl, days) {
  const dateStr = formatUtcDate(expiryDate);
  if (lvl === 'expired') {
    return `${medicineName} (Batch ${batchNo}) wuu dhacay ${dateStr} (${Math.abs(days)} maalmood dhaafay). Ka saar, farmasiiste ha hubiyo.`;
  }
  const advice = expiryRecommendation(days);
  return `${medicineName} (Batch ${batchNo}) wuxuu dhacayaa ${dateStr} (${days} maalmood haray, heerka ${lvl} maalmood).${advice ? ` ${advice}.` : ''}`;
}

function buildLowStockAlertMessage(medicineName, availableQuantity, threshold) {
  return `Kaydka ${medicineName} wuu sii dhammaanayaa: ${availableQuantity} xabbo ayaa la heli karaa, xadka digniintuna waa ${threshold}.`;
}

// Run deterministic expiry checks for one pharmacy or all active pharmacies.
// Safe to call repeatedly: unique index (batchId, level, expiryDate) prevents duplicate alerts.
async function runExpiryJob({ now = new Date(), pharmacyId = null, recordJobRun = true, sendEmails = true } = {}) {
  const runDate = mogadishuDateKey(now);
  let job = null;
  if (recordJobRun) {
    job = await JobRun.create({
      jobName: 'daily_expiry',
      runDate,
      startedAt: new Date(),
      status: 'running',
    });
  }

  let alertsCreated = 0;
  let lowStockAlertsCreated = 0;
  let emailsSent = 0;
  let emailsFailed = 0;

  try {
    const query = pharmacyId ? { _id: pharmacyId, active: true } : { active: true };
    const pharmacies = await Pharmacy.find(query).lean();

    for (const pharmacy of pharmacies) {
      const thresholds = Array.isArray(pharmacy.thresholds) && pharmacy.thresholds.length > 0
        ? pharmacy.thresholds
        : [7, 30, 60, 90];

      const batches = await Batch.find({
        pharmacyId: pharmacy._id,
        status: 'active',
        quantity: { $gt: 0 },
      }).lean();

      const meds = await Medicine.find({ pharmacyId: pharmacy._id }).lean();
      const medById = new Map(meds.map(m => [String(m._id), m]));
      const availableByMedicine = new Map(meds.map(m => [String(m._id), 0]));

      for (const b of batches) {
        const days = daysLeft(b.expiryDate, now);
        if (days >= 0) {
          const medicineId = String(b.medicineId);
          if (availableByMedicine.has(medicineId)) {
            availableByMedicine.set(medicineId, availableByMedicine.get(medicineId) + b.quantity);
          }
        }
        const lvl = level(days, thresholds);
        if (lvl === 'normal') continue;

        const med = medById.get(String(b.medicineId));
        const medName = med ? (med.strength ? `${med.name} ${med.strength}` : med.name) : 'Daawo';
        const message = buildAlertMessage(medName, b.batchNo, b.expiryDate, lvl, days);

        // Insert only if no alert exists yet for (batchId, level, expiryDate).
        const existing = await Alert.findOne({
          batchId: b._id,
          level: String(lvl),
          expiryDate: b.expiryDate,
        }).lean();

        if (existing) continue;

        let created;
        try {
          created = await Alert.create({
            pharmacyId: pharmacy._id,
            batchId: b._id,
            expiryDate: b.expiryDate,
            level: String(lvl),
            message,
            emailStatus: 'not_configured',
          });
          alertsCreated += 1;
        } catch (err) {
          // Concurrent run inserted the exact same alert.
          if (err && err.code === 11000) continue;
          throw err;
        }

        // B6: Email delivery failure must never break dashboard alerts.
        if (sendEmails) {
          const emailRes = await sendAlertEmail({
            to: pharmacy.alertEmail || '',
            subject: lvl === 'expired'
              ? `DIGNIIN DHACAY: ${medName} (${b.batchNo})`
              : `Digniin dhicitaan (${lvl} maalmood): ${medName}`,
            text: message,
          });
          await Alert.updateOne(
            { _id: created._id },
            {
              $set: {
                emailStatus: emailRes.status,
                emailError: emailRes.error || '',
                emailSentAt: emailRes.status === 'sent' ? new Date() : undefined,
              },
            }
          );
          if (emailRes.status === 'sent') emailsSent += 1;
          if (emailRes.status === 'failed') emailsFailed += 1;
        }
      }

      for (const med of meds) {
        const threshold = Number.isInteger(med.lowStockThreshold) ? med.lowStockThreshold : 0;
        const availableQuantity = availableByMedicine.get(String(med._id)) || 0;
        const activeQuery = {
          pharmacyId: pharmacy._id,
          medicineId: med._id,
          active: true,
        };
        if (threshold <= 0 || availableQuantity > threshold) {
          await StockAlert.updateOne(activeQuery, { $set: { clearedAt: now, active: false } });
          continue;
        }

        const medicineName = med.strength ? `${med.name} ${med.strength}` : med.name;
        const message = buildLowStockAlertMessage(medicineName, availableQuantity, threshold);
        const existing = await StockAlert.findOne(activeQuery).lean();
        if (existing) {
          await StockAlert.updateOne(
            { _id: existing._id, pharmacyId: pharmacy._id },
            { $set: { threshold, availableQuantity, message } }
          );
          continue;
        }

        let created;
        try {
          created = await StockAlert.create({
            pharmacyId: pharmacy._id,
            medicineId: med._id,
            threshold,
            availableQuantity,
            message,
            emailStatus: 'not_configured',
          });
          alertsCreated += 1;
          lowStockAlertsCreated += 1;
        } catch (err) {
          if (err && err.code === 11000) continue;
          throw err;
        }

        if (sendEmails) {
          const emailRes = await sendAlertEmail({
            to: pharmacy.alertEmail || '',
            subject: `Digniin kayd hoose: ${medicineName}`,
            text: message,
          });
          await StockAlert.updateOne(
            { _id: created._id, pharmacyId: pharmacy._id },
            { $set: {
              emailStatus: emailRes.status,
              emailError: emailRes.error || '',
              emailSentAt: emailRes.status === 'sent' ? new Date() : undefined,
            } }
          );
          if (emailRes.status === 'sent') emailsSent += 1;
          if (emailRes.status === 'failed') emailsFailed += 1;
        }
      }
    }

    if (job) {
      await JobRun.updateOne(
        { _id: job._id },
        {
          $set: {
            status: 'success',
            finishedAt: new Date(),
            alertsCreated,
            lowStockAlertsCreated,
            emailsSent,
            emailsFailed,
          },
        }
      );
    }

    return { ok: true, runDate, alertsCreated, lowStockAlertsCreated, emailsSent, emailsFailed };
  } catch (err) {
    if (job) {
      await JobRun.updateOne(
        { _id: job._id },
        {
          $set: {
            status: 'failed',
            finishedAt: new Date(),
            error: err?.message || String(err),
            alertsCreated,
            lowStockAlertsCreated,
            emailsSent,
            emailsFailed,
          },
        }
      );
    }
    await logError('daily_expiry_job', err, { pharmacyId: pharmacyId || undefined });
    return { ok: false, runDate, alertsCreated, lowStockAlertsCreated, emailsSent, emailsFailed, error: err?.message || String(err) };
  }
}

// M2: Warn if today's daily job has not succeeded after the scheduled hour in Africa/Mogadishu.
async function checkJobWarning(now = new Date()) {
  const { dailyJobHour } = getConfig();
  const todayKey = mogadishuDateKey(now);
  const hour = mogadishuHour(now);

  const lastSuccess = await JobRun.findOne({ jobName: 'daily_expiry', status: 'success' })
    .sort({ finishedAt: -1 })
    .lean();

  if (!lastSuccess) {
    return {
      warning: true,
      reason: 'never_ran',
      lastSuccessDate: null,
      expectedDate: todayKey,
    };
  }

  if (hour >= dailyJobHour && lastSuccess.runDate < todayKey) {
    return {
      warning: true,
      reason: 'missed_today',
      lastSuccessDate: lastSuccess.runDate,
      expectedDate: todayKey,
    };
  }

  return {
    warning: false,
    reason: null,
    lastSuccessDate: lastSuccess.runDate,
    expectedDate: todayKey,
  };
}

let schedulerTimer = null;

function startScheduler() {
  if (schedulerTimer) return schedulerTimer;
  const { dailyJobHour } = getConfig();

  // Check every minute if it's >= 07:00 Africa/Mogadishu and today's job hasn't run yet.
  schedulerTimer = setInterval(async () => {
    try {
      const now = new Date();
      if (mogadishuHour(now) < dailyJobHour) return;
      const runDate = mogadishuDateKey(now);
      const already = await JobRun.findOne({
        jobName: 'daily_expiry',
        runDate,
        status: { $in: ['running', 'success'] },
      }).lean();
      if (!already) {
        await runExpiryJob({ now, recordJobRun: true, sendEmails: true });
      }
    } catch (err) {
      await logError('scheduler_tick', err);
    }
  }, 60 * 1000);

  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
  return schedulerTimer;
}

function stopScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

module.exports = {
  buildAlertMessage,
  buildLowStockAlertMessage,
  runExpiryJob,
  checkJobWarning,
  startScheduler,
  stopScheduler,
};
