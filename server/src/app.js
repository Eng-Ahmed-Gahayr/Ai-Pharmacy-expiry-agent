const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const mongoose = require('mongoose');

const {
  Pharmacy,
  User,
  Medicine,
  Batch,
  Alert,
  StockAlert,
  RestockRequest,
  ActionLog,
  JobRun,
  BackupRun,
  ErrorLog,
  DailySummary,
  AgentProposal,
  ImportJob,
  BarcodeCatalogue,
} = require('../models');
const { parseExpiry, mogadishuDateKey, formatUtcDate, rankDailyPriorities } = require('../expiry');
const { getConfig, isEmailConfigured, isLlmConfigured } = require('./config');
const {
  hashPassword,
  verifyPassword,
  signToken,
  requireAuth,
  requireRole,
  requireWritableSubscription,
} = require('./auth');
const { errorHandler } = require('./errors');
const { runExpiryJob, checkJobWarning } = require('./jobs');
const { checkBackupWarning } = require('./backupUtils');
const {
  generateSomaliSummary,
  scanMedicineImage,
  scanInvoiceImage,
  extractMedicineText,
  normalizeIntakeBatch,
  normalizePharmacyIntakeFields,
  converseMedicineIntake,
  conversePharmacyIntake,
  explainDailyPriorities,
  runAgentChatTurn,
  sanitizeDataText,
} = require('./gemini');
const { buildTemplateWorkbook, parseExcelForPreview, batchKey } = require('./excel');
const { parseBarcodeScan } = require('./barcode');
const {
  enrichBatch,
  getEnrichedBatches,
  computeExpiryTotals,
  summarizeBatches,
  detectStrengthConflict,
  getLiveAlerts,
  syncStockAlertsForPharmacy,
  refreshDailySummary,
  onStockChanged,
  validateRegisterInput,
  createBatchRecord,
  applyStockAction,
  escapeRegex,
  isValidEmail,
  parseThresholds,
  filterReportItems,
  buildSupplierReturnDraft,
  buildPriorityTemplateExplanation,
  getMedicineStock,
} = require('./helpers');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    return cb(new Error('INVALID_FILE_TYPE'));
  },
});

const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const name = String(file.originalname || '').toLowerCase();
    const allowedMime = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream',
    ];
    if (name.endsWith('.xlsx') || allowedMime.includes(file.mimetype)) return cb(null, true);
    return cb(new Error('INVALID_EXCEL_TYPE'));
  },
});

function barcodeCatalogueItem(entry) {
  return {
    barcode: String(entry.barcode),
    name: entry.name,
    strength: entry.strength || '',
    form: entry.form,
  };
}

async function addBarcodeCatalogueEntryIfMissing({ barcode, name, strength, form }) {
  const item = {
    barcode: String(barcode || '').trim(),
    name: String(name || '').trim(),
    strength: String(strength || '').trim(),
    form: String(form || '').trim(),
  };
  if (!item.barcode || !item.name || !item.form) return;
  if (item.barcode.length > 128 || item.name.length > 200 || item.strength.length > 80 || item.form.length > 80) return;

  try {
    await BarcodeCatalogue.updateOne(
      { barcode: item.barcode },
      { $setOnInsert: item },
      { upsert: true, runValidators: true }
    );
  } catch (err) {
    // Concurrent confirmations can race on the unique barcode index; the winner stays authoritative.
    if (err?.code !== 11000) throw err;
  }
}

const MEDICINE_INTAKE_LABELS = {
  medicineName: 'medicine name',
  strength: 'strength',
  category: 'medicine form',
  batchNo: 'batch number',
  quantity: 'quantity',
  expiryDate: 'expiry date',
};

const PHARMACY_INTAKE_LABELS = {
  name: 'pharmacy name',
  city: 'city',
  alertEmail: 'alert email',
  ownerName: 'owner name',
  ownerEmail: 'owner email',
};

function isSchemaRequest(message) {
  const text = String(message || '').toLowerCase();
  return /\bschema\b/.test(text)
    || /\b(what(?:'s| is) (?:left|missing|still missing)|what do (?:you|i) (?:still )?need|what (?:fields?|details?) (?:are |is )?(?:still )?(?:missing|left|needed)|which (?:fields?|details?) (?:are |is )?(?:still )?(?:missing|left|needed)|remaining fields?|show (?:me )?(?:the )?(?:draft|missing|schema)|missing fields?|list (?:the )?fields)\b/.test(text)
    || /maxaa (?:ii|ka) hadhay|waxa iiga hadhay|maxaan u baahanahay/.test(text);
}

function buildMedicineIntakeState(rawDraft) {
  const checked = validateRegisterInput(normalizeIntakeBatch(rawDraft || {}));
  const strengthConflict = checked.strengthConflict?.conflict ? checked.strengthConflict : null;
  const draft = {
    medicineName: checked.draft.medicineName,
    strength: strengthConflict ? '' : checked.draft.strength,
    category: checked.draft.category,
    batchNo: checked.draft.batchNo,
    quantity: checked.draft.quantity === null ? '' : String(checked.draft.quantity),
    expiryDate: checked.draft.expiryDate,
    resolvedExpiryDate: checked.draft.resolvedExpiryDate,
    supplier: checked.draft.supplier,
    purchasePrice: checked.draft.purchasePrice === null ? '' : String(checked.draft.purchasePrice),
  };
  const missingFields = checked.missingFields.filter(f => f !== 'strength');
  return {
    draft,
    missingFields,
    strengthConflict,
    readyToConfirm: missingFields.length === 0 && !strengthConflict,
  };
}

function mergeMedicineIntakeDraft(current, extracted) {
  const base = normalizeIntakeBatch(current || {});
  const fresh = normalizeIntakeBatch(extracted || {});
  const merged = { ...base };
  for (const key of ['medicineName', 'strength', 'category', 'batchNo', 'quantity', 'expiryDate', 'supplier', 'purchasePrice']) {
    if (fresh[key]) merged[key] = fresh[key];
  }
  return merged;
}

function buildMedicineIntakeSchemaReply(state) {
  const schema = {
    medicineName: state.draft.medicineName || '',
    strength: state.draft.strength || '',
    category: state.draft.category || '',
    batchNo: state.draft.batchNo || '',
    quantity: state.draft.quantity || '',
    expiryDate: state.draft.expiryDate || '',
    resolvedExpiryDate: state.draft.resolvedExpiryDate || '',
    supplier: state.draft.supplier || '',
    purchasePrice: state.draft.purchasePrice || '',
  };
  const lines = [`Draft schema:\n${JSON.stringify(schema, null, 2)}`];
  if (state.strengthConflict) lines.push(`Strength conflict: ${state.strengthConflict.message}`);
  if (state.missingFields.length) {
    lines.push(`Still needed: ${state.missingFields.map(f => MEDICINE_INTAKE_LABELS[f] || f).join(', ')}.`);
  } else if (!state.strengthConflict) {
    lines.push('All required fields are complete. Review the draft and select Confirm and save.');
  }
  return lines.join('\n');
}

function buildPharmacyIntakeState(rawDraft) {
  const draft = normalizePharmacyIntakeFields(rawDraft || {});
  const missingFields = [];
  const invalidFields = [];
  if (!draft.name) missingFields.push('name');
  if (!draft.city) missingFields.push('city');
  if (!draft.ownerName) missingFields.push('ownerName');
  if (!draft.ownerEmail) missingFields.push('ownerEmail');
  if (draft.ownerEmail && !isValidEmail(draft.ownerEmail)) invalidFields.push('ownerEmail');
  if (draft.alertEmail && !isValidEmail(draft.alertEmail)) invalidFields.push('alertEmail');
  return {
    draft,
    missingFields,
    invalidFields,
    readyToConfirm: missingFields.length === 0 && invalidFields.length === 0,
  };
}

function mergePharmacyIntakeDraft(current, extracted) {
  const base = normalizePharmacyIntakeFields(current || {});
  const fresh = normalizePharmacyIntakeFields(extracted || {});
  const merged = { ...base };
  for (const key of ['name', 'city', 'alertEmail', 'ownerName', 'ownerEmail']) {
    if (fresh[key]) merged[key] = fresh[key];
  }
  return merged;
}

function buildPharmacyIntakeSchemaReply(state) {
  const schema = {
    name: state.draft.name || '',
    city: state.draft.city || '',
    alertEmail: state.draft.alertEmail || '',
    ownerName: state.draft.ownerName || '',
    ownerEmail: state.draft.ownerEmail || '',
    ownerPassword: '(entered separately in the confirmation card; never sent to AI)',
  };
  const lines = [`Pharmacy draft schema:\n${JSON.stringify(schema, null, 2)}`];
  if (state.missingFields.length) {
    lines.push(`Still needed: ${state.missingFields.map(f => PHARMACY_INTAKE_LABELS[f] || f).join(', ')}.`);
  }
  if (state.invalidFields.length) {
    lines.push(`Check invalid: ${state.invalidFields.map(f => PHARMACY_INTAKE_LABELS[f] || f).join(', ')}.`);
  }
  if (state.readyToConfirm) {
    lines.push('All required fields are complete. Enter the owner password in the confirmation card, then select Create pharmacy.');
  }
  return lines.join('\n');
}

// Deterministic status appended to conversational intake replies.
// Missing fields stay in the structured response, the draft card, and the explicit schema reply,
// so the normal chat reply remains natural instead of repeating a full checklist every turn.
function intakeStatusLine(state, labels, readyText) {
  const parts = [];
  if (state.invalidFields?.length) {
    parts.push(`Check invalid: ${state.invalidFields.map(f => labels[f] || f).join(', ')}.`);
  }
  if (state.strengthConflict) {
    parts.push(`Strength conflict: ${state.strengthConflict.message}`);
  }
  if (state.readyToConfirm && readyText) parts.push(readyText);
  return parts.join(' ');
}

function respondIntakeLlmError(res, result) {
  if (result.reason === 'not_configured') {
    return res.status(503).json({ error: 'NOT_CONFIGURED', message: result.error });
  }
  if (result.reason === 'rate_limited') {
    return res.status(429).json({ error: 'RATE_LIMITED', message: result.error });
  }
  if (result.reason === 'overloaded') {
    return res.status(503).json({ error: 'OVERLOADED', message: result.error });
  }
  if (result.reason === 'timeout') {
    return res.status(504).json({ error: 'TIMEOUT', message: result.error });
  }
  return res.status(502).json({ error: 'SCAN_FAILED', message: result.error || 'Could not read the description' });
}

function createApp() {
  const cfg = getConfig();
  const app = express();

  app.disable('x-powered-by');
  if (process.env.VERCEL) {
    app.set('trust proxy', 1);
  }
  app.use(helmet());
  app.use(cors({
    origin(origin, cb) {
      // Allow same-origin / curl / mobile proxy requests without Origin header.
      if (!origin) return cb(null, true);
      if (cfg.clientOrigins.includes(origin)) return cb(null, true);
      return cb(null, false);
    },
    credentials: false,
  }));
  app.use(express.json({ limit: '1mb' }));

  const loginLimiter = rateLimit({
    windowMs: cfg.loginRateLimitWindowMs,
    max: cfg.loginRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'RATE_LIMITED', message: 'Too many login attempts. Please try again later.' },
  });

  // Public health endpoint (never exposes secrets).
  app.get('/api/health', async (_req, res, next) => {
    try {
      const dbOk = mongoose.connection.readyState === 1;
      const jobWarning = dbOk ? await checkJobWarning() : { warning: true, reason: 'db_disconnected' };
      const backupWarning = dbOk ? await checkBackupWarning() : { warning: true, reason: 'db_disconnected' };
      return res.json({
        ok: dbOk,
        db: dbOk ? 'connected' : 'disconnected',
        jwtConfigured: Boolean(cfg.jwtSecret && cfg.jwtSecret.length >= 16),
        cronConfigured: Boolean(process.env.CRON_SECRET),
        emailConfigured: isEmailConfigured(cfg),
        geminiConfigured: isLlmConfigured(cfg),
        llmConfigured: isLlmConfigured(cfg),
        llmProvider: cfg.llmProvider,
        jobWarning,
        backupWarning: {
          warning: backupWarning.warning,
          reason: backupWarning.reason,
          lastSuccessAt: backupWarning.lastSuccessAt,
          warnDays: backupWarning.warnDays,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  // Vercel Cron endpoint (04:00 UTC daily = 07:00 Africa/Mogadishu), strictly protected by CRON_SECRET.
  app.get('/api/cron/daily', async (req, res, next) => {
    try {
      const cronSecret = process.env.CRON_SECRET || '';
      if (!cronSecret) {
        return res.status(503).json({
          error: 'NOT_CONFIGURED',
          message: 'CRON_SECRET is not configured',
        });
      }
      const authHeader = String(req.headers.authorization || '');
      const expected = `Bearer ${cronSecret}`;
      const providedBuf = Buffer.from(authHeader);
      const expectedBuf = Buffer.from(expected);
      if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
        return res.status(401).json({
          error: 'UNAUTHORIZED',
          message: 'Invalid cron authorization',
        });
      }
      const result = await runExpiryJob({ recordJobRun: true, sendEmails: true });
      return res.status(result.ok ? 200 : 500).json(result);
    } catch (err) {
      return next(err);
    }
  });

  // Auth routes (B2, X2)
  app.post('/api/auth/login', loginLimiter, async (req, res, next) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!email || !password) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Email and password are required' });
      }

      let user = await User.findOne({ email }).select('+passwordHash').lean();
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
      }
      if (user.active === false) {
        return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account is disabled' });
      }

      if (user.role === 'owner' && (!Array.isArray(user.pharmacyIds) || !user.pharmacyIds.length)) {
        await User.updateOne({ _id: user._id }, { $set: { pharmacyIds: [user.pharmacyId], accountPharmacyId: user.pharmacyId } });
        user = { ...user, pharmacyIds: [user.pharmacyId], accountPharmacyId: user.pharmacyId };
      }

      let pharmacy = null;
      if (user.role !== 'admin') {
        pharmacy = await Pharmacy.findById(user.pharmacyId).lean();
        if (!pharmacy || pharmacy.active === false) {
          return res.status(403).json({ error: 'PHARMACY_DISABLED', message: 'Pharmacy is inactive' });
        }
      }

      const allowedPharmacyIds = user.role === 'owner' && Array.isArray(user.pharmacyIds) && user.pharmacyIds.length
        ? user.pharmacyIds.map(String)
        : (user.pharmacyId ? [String(user.pharmacyId)] : []);
      const loginBranchIds = user.role === 'owner' && pharmacy?.subscriptionPlan !== 'pro'
        ? [String(user.pharmacyId)]
        : allowedPharmacyIds;
      const branches = user.role === 'owner' && pharmacy
        ? await Pharmacy.find({ _id: { $in: loginBranchIds } }).select('_id name city subscriptionStatus').sort({ name: 1 }).lean()
        : [];

      const token = signToken(user);
      return res.json({
        token,
        user: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          role: user.role,
          pharmacyId: user.pharmacyId ? String(user.pharmacyId) : null,
        },
        pharmacy: pharmacy ? {
          id: String(pharmacy._id),
          name: pharmacy.name,
          city: pharmacy.city,
          subscriptionStatus: pharmacy.subscriptionStatus,
          subscriptionPlan: pharmacy.subscriptionPlan || 'basic',
          branchLimit: pharmacy.branchLimit || 1,
          monthlyPriceUsd: pharmacy.monthlyPriceUsd || 0,
          thresholds: pharmacy.thresholds,
          alertEmail: pharmacy.alertEmail || '',
        } : null,
        branches: branches.map(branch => ({
          id: String(branch._id),
          name: branch.name,
          city: branch.city,
          subscriptionStatus: branch.subscriptionStatus || 'active',
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/auth/me', requireAuth, async (req, res) => {
    return res.json({
      user: req.user,
      pharmacy: req.pharmacy ? {
        id: String(req.pharmacy._id),
        name: req.pharmacy.name,
        city: req.pharmacy.city,
        subscriptionStatus: req.pharmacy.subscriptionStatus,
        accountSubscriptionStatus: req.accountPharmacy?.subscriptionStatus || req.pharmacy.subscriptionStatus,
        subscriptionPlan: req.accountPharmacy?.subscriptionPlan || 'basic',
        branchLimit: req.accountPharmacy?.branchLimit || 1,
        monthlyPriceUsd: req.accountPharmacy?.monthlyPriceUsd || 0,
        thresholds: req.pharmacy.thresholds,
        alertEmail: req.pharmacy.alertEmail || '',
      } : null,
      branches: req.user.role === 'owner'
        ? await Pharmacy.find({ _id: { $in: req.accountPharmacy?.subscriptionPlan === 'pro' ? req.user.pharmacyIds : [req.accountPharmacy?._id] } }).select('_id name city subscriptionStatus').sort({ name: 1 }).lean().then(items => items.map(branch => ({
          id: String(branch._id), name: branch.name, city: branch.city, subscriptionStatus: branch.subscriptionStatus || 'active',
        })))
        : [],
      integrations: {
        emailConfigured: isEmailConfigured(getConfig()),
        geminiConfigured: isLlmConfigured(getConfig()),
        llmConfigured: isLlmConfigured(getConfig()),
        llmProvider: getConfig().llmProvider,
      },
    });
  });

  // S6: Pro multi-branch workspace. Branch membership is carried by the signed owner token.
  app.get('/api/branches', requireAuth, requireRole('owner'), async (req, res, next) => {
    try {
      const account = req.accountPharmacy;
      const branchScope = account.subscriptionPlan === 'pro' ? req.user.pharmacyIds : [account._id];
      const branches = await Pharmacy.find({ _id: { $in: branchScope } })
        .select('_id name city subscriptionStatus')
        .sort({ name: 1 })
        .lean();
      const items = await Promise.all(branches.map(async branch => {
        const batches = await getEnrichedBatches(branch._id, branch);
        const active = batches.filter(item => item.status === 'active' && item.quantity > 0);
        const atRisk = active.filter(item => item.bucket !== 'normal');
        return {
          id: String(branch._id),
          name: branch.name,
          city: branch.city,
          activeBatchCount: active.length,
          availableQuantity: active.filter(item => item.days >= 0).reduce((sum, item) => sum + item.quantity, 0),
          expiredQuantity: active.filter(item => item.days < 0).reduce((sum, item) => sum + item.quantity, 0),
          valueAtRisk: Number(atRisk.reduce((sum, item) => sum + item.quantity * (item.purchasePrice || 0), 0).toFixed(2)),
          expiringBatchCount: active.filter(item => item.days >= 0 && item.days <= 90).length,
        };
      }));
      return res.json({
        plan: account.subscriptionPlan || 'basic',
        branchLimit: account.branchLimit || 1,
        monthlyPriceUsd: account.monthlyPriceUsd || 0,
        canAddBranch: account.subscriptionPlan === 'pro' && branches.length < (account.branchLimit || 1),
        items,
        totals: items.reduce((totals, item) => ({
          branches: totals.branches + 1,
          activeBatchCount: totals.activeBatchCount + item.activeBatchCount,
          availableQuantity: totals.availableQuantity + item.availableQuantity,
          expiredQuantity: totals.expiredQuantity + item.expiredQuantity,
          valueAtRisk: Number((totals.valueAtRisk + item.valueAtRisk).toFixed(2)),
          expiringBatchCount: totals.expiringBatchCount + item.expiringBatchCount,
        }), { branches: 0, activeBatchCount: 0, availableQuantity: 0, expiredQuantity: 0, valueAtRisk: 0, expiringBatchCount: 0 }),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/branches', requireAuth, requireRole('owner'), requireWritableSubscription, async (req, res, next) => {
    let createdBranch = null;
    try {
      const account = req.accountPharmacy;
      const name = String(req.body?.name || '').trim();
      const city = String(req.body?.city || '').trim();
      const alertEmail = String(req.body?.alertEmail || '').trim().toLowerCase();
      if (!name || name.length > 120 || !city || city.length > 120 || (alertEmail && !isValidEmail(alertEmail))) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'A valid branch name, city, and optional alert email are required' });
      }
      if (account.subscriptionPlan !== 'pro') {
        return res.status(403).json({ error: 'PRO_REQUIRED', message: 'The Pro plan is required to add branches' });
      }
      if (req.user.pharmacyIds.length >= (account.branchLimit || 1)) {
        return res.status(409).json({
          error: 'BRANCH_LIMIT_REACHED',
          message: `You have reached your plan’s branch limit (${req.user.pharmacyIds.length}/${account.branchLimit || 1}).`,
        });
      }
      createdBranch = await Pharmacy.create({
        name,
        city,
        alertEmail,
        thresholds: account.thresholds,
        active: true,
        subscriptionStatus: 'active',
        accountPharmacyId: account._id,
      });
      const ownerBeforeUpdate = await User.findById(req.user.id);
      if (ownerBeforeUpdate && (!Array.isArray(ownerBeforeUpdate.pharmacyIds) || ownerBeforeUpdate.pharmacyIds.length === 0)) {
        ownerBeforeUpdate.pharmacyIds = [account._id];
        ownerBeforeUpdate.accountPharmacyId = account._id;
        await ownerBeforeUpdate.save();
      }
      const updateResult = await User.updateOne(
        {
          _id: req.user.id,
          role: 'owner',
          pharmacyId: account._id,
          $expr: { $lt: [{ $size: { $ifNull: ['$pharmacyIds', []] } }, account.branchLimit || 1] },
        },
        { $addToSet: { pharmacyIds: createdBranch._id } }
      );
      if (updateResult.modifiedCount !== 1) {
        await Pharmacy.deleteOne({ _id: createdBranch._id, accountPharmacyId: account._id });
        return res.status(409).json({
          error: 'BRANCH_LIMIT_REACHED',
          message: `You have reached your plan’s branch limit (${account.branchLimit || 1}/${account.branchLimit || 1}).`,
        });
      }
      const owner = await User.findById(req.user.id).lean();
      return res.status(201).json({
        token: signToken(owner),
        item: { id: String(createdBranch._id), name: createdBranch.name, city: createdBranch.city, subscriptionStatus: createdBranch.subscriptionStatus },
      });
    } catch (err) {
      if (createdBranch) await Pharmacy.deleteOne({ _id: createdBranch._id, accountPharmacyId: req.accountPharmacy?._id });
      return next(err);
    }
  });

  app.post('/api/auth/change-password', requireAuth, async (req, res, next) => {
    try {
      const currentPassword = String(req.body?.currentPassword || '');
      const newPassword = String(req.body?.newPassword || '');
      if (newPassword.length < 8) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'New password must be at least 8 characters' });
      }
      const user = await User.findById(req.user.id).select('+passwordHash');
      if (!user || !verifyPassword(currentPassword, user.passwordHash)) {
        return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Current password is incorrect' });
      }
      user.passwordHash = hashPassword(newPassword);
      await user.save();
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  // Owner staff management (B2)
  app.get('/api/staff', requireAuth, requireRole('owner'), async (req, res, next) => {
    try {
      const users = await User.find({ pharmacyId: req.user.pharmacyId, role: 'employee' })
        .sort({ createdAt: -1 })
        .lean();
      return res.json({
        items: users.map(u => ({
          id: String(u._id),
          name: u.name,
          email: u.email,
          role: u.role,
          active: u.active !== false,
          createdAt: u.createdAt,
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/staff', requireAuth, requireRole('owner'), requireWritableSubscription, async (req, res, next) => {
    try {
      const name = String(req.body?.name || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!name || !isValidEmail(email) || password.length < 8) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Name, valid email, and password (min 8 chars) are required',
        });
      }
      const user = await User.create({
        pharmacyId: req.user.pharmacyId,
        accountPharmacyId: req.user.accountPharmacyId,
        name,
        email,
        passwordHash: hashPassword(password),
        role: 'employee',
        active: true,
      });
      return res.status(201).json({
        item: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          role: user.role,
          active: user.active,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  app.patch('/api/staff/:id', requireAuth, requireRole('owner'), requireWritableSubscription, async (req, res, next) => {
    try {
      const update = {};
      if (typeof req.body?.active === 'boolean') update.active = req.body.active;
      if (typeof req.body?.name === 'string' && req.body.name.trim()) update.name = req.body.name.trim();
      if (Object.keys(update).length === 0) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'No valid fields to update' });
      }
      const user = await User.findOneAndUpdate(
        { _id: req.params.id, pharmacyId: req.user.pharmacyId, role: 'employee' },
        { $set: update },
        { returnDocument: 'after' }
      ).lean();
      if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'Employee not found' });
      return res.json({
        item: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          role: user.role,
          active: user.active !== false,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/staff/:id/reset-password', requireAuth, requireRole('owner'), requireWritableSubscription, async (req, res, next) => {
    try {
      const newPassword = String(req.body?.newPassword || '');
      if (newPassword.length < 8) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Password must be at least 8 characters' });
      }
      const user = await User.findOne({
        _id: req.params.id,
        pharmacyId: req.user.pharmacyId,
        role: 'employee',
      });
      if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'Employee not found' });
      user.passwordHash = hashPassword(newPassword);
      await user.save();
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  // Admin SaaS management (B2, M2, M4)
  app.get('/api/admin/barcode-catalogue', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const filter = {};
      if (req.query.q) {
        const q = String(req.query.q).trim().slice(0, 120);
        if (q) filter.$or = [
          { barcode: new RegExp(escapeRegex(q), 'i') },
          { name: new RegExp(escapeRegex(q), 'i') },
          { strength: new RegExp(escapeRegex(q), 'i') },
          { form: new RegExp(escapeRegex(q), 'i') },
        ];
      }
      const entries = await BarcodeCatalogue.find(filter)
        .select('barcode name strength form -_id')
        .sort({ name: 1, barcode: 1 })
        .limit(1000)
        .lean();
      return res.json({ items: entries.map(barcodeCatalogueItem) });
    } catch (err) {
      return next(err);
    }
  });

  app.patch('/api/admin/barcode-catalogue/:barcode', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const barcode = String(req.params.barcode || '').trim();
      if (!barcode || barcode.length > 128) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'A valid barcode is required' });
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const allowedFields = new Set(['name', 'strength', 'form']);
      if (Object.keys(body).some(field => !allowedFields.has(field))) {
        return res.status(400).json({ error: 'INVALID_FIELDS', message: 'Only name, strength, and form can be corrected' });
      }
      const update = {};
      for (const field of allowedFields) {
        if (body[field] === undefined) continue;
        if (typeof body[field] !== 'string') {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: `${field} must be text` });
        }
        update[field] = body[field].trim();
      }
      if (Object.keys(update).length === 0 || ('name' in update && !update.name) || ('form' in update && !update.form)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'A non-empty name or form correction is required' });
      }
      if (update.name?.length > 200 || update.strength?.length > 80 || update.form?.length > 80) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'A catalogue field is too long' });
      }

      const entry = await BarcodeCatalogue.findOneAndUpdate(
        { barcode },
        { $set: update },
        { returnDocument: 'after', runValidators: true }
      ).select('barcode name strength form -_id').lean();
      if (!entry) return res.status(404).json({ error: 'NOT_FOUND', message: 'Barcode catalogue entry not found' });
      return res.json({ item: barcodeCatalogueItem(entry) });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/admin/pharmacies', requireAuth, requireRole('admin'), async (_req, res, next) => {
    try {
      const pharmacies = await Pharmacy.find().sort({ createdAt: -1 }).lean();
      const countByAccount = new Map();
      for (const p of pharmacies) {
        const acctId = p.accountPharmacyId ? String(p.accountPharmacyId) : String(p._id);
        countByAccount.set(acctId, (countByAccount.get(acctId) || 0) + 1);
      }
      return res.json({
        items: pharmacies.map(p => {
          const acctId = p.accountPharmacyId ? String(p.accountPharmacyId) : String(p._id);
          const isRoot = acctId === String(p._id);
          return {
            id: String(p._id),
            name: p.name,
            city: p.city,
            alertEmail: p.alertEmail || '',
            thresholds: p.thresholds,
            active: p.active !== false,
            subscriptionStatus: p.subscriptionStatus || 'active',
            subscriptionPlan: p.subscriptionPlan || 'basic',
            branchLimit: p.branchLimit || 1,
            branchCount: isRoot ? (countByAccount.get(acctId) || 1) : undefined,
            monthlyPriceUsd: p.monthlyPriceUsd || 0,
            accountPharmacyId: acctId,
            createdAt: p.createdAt,
          };
        }),
      });
    } catch (err) {
      return next(err);
    }
  });

  // Admin can add a branch under an existing Pro pharmacy without creating a new owner email.
  app.post('/api/admin/pharmacies/:id/branches', requireAuth, requireRole('admin'), async (req, res, next) => {
    let createdBranch = null;
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Pharmacy not found' });
      }
      const target = await Pharmacy.findById(req.params.id).lean();
      if (!target) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Pharmacy not found' });
      }
      const rootId = target.accountPharmacyId || target._id;
      const account = await Pharmacy.findById(rootId).lean();
      if (!account || account.active === false) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Root pharmacy account not found' });
      }

      const name = String(req.body?.name || '').trim();
      const city = String(req.body?.city || '').trim();
      const alertEmail = String(req.body?.alertEmail || '').trim().toLowerCase();
      if (!name || name.length > 120 || !city || city.length > 120 || (alertEmail && !isValidEmail(alertEmail))) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'A valid branch name, city, and optional alert email are required' });
      }

      if (account.subscriptionPlan !== 'pro') {
        return res.status(403).json({
          error: 'PRO_REQUIRED',
          message: 'The Pro plan is required to add a branch to this pharmacy.',
        });
      }

      const limit = account.branchLimit || 1;
      const currentCount = await Pharmacy.countDocuments({
        $or: [{ _id: account._id }, { accountPharmacyId: account._id }],
      });
      if (currentCount >= limit) {
        return res.status(409).json({
          error: 'BRANCH_LIMIT_REACHED',
          message: `You have reached your plan’s branch limit (${currentCount}/${limit}).`,
        });
      }

      createdBranch = await Pharmacy.create({
        name,
        city,
        alertEmail,
        thresholds: account.thresholds,
        active: true,
        subscriptionStatus: 'active',
        accountPharmacyId: account._id,
      });

      const owner = await User.findOne({ role: 'owner', pharmacyId: account._id });
      if (owner) {
        if (!Array.isArray(owner.pharmacyIds) || owner.pharmacyIds.length === 0) {
          owner.pharmacyIds = [account._id];
          owner.accountPharmacyId = account._id;
          await owner.save();
        }
        const updateResult = await User.updateOne(
          {
            _id: owner._id,
            $expr: { $lt: [{ $size: { $ifNull: ['$pharmacyIds', []] } }, limit] },
          },
          { $addToSet: { pharmacyIds: createdBranch._id } }
        );
        if (updateResult.modifiedCount !== 1) {
          await Pharmacy.deleteOne({ _id: createdBranch._id, accountPharmacyId: account._id });
          createdBranch = null;
          return res.status(409).json({
            error: 'BRANCH_LIMIT_REACHED',
            message: `You have reached your plan’s branch limit (${limit}/${limit}).`,
          });
        }
      }

      return res.status(201).json({
        item: {
          id: String(createdBranch._id),
          name: createdBranch.name,
          city: createdBranch.city,
          alertEmail: createdBranch.alertEmail || '',
          subscriptionStatus: createdBranch.subscriptionStatus,
          accountPharmacyId: String(account._id),
        },
        branchCount: currentCount + 1,
        branchLimit: limit,
      });
    } catch (err) {
      if (createdBranch) {
        await Pharmacy.deleteOne({ _id: createdBranch._id });
      }
      return next(err);
    }
  });

  // Admin AI registration intake — returns an editable draft only; NEVER creates a pharmacy and NEVER handles passwords.
  app.post('/api/admin/pharmacy-intake', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const message = String(req.body?.message || '').trim();
      if (!message) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Describe the pharmacy to register' });
      }
      if (message.length > 1000) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Message is too long (max 1000 characters)' });
      }
      const history = Array.isArray(req.body?.history) ? req.body.history : [];
      const beforeState = buildPharmacyIntakeState(req.body?.draft || {});

      if (/\b(password|passcode|secret)\b/i.test(message) || /\b(furaha|sirta)\b/i.test(message)) {
        return res.json({
          ok: true,
          reply: 'Do not send passwords in chat. AI never receives or stores passwords. Enter the owner password in the confirmation card after the draft is ready.',
          draft: beforeState.draft,
          missingFields: beforeState.missingFields,
          invalidFields: beforeState.invalidFields,
          requiresConfirmation: true,
          readyToConfirm: beforeState.readyToConfirm,
          saved: false,
        });
      }

      if (isSchemaRequest(message)) {
        return res.json({
          ok: true,
          reply: buildPharmacyIntakeSchemaReply(beforeState),
          draft: beforeState.draft,
          missingFields: beforeState.missingFields,
          invalidFields: beforeState.invalidFields,
          requiresConfirmation: true,
          readyToConfirm: beforeState.readyToConfirm,
          saved: false,
        });
      }

      const turn = await conversePharmacyIntake({
        messages: history,
        message,
        draft: beforeState.draft,
        missingFields: beforeState.missingFields,
      });
      if (!turn.ok) return respondIntakeLlmError(res, turn);

      const merged = mergePharmacyIntakeDraft(beforeState.draft, turn.fields);
      const state = buildPharmacyIntakeState(merged);
      const status = intakeStatusLine(
        state,
        PHARMACY_INTAKE_LABELS,
        'The pharmacy draft is complete. Enter the owner password in the confirmation card, then select Create pharmacy.'
      );
      const reply = [String(turn.reply || '').trim(), status].filter(Boolean).join(' ');
      return res.json({
        ok: true,
        reply,
        draft: state.draft,
        missingFields: state.missingFields,
        invalidFields: state.invalidFields,
        requiresConfirmation: true,
        readyToConfirm: state.readyToConfirm,
        saved: false,
        provider: turn.provider,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/admin/pharmacies', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const name = String(req.body?.name || '').trim();
      const city = String(req.body?.city || 'Hargeysa').trim();
      const alertEmail = String(req.body?.alertEmail || '').trim().toLowerCase();
      const subscriptionStatus = req.body?.subscriptionStatus === 'unpaid' ? 'unpaid' : 'active';
      const thresholds = req.body?.thresholds ? parseThresholds(req.body.thresholds) : [7, 30, 60, 90];

      const ownerName = String(req.body?.owner?.name || '').trim();
      const ownerEmail = String(req.body?.owner?.email || '').trim().toLowerCase();
      const ownerPassword = String(req.body?.owner?.password || '');

      if (!name || !ownerName || !isValidEmail(ownerEmail) || ownerPassword.length < 8) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Pharmacy name and valid owner name, email, and password (min 8 chars) are required',
        });
      }
      if (!thresholds) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid thresholds' });
      }
      if (alertEmail && !isValidEmail(alertEmail)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid alertEmail' });
      }

      const existingOwner = await User.findOne({ email: ownerEmail }).lean();
      if (existingOwner) {
        return res.status(409).json({ error: 'DUPLICATE', message: 'Owner email already exists' });
      }

      const pharmacy = await Pharmacy.create({
        name,
        city,
        alertEmail,
        thresholds,
        active: true,
        subscriptionStatus,
      });
      pharmacy.accountPharmacyId = pharmacy._id;
      await pharmacy.save();

      let owner;
      try {
        owner = await User.create({
          pharmacyId: pharmacy._id,
          name: ownerName,
          email: ownerEmail,
          passwordHash: hashPassword(ownerPassword),
          role: 'owner',
          active: true,
          pharmacyIds: [pharmacy._id],
          accountPharmacyId: pharmacy._id,
        });
      } catch (err) {
        await Pharmacy.deleteOne({ _id: pharmacy._id });
        throw err;
      }

      return res.status(201).json({
        pharmacy: {
          id: String(pharmacy._id),
          name: pharmacy.name,
          city: pharmacy.city,
          alertEmail: pharmacy.alertEmail,
          thresholds: pharmacy.thresholds,
          active: pharmacy.active,
          subscriptionStatus: pharmacy.subscriptionStatus,
          subscriptionPlan: pharmacy.subscriptionPlan || 'basic',
          branchLimit: pharmacy.branchLimit || 1,
          monthlyPriceUsd: pharmacy.monthlyPriceUsd || 0,
        },
        owner: {
          id: String(owner._id),
          name: owner.name,
          email: owner.email,
          role: owner.role,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  app.patch('/api/admin/pharmacies/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const update = {};
      if (typeof req.body?.name === 'string' && req.body.name.trim()) update.name = req.body.name.trim();
      if (typeof req.body?.city === 'string' && req.body.city.trim()) update.city = req.body.city.trim();
      if (typeof req.body?.active === 'boolean') update.active = req.body.active;
      if (req.body?.subscriptionStatus === 'active' || req.body?.subscriptionStatus === 'unpaid') {
        update.subscriptionStatus = req.body.subscriptionStatus;
      }
      if (req.body?.subscriptionPlan === 'basic' || req.body?.subscriptionPlan === 'pro') {
        update.subscriptionPlan = req.body.subscriptionPlan;
      }
      if (req.body?.branchLimit !== undefined) {
        const branchLimit = Number(req.body.branchLimit);
        if (!Number.isInteger(branchLimit) || branchLimit < 1 || branchLimit > 50) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Branch limit must be an integer from 1 to 50' });
        }
        update.branchLimit = branchLimit;
      }
      if (req.body?.monthlyPriceUsd !== undefined) {
        const price = Number(req.body.monthlyPriceUsd);
        if (!Number.isFinite(price) || price < 0 || price > 100000) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Monthly price must be from 0 to 100000 USD' });
        }
        update.monthlyPriceUsd = Number(price.toFixed(2));
      }
      if (update.subscriptionPlan === 'basic') update.branchLimit = 1;
      if (update.subscriptionPlan === 'pro' && update.branchLimit === undefined) update.branchLimit = 2;
      if (typeof req.body?.alertEmail === 'string') {
        const em = req.body.alertEmail.trim().toLowerCase();
        if (em && !isValidEmail(em)) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid alertEmail' });
        }
        update.alertEmail = em;
      }
      if (req.body?.thresholds !== undefined) {
        const th = parseThresholds(req.body.thresholds);
        if (!th) return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid thresholds' });
        update.thresholds = th;
      }
      if (Object.keys(update).length === 0) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'No valid fields to update' });
      }
      const pharmacy = await Pharmacy.findByIdAndUpdate(req.params.id, { $set: update }, { returnDocument: 'after' }).lean();
      if (!pharmacy) return res.status(404).json({ error: 'NOT_FOUND', message: 'Pharmacy not found' });
      return res.json({
        item: {
          id: String(pharmacy._id),
          name: pharmacy.name,
          city: pharmacy.city,
          alertEmail: pharmacy.alertEmail || '',
          thresholds: pharmacy.thresholds,
          active: pharmacy.active !== false,
          subscriptionStatus: pharmacy.subscriptionStatus || 'active',
          subscriptionPlan: pharmacy.subscriptionPlan || 'basic',
          branchLimit: pharmacy.branchLimit || 1,
          monthlyPriceUsd: pharmacy.monthlyPriceUsd || 0,
          accountPharmacyId: pharmacy.accountPharmacyId ? String(pharmacy.accountPharmacyId) : String(pharmacy._id),
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/admin/users', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const filter = {};
      if (req.query.pharmacyId) filter.pharmacyId = req.query.pharmacyId;
      const users = await User.find(filter).sort({ createdAt: -1 }).lean();
      return res.json({
        items: users.map(u => ({
          id: String(u._id),
          pharmacyId: u.pharmacyId ? String(u.pharmacyId) : null,
          name: u.name,
          email: u.email,
          role: u.role,
          active: u.active !== false,
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/admin/users/:id/reset-password', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const newPassword = String(req.body?.newPassword || '');
      if (newPassword.length < 8) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Password must be at least 8 characters' });
      }
      const user = await User.findById(req.params.id);
      if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found' });
      user.passwordHash = hashPassword(newPassword);
      await user.save();
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/admin/jobs', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 100);
      const jobs = await JobRun.find().sort({ startedAt: -1 }).limit(limit).lean();
      const warning = await checkJobWarning();
      const backupWarning = await checkBackupWarning();
      return res.json({ items: jobs, warning, backupWarning });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/admin/backups', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 100);
      const [items, warning] = await Promise.all([
        BackupRun.find().sort({ startedAt: -1 }).limit(limit).lean(),
        checkBackupWarning(),
      ]);
      return res.json({
        warning,
        items: items.map(b => ({
          id: String(b._id),
          startedAt: b.startedAt,
          finishedAt: b.finishedAt || null,
          status: b.status,
          fileName: b.fileName || '',
          sizeBytes: b.sizeBytes || 0,
          copyStatus: b.copyStatus || 'not_configured',
          prunedCount: b.prunedCount || 0,
          error: b.error || '',
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/admin/errors', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(Number(req.query.limit || 30), 1), 100);
      const items = await ErrorLog.find().sort({ createdAt: -1 }).limit(limit).lean();
      return res.json({ items });
    } catch (err) {
      return next(err);
    }
  });

  // Medicines & Batches (B3)
  app.get('/api/medicines', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const filter = { pharmacyId: req.user.pharmacyId };
      if (req.query.q) {
        filter.name = new RegExp(escapeRegex(req.query.q), 'i');
      }
      const items = await Medicine.find(filter).sort({ name: 1 }).lean();
      return res.json({
        items: items.map(m => ({
          id: String(m._id),
          name: m.name,
          strength: m.strength || '',
          category: m.category,
          lowStockThreshold: Number.isInteger(m.lowStockThreshold) ? m.lowStockThreshold : 0,
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/medicines', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      const name = String(req.body?.name || '').trim();
      const category = String(req.body?.category || '').trim();
      const strength = String(req.body?.strength || '').trim();
      if (!name || !category) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Medicine name and category are required' });
      }
      const med = await Medicine.create({
        pharmacyId: req.user.pharmacyId,
        name,
        strength,
        category,
      });
      return res.status(201).json({
        item: {
          id: String(med._id),
          name: med.name,
          strength: med.strength,
          category: med.category,
          lowStockThreshold: med.lowStockThreshold || 0,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  app.patch('/api/medicines/:id/low-stock-threshold', requireAuth, requireRole('owner'), requireWritableSubscription, async (req, res, next) => {
    try {
      const raw = req.body?.lowStockThreshold;
      const threshold = Number(raw);
      if (raw === undefined || raw === null || raw === '' || !Number.isInteger(threshold) || threshold < 0 || threshold > 1000000) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Low-stock threshold must be an integer from 0 to 1000000' });
      }
      const medicine = await Medicine.findOneAndUpdate(
        { _id: req.params.id, pharmacyId: req.user.pharmacyId },
        { $set: { lowStockThreshold: threshold } },
        { returnDocument: 'after', runValidators: true }
      ).lean();
      if (!medicine) return res.status(404).json({ error: 'NOT_FOUND', message: 'Medicine not found' });
      await syncStockAlertsForPharmacy(req.user.pharmacyId);
      return res.json({ item: { id: String(medicine._id), lowStockThreshold: medicine.lowStockThreshold } });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/stock', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const items = await getMedicineStock(req.user.pharmacyId);
      const lastCountedAt = items
        .map(i => i.lastCountedAt ? new Date(i.lastCountedAt) : null)
        .filter(Boolean)
        .sort((a, b) => b - a)[0] || null;
      return res.json({
        items,
        lowStockCount: items.filter(i => i.needsRestock).length,
        lastCountedAt,
      });
    } catch (err) {
      return next(err);
    }
  });

  // "Tiri kaydka": confirm physical remaining quantities per batch, log in ActionLog, refresh low-stock alerts & summary.
  app.post('/api/stock/count', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      if (req.body?.confirm !== true) {
        return res.status(400).json({
          error: 'CONFIRMATION_REQUIRED',
          message: 'Explicit human confirmation (confirm: true) is required',
        });
      }
      const rawCounts = Array.isArray(req.body?.counts) ? req.body.counts : [];
      if (rawCounts.length === 0 || rawCounts.length > 200) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'counts must be a non-empty array (max 200 batches)',
        });
      }

      const parsedCounts = [];
      const seen = new Set();
      for (const entry of rawCounts) {
        const batchId = String(entry?.batchId || '').trim();
        const qtyRaw = entry?.remainingQuantity ?? entry?.quantity;
        const qty = Number(qtyRaw);
        if (!batchId || !mongoose.isValidObjectId(batchId)) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid batchId in counts' });
        }
        if (seen.has(batchId)) continue;
        seen.add(batchId);
        if (qtyRaw === '' || qtyRaw === null || qtyRaw === undefined || !Number.isInteger(qty) || qty < 0 || qty > 1000000) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'remainingQuantity must be an integer >= 0' });
        }
        parsedCounts.push({
          batchId,
          remainingQuantity: qty,
          note: typeof entry?.note === 'string' ? entry.note.trim().slice(0, 300) : '',
        });
      }

      const ids = parsedCounts.map(c => c.batchId);
      const batches = await Batch.find({ _id: { $in: ids }, pharmacyId: req.user.pharmacyId });
      const batchById = new Map(batches.map(b => [String(b._id), b]));

      for (const entry of parsedCounts) {
        const b = batchById.get(entry.batchId);
        if (!b) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Batch not found in this pharmacy' });
        }
        if (b.status === 'removed') {
          return res.status(400).json({ error: 'BATCH_REMOVED', message: 'Cannot count a removed batch' });
        }
      }

      const now = new Date();
      const logs = [];
      for (const entry of parsedCounts) {
        const batch = batchById.get(entry.batchId);
        const prevQty = batch.quantity;
        const newQty = entry.remainingQuantity;
        batch.quantity = newQty;
        batch.lastCountedAt = now;
        if (newQty === 0 && batch.status === 'active') {
          batch.status = 'finished';
        } else if (newQty > 0 && batch.status === 'finished') {
          batch.status = 'active';
        }
        await batch.save();

        const log = await ActionLog.create({
          pharmacyId: req.user.pharmacyId,
          userId: req.user.id,
          batchId: batch._id,
          action: `stock_count:${prevQty}->${newQty}`,
          type: 'stock_count',
          previousQuantity: prevQty,
          newQuantity: newQty,
          source: 'user',
          note: entry.note || 'Stock count',
        });
        logs.push({
          id: String(log._id),
          batchId: String(batch._id),
          previousQuantity: prevQty,
          newQuantity: newQty,
          createdAt: log.createdAt,
        });
      }

      await onStockChanged(req.user.pharmacyId, req.pharmacy, { now });
      const items = await getMedicineStock(req.user.pharmacyId, { now });
      return res.json({
        ok: true,
        updatedCount: logs.length,
        lastCountedAt: now,
        lowStockCount: items.filter(i => i.needsRestock).length,
        logs,
        items,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/restock-requests', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const requests = await RestockRequest.find({ pharmacyId: req.user.pharmacyId }).sort({ createdAt: -1 }).limit(100).lean();
      const medicineIds = requests.map(request => request.medicineId);
      const medicines = medicineIds.length
        ? await Medicine.find({ _id: { $in: medicineIds }, pharmacyId: req.user.pharmacyId }).lean()
        : [];
      const medMap = new Map(medicines.map(m => [String(m._id), m]));
      return res.json({
        items: requests.map(request => {
          const medicine = medMap.get(String(request.medicineId));
          return {
            id: String(request._id),
            medicineId: String(request.medicineId),
            medicineName: medicine ? medicine.name : '',
            strength: medicine ? medicine.strength || '' : '',
            requestedQuantity: request.requestedQuantity,
            supplier: request.supplier || '',
            note: request.note || '',
            status: request.status,
            createdAt: request.createdAt,
          };
        }),
      });
    } catch (err) {
      return next(err);
    }
  });

  // Barcode lookup is read-only and searches only medicines owned by the verified pharmacy.
  app.post('/api/medicines/barcode-lookup', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const scan = parseBarcodeScan(req.body?.barcode, req.body?.format);
      if (!scan.ok) {
        return res.status(400).json({ error: scan.error, message: 'A valid barcode is required' });
      }

      const med = await Medicine.findOne({
        pharmacyId: req.user.pharmacyId,
        barcode: scan.barcode,
      }).lean();
      const catalogueEntry = med ? null : await BarcodeCatalogue.findOne({ barcode: scan.barcode })
        .select('barcode name strength form -_id')
        .lean();
      return res.json({
        barcode: scan.barcode,
        isGs1DataMatrix: scan.isGs1DataMatrix,
        batchNo: scan.batchNo,
        expiryDate: scan.expiryDate,
        source: med ? 'pharmacy' : catalogueEntry ? 'catalogue' : 'unknown',
        medicine: med ? {
          id: String(med._id),
          name: med.name,
          strength: med.strength || '',
          category: med.category,
        } : catalogueEntry ? {
          name: catalogueEntry.name,
          strength: catalogueEntry.strength || '',
          category: catalogueEntry.form,
        } : null,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/batches', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      let items = await getEnrichedBatches(req.user.pharmacyId, req.pharmacy);

      const status = req.query.status;
      if (status && ['active', 'removed', 'finished'].includes(status)) {
        items = items.filter(i => i.status === status);
      } else if (req.query.includeInactive !== 'true') {
        items = items.filter(i => i.status === 'active');
      }

      if (req.query.level && ['expired', 'urgent', 'soon', 'normal'].includes(req.query.level)) {
        items = items.filter(i => i.bucket === req.query.level);
      }
      if (req.query.includeExpired === 'false') {
        items = items.filter(i => !i.isExpired);
      }
      if (req.query.category) {
        const cat = String(req.query.category).trim().toLowerCase();
        items = items.filter(i => i.category.toLowerCase() === cat);
      }
      if (req.query.q) {
        const q = String(req.query.q).trim().toLowerCase();
        items = items.filter(i =>
          i.medicineName.toLowerCase().includes(q) ||
          i.batchNo.toLowerCase().includes(q) ||
          i.supplier.toLowerCase().includes(q)
        );
      }

      const availableQuantity = items.reduce((s, i) => s + i.availableQuantity, 0);
      const expiredQuantity = items.reduce((s, i) => s + i.expiredQuantity, 0);
      return res.json({ items, availableQuantity, expiredQuantity });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/batches/:id', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const batch = await Batch.findOne({ _id: req.params.id, pharmacyId: req.user.pharmacyId }).lean();
      if (!batch) return res.status(404).json({ error: 'NOT_FOUND', message: 'Batch not found' });
      const med = await Medicine.findOne({ _id: batch.medicineId, pharmacyId: req.user.pharmacyId }).lean();
      const medById = new Map(med ? [[String(med._id), med]] : []);
      return res.json({ item: enrichBatch(batch, medById, req.pharmacy?.thresholds) });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/batches', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      if (req.body?.barcode && req.body?.confirm !== true) {
        return res.status(400).json({ error: 'CONFIRMATION_REQUIRED', message: 'Explicit human confirmation is required for a barcode batch' });
      }
      const created = await createBatchRecord({
        pharmacyId: req.user.pharmacyId,
        pharmacy: req.pharmacy,
        userId: req.user.id,
        input: req.body,
        source: 'user',
        logAction: false,
      });
      if (!created.ok) {
        return res.status(created.status).json({ error: created.error, message: created.message });
      }
      if (req.body?.barcode) {
        await addBarcodeCatalogueEntryIfMissing({
          barcode: req.body.barcode,
          name: req.body.medicineName,
          strength: req.body.strength,
          form: req.body.category,
        });
      }
      await onStockChanged(req.user.pharmacyId, req.pharmacy);
      return res.status(201).json({ item: created.item });
    } catch (err) {
      return next(err);
    }
  });

  app.patch('/api/batches/:id', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      const update = {};
      if (req.body?.expiryDate !== undefined) {
        const parsed = parseExpiry(req.body.expiryDate);
        if (!parsed) {
          return res.status(400).json({ error: 'INVALID_EXPIRY', message: 'expiryDate must be YYYY-MM or YYYY-MM-DD' });
        }
        update.expiryDate = parsed;
      }
      if (typeof req.body?.supplier === 'string') update.supplier = req.body.supplier.trim();
      if (typeof req.body?.batchNo === 'string' && req.body.batchNo.trim()) {
        update.batchNo = req.body.batchNo.trim().toUpperCase();
      }
      if (req.body?.purchasePrice !== undefined) {
        if (req.body.purchasePrice === '' || req.body.purchasePrice === null) {
          update.$unset = { purchasePrice: 1 };
        } else {
          const p = Number(req.body.purchasePrice);
          if (!Number.isFinite(p) || p < 0) {
            return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Purchase price must be 0 or greater' });
          }
          update.purchasePrice = p;
        }
      }

      const $unset = update.$unset;
      delete update.$unset;
      const mongoUpdate = {};
      if (Object.keys(update).length > 0) mongoUpdate.$set = update;
      if ($unset) mongoUpdate.$unset = $unset;
      if (Object.keys(mongoUpdate).length === 0) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'No valid fields to update' });
      }

      const batch = await Batch.findOneAndUpdate(
        { _id: req.params.id, pharmacyId: req.user.pharmacyId },
        mongoUpdate,
        { returnDocument: 'after' }
      ).lean();
      if (!batch) return res.status(404).json({ error: 'NOT_FOUND', message: 'Batch not found' });
      await onStockChanged(req.user.pharmacyId, req.pharmacy);
      const med = await Medicine.findOne({ _id: batch.medicineId, pharmacyId: req.user.pharmacyId }).lean();
      const medById = new Map(med ? [[String(med._id), med]] : []);
      return res.json({ item: enrichBatch(batch, medById, req.pharmacy?.thresholds) });
    } catch (err) {
      return next(err);
    }
  });

  // Stock actions & ActionLog (B4)
  app.post('/api/batches/:id/actions', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      if (req.body?.confirm !== true) {
        return res.status(400).json({
          error: 'CONFIRMATION_REQUIRED',
          message: 'Explicit human confirmation (confirm: true) is required',
        });
      }
      const result = await applyStockAction({
        pharmacyId: req.user.pharmacyId,
        userId: req.user.id,
        batchId: req.params.id,
        type: req.body?.type,
        quantity: req.body?.quantity,
        note: req.body?.note,
        source: 'user',
      });
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error, message: result.message });
      }
      await onStockChanged(req.user.pharmacyId, req.pharmacy);
      const med = await Medicine.findOne({ _id: result.batch.medicineId, pharmacyId: req.user.pharmacyId }).lean();
      const medById = new Map(med ? [[String(med._id), med]] : []);
      return res.json({
        item: enrichBatch(result.batch.toObject(), medById, req.pharmacy?.thresholds),
        actionLog: {
          id: String(result.log._id),
          action: result.log.action,
          type: result.log.type,
          previousQuantity: result.log.previousQuantity,
          newQuantity: result.log.newQuantity,
          source: result.log.source,
          note: result.log.note || '',
          createdAt: result.log.createdAt,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/actions', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const filter = { pharmacyId: req.user.pharmacyId };
      if (req.query.batchId) filter.batchId = req.query.batchId;
      const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);

      const logs = await ActionLog.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
      const userIds = [...new Set(logs.map(l => String(l.userId)))];
      const batchIds = [...new Set(logs.map(l => String(l.batchId)))];
      const [users, batches] = await Promise.all([
        User.find({ _id: { $in: userIds }, pharmacyId: req.user.pharmacyId }).lean(),
        Batch.find({ _id: { $in: batchIds }, pharmacyId: req.user.pharmacyId }).lean(),
      ]);
      const meds = await Medicine.find({
        _id: { $in: batches.map(b => b.medicineId) },
        pharmacyId: req.user.pharmacyId,
      }).lean();

      const userMap = new Map(users.map(u => [String(u._id), u.name]));
      const medMap = new Map(meds.map(m => [String(m._id), m.name]));
      const batchMap = new Map(batches.map(b => [String(b._id), { batchNo: b.batchNo, medicineName: medMap.get(String(b.medicineId)) || '' }]));

      return res.json({
        items: logs.map(l => {
          const bInfo = batchMap.get(String(l.batchId)) || {};
          return {
            id: String(l._id),
            batchId: String(l.batchId),
            batchNo: bInfo.batchNo || '',
            medicineName: bInfo.medicineName || '',
            userName: userMap.get(String(l.userId)) || '',
            action: l.action,
            type: l.type || '',
            previousQuantity: l.previousQuantity,
            newQuantity: l.newQuantity,
            source: l.source || 'user',
            note: l.note || '',
            createdAt: l.createdAt,
          };
        }),
      });
    } catch (err) {
      return next(err);
    }
  });

  // Alerts & settings (B5, B6)
  app.get('/api/alerts', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const live = await getLiveAlerts(req.user.pharmacyId, req.pharmacy, {
        unreadOnly: req.query.unread === 'true',
        level: req.query.level ? String(req.query.level) : '',
        limit: 200,
      });

      return res.json({
        emailConfigured: isEmailConfigured(getConfig()),
        items: live.items,
        unreadCount: live.unreadCount,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.patch('/api/alerts/:id/read', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      const alert = await Alert.findOneAndUpdate(
        { _id: req.params.id, pharmacyId: req.user.pharmacyId },
        { $set: { readAt: new Date() } },
        { returnDocument: 'after' }
      ).lean();
      const stockAlert = alert ? null : await StockAlert.findOneAndUpdate(
        { _id: req.params.id, pharmacyId: req.user.pharmacyId },
        { $set: { readAt: new Date() } },
        { returnDocument: 'after' }
      ).lean();
      const updated = alert || stockAlert;
      if (!updated) return res.status(404).json({ error: 'NOT_FOUND', message: 'Alert not found' });
      return res.json({ ok: true, id: String(updated._id), readAt: updated.readAt });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/alerts/run', requireAuth, requireRole('owner', 'admin'), requireWritableSubscription, async (req, res, next) => {
    try {
      const result = await runExpiryJob({
        pharmacyId: req.user.role === 'admin' ? null : req.user.pharmacyId,
        recordJobRun: true,
        sendEmails: true,
      });
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/settings', requireAuth, requireRole('owner', 'employee'), async (req, res) => {
    return res.json({
      thresholds: req.pharmacy?.thresholds || [7, 30, 60, 90],
      alertEmail: req.pharmacy?.alertEmail || '',
      subscriptionStatus: req.pharmacy?.subscriptionStatus || 'active',
      emailConfigured: isEmailConfigured(getConfig()),
      geminiConfigured: isLlmConfigured(getConfig()),
      llmConfigured: isLlmConfigured(getConfig()),
      llmProvider: getConfig().llmProvider,
    });
  });

  app.patch('/api/settings', requireAuth, requireRole('owner'), requireWritableSubscription, async (req, res, next) => {
    try {
      const update = {};
      if (req.body?.thresholds !== undefined) {
        const th = parseThresholds(req.body.thresholds);
        if (!th) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Thresholds must be 1–8 integers (0–365)' });
        }
        update.thresholds = th;
      }
      if (typeof req.body?.alertEmail === 'string') {
        const em = req.body.alertEmail.trim().toLowerCase();
        if (em && !isValidEmail(em)) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid alertEmail' });
        }
        update.alertEmail = em;
      }
      if (Object.keys(update).length === 0) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'No valid settings to update' });
      }
      const pharmacy = await Pharmacy.findByIdAndUpdate(req.user.pharmacyId, { $set: update }, { returnDocument: 'after' }).lean();
      if (update.thresholds) {
        await refreshDailySummary(req.user.pharmacyId, pharmacy);
      }
      return res.json({
        thresholds: pharmacy.thresholds,
        alertEmail: pharmacy.alertEmail || '',
      });
    } catch (err) {
      return next(err);
    }
  });

  // Dashboard & Reports (F3, R1)
  app.get('/api/dashboard', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const items = await getEnrichedBatches(req.user.pharmacyId, req.pharmacy);
      const summary = summarizeBatches(items);
      const [liveAlerts, jobWarning, latestSummary, stockItems] = await Promise.all([
        getLiveAlerts(req.user.pharmacyId, req.pharmacy, { unreadOnly: true, limit: 200 }),
        checkJobWarning(),
        DailySummary.findOne({ pharmacyId: req.user.pharmacyId }).sort({ dateKey: -1 }).lean(),
        getMedicineStock(req.user.pharmacyId),
      ]);
      const unreadAlerts = liveAlerts.unreadCount;
      const lowStockItems = stockItems.filter(item => item.needsRestock);
      const lastCountedAt = stockItems
        .map(i => i.lastCountedAt ? new Date(i.lastCountedAt) : null)
        .filter(Boolean)
        .sort((a, b) => b - a)[0] || null;

      return res.json({
        ...summary,
        unreadAlerts,
        lowStockCount: lowStockItems.length,
        lowStockItems: lowStockItems.slice(0, 5),
        lastCountedAt,
        jobWarning,
        latestSummary: latestSummary ? {
          dateKey: latestSummary.dateKey,
          summaryText: latestSummary.summaryText,
          source: latestSummary.source,
          error: latestSummary.error || '',
        } : null,
        integrations: {
          emailConfigured: isEmailConfigured(getConfig()),
          geminiConfigured: isLlmConfigured(getConfig()),
          llmConfigured: isLlmConfigured(getConfig()),
          llmProvider: getConfig().llmProvider,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  // Daily priorities ("Maxaan maanta qabtaa?") — deterministic ranking; AI only explains.
  app.get('/api/priorities', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const all = await getEnrichedBatches(req.user.pharmacyId, req.pharmacy);
      const ranked = rankDailyPriorities(all);
      const fallback = buildPriorityTemplateExplanation(ranked);
      let explanation = fallback;
      let source = 'template';
      if (req.query.explain === 'true') {
        const ai = await explainDailyPriorities(ranked, fallback);
        explanation = ai.explanation;
        source = ai.source;
      }
      return res.json({
        items: ranked.items,
        counts: ranked.counts,
        totalValue: ranked.totalValue,
        missingPrice: ranked.missingPrice,
        explanation,
        source,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/reports/expiry', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const all = await getEnrichedBatches(req.user.pharmacyId, req.pharmacy);
      const filtered = filterReportItems(all, {
        level: req.query.level,
        from: req.query.from,
        to: req.query.to,
        category: req.query.category,
        supplier: req.query.supplier,
        includeNormal: req.query.includeNormal === 'true',
      });

      const totals = computeExpiryTotals(filtered);

      return res.json({
        items: filtered,
        availableQuantity: totals.availableStock,
        expiredQuantity: totals.expiredStock,
        totalQuantity: totals.totalQuantity,
        valueAtRisk: totals.valueAtRisk,
        missingPrice: totals.missingPrice,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Agent read-only tools (A1, X4 — pharmacyId always from req.user, body pharmacyId ignored)
  app.post('/api/agent/tools/expiring', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const withinDays = req.body?.withinDays != null ? Number(req.body.withinDays) : 30;
      const clampedDays = Number.isFinite(withinDays) ? Math.min(Math.max(Math.floor(withinDays), 0), 365) : 30;
      const items = await getEnrichedBatches(req.user.pharmacyId, req.pharmacy);
      const expiring = items.filter(i => i.status === 'active' && i.quantity > 0 && i.days <= clampedDays);
      return res.json({
        tool: 'expiring',
        withinDays: clampedDays,
        dataAsPassiveRecords: true,
        items: expiring,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/agent/tools/actions', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(Number(req.body?.limit || 20), 1), 100);
      const logs = await ActionLog.find({ pharmacyId: req.user.pharmacyId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();
      return res.json({
        tool: 'actions',
        dataAsPassiveRecords: true,
        items: logs.map(l => ({
          id: String(l._id),
          batchId: String(l.batchId),
          action: l.action,
          type: l.type || '',
          previousQuantity: l.previousQuantity,
          newQuantity: l.newQuantity,
          source: l.source || 'user',
          note: l.note || '',
          createdAt: l.createdAt,
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/agent/tools/report', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const all = await getEnrichedBatches(req.user.pharmacyId, req.pharmacy);
      const filtered = filterReportItems(all, {
        level: req.body?.level,
        from: req.body?.from,
        to: req.body?.to,
        category: req.body?.category,
        supplier: req.body?.supplier,
        includeNormal: req.body?.includeNormal === true,
      });
      const totals = computeExpiryTotals(filtered);
      return res.json({
        tool: 'report',
        dataAsPassiveRecords: true,
        valueAtRisk: totals.valueAtRisk,
        missingPrice: totals.missingPrice,
        items: filtered,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Agent daily English summary (A2)
  app.get('/api/agent/summary', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const summary = await DailySummary.findOne({ pharmacyId: req.user.pharmacyId })
        .sort({ dateKey: -1 })
        .lean();
      return res.json({
        geminiConfigured: isLlmConfigured(getConfig()),
        llmConfigured: isLlmConfigured(getConfig()),
        llmProvider: getConfig().llmProvider,
        summary: summary ? {
          dateKey: summary.dateKey,
          summaryText: summary.summaryText,
          source: summary.source,
          error: summary.error || '',
        } : null,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/agent/summary/generate', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      const items = await getEnrichedBatches(req.user.pharmacyId, req.pharmacy);
      const snapshot = summarizeBatches(items);
      const dateKey = mogadishuDateKey();
      const generated = await generateSomaliSummary(snapshot);

      const saved = await DailySummary.findOneAndUpdate(
        { pharmacyId: req.user.pharmacyId, dateKey },
        {
          $set: {
            summaryText: generated.summaryText,
            source: generated.source,
            error: generated.error || '',
          },
        },
        { upsert: true, returnDocument: 'after' }
      ).lean();

      return res.json({
        summary: {
          dateKey: saved.dateKey,
          summaryText: saved.summaryText,
          source: saved.source,
          error: saved.error || '',
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  function formatProposal(p, batchMap = new Map(), medMap = new Map()) {
    const b = p.batchId ? batchMap.get(String(p.batchId)) : null;
    return {
      id: String(p._id),
      kind: p.kind || 'stock_action',
      barcodeSource: p.barcodeSource || '',
      batchId: p.batchId ? String(p.batchId) : null,
      batchNo: b ? b.batchNo : (p.payload?.batchNo || ''),
      medicineName: b ? (medMap.get(String(b.medicineId)) || '') : (p.payload?.medicineName || ''),
      type: p.type,
      quantity: p.quantity ?? (p.payload?.quantity ?? null),
      payload: p.payload || null,
      missingFields: Array.isArray(p.missingFields) ? p.missingFields : [],
      note: p.note || '',
      status: p.status,
      createdAt: p.createdAt,
    };
  }

  // Agent chat (A4/A5) — answers from tools only; NEVER writes to DB directly (creates pending drafts only).
  app.post('/api/agent/chat', requireAuth, requireRole('owner', 'employee'), (req, res, next) => {
    const contentType = String(req.headers['content-type'] || '');
    const handleChat = async (err) => {
      if (err) {
        if (err.message === 'INVALID_FILE_TYPE') {
          return res.status(400).json({ error: 'INVALID_FILE_TYPE', message: 'Only JPEG, PNG, or WebP images are allowed' });
        }
        return next(err);
      }
      try {
        const message = String(req.body?.message || '').trim();
        let history = [];
        if (Array.isArray(req.body?.messages)) {
          history = req.body.messages;
        } else if (typeof req.body?.messages === 'string' && req.body.messages.trim()) {
          try {
            const parsed = JSON.parse(req.body.messages);
            if (Array.isArray(parsed)) history = parsed;
          } catch {
            history = [];
          }
        }
        const image = req.file ? { buffer: req.file.buffer, mimeType: req.file.mimetype } : null;
        const explicitBarcode = req.body?.barcode;
        const barcodeInText = !explicitBarcode ? message.match(/(?<!\d)\d{8,14}(?!\d)/)?.[0] : '';
        const barcodeInput = explicitBarcode || barcodeInText;
        const barcodeFormat = req.body?.barcodeFormat || '';
        const hasBarcode = typeof barcodeInput === 'string' && barcodeInput.trim() !== '';
        if (image && !hasBarcode) {
          return res.status(400).json({
            error: 'BARCODE_BROWSER_DECODE_REQUIRED',
            message: 'Decode the chat image barcode in the browser first; the image cannot be sent to the AI.',
          });
        }
        if (!message && !image && !hasBarcode) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Message or image is required' });
        }

        const pharmacyId = req.user.pharmacyId;
        const isUnpaid = req.pharmacy?.subscriptionStatus === 'unpaid';

        if (hasBarcode) {
          if (isUnpaid) {
            return res.status(403).json({ error: 'PAYMENT_REQUIRED', message: 'The account is read-only. You cannot create new drafts.' });
          }
          const scan = parseBarcodeScan(barcodeInput, barcodeFormat);
          if (!scan.ok) {
            const messageText = scan.error === 'INVALID_BARCODE_CHECK_DIGIT'
              ? 'The barcode failed its check digit.'
              : 'The barcode is invalid.';
            return res.status(400).json({ error: scan.error, message: messageText });
          }

          const med = await Medicine.findOne({ pharmacyId, barcode: scan.barcode }).lean();
          const catalogueEntry = med ? null : await BarcodeCatalogue.findOne({ barcode: scan.barcode })
            .select('barcode name strength form -_id')
            .lean();
          const checked = validateRegisterInput({
            medicineName: med?.name || catalogueEntry?.name || '',
            strength: med?.strength || catalogueEntry?.strength || '',
            category: med?.category || catalogueEntry?.form || '',
            barcode: scan.barcode,
            batchNo: scan.batchNo,
            quantity: '',
            expiryDate: scan.expiryDate,
          });
          if (checked.barcodeError) {
            return res.status(400).json({ error: 'INVALID_BARCODE', message: 'The barcode is invalid.' });
          }
          if (checked.barcodeCheckDigitError) {
            return res.status(400).json({ error: 'INVALID_BARCODE_CHECK_DIGIT', message: 'The barcode failed its check digit.' });
          }
          const proposal = await AgentProposal.create({
            pharmacyId,
            createdBy: req.user.id,
            kind: 'register_batch',
            type: 'register_batch',
            barcodeSource: med ? 'pharmacy' : catalogueEntry ? 'catalogue' : 'unknown',
            payload: checked.draft,
            missingFields: checked.missingFields,
            note: '',
            status: 'pending',
          });
          const formatted = formatProposal(proposal.toObject());
          const reply = med
            ? 'Barcode decoded; a medicine in this pharmacy was found. Name, form, and strength were filled in. Complete the missing batch, quantity, and expiry details, then select Confirm.'
            : catalogueEntry
              ? 'Barcode found in the shared medicine catalogue. Name, form, and strength were filled in — verify the name. Complete the batch, quantity, and expiry details, then select Confirm.'
              : 'This barcode is not saved at this pharmacy. Enter the medicine name once, then complete the form and any missing batch, quantity, and expiry details. Review everything and select Confirm.';
          return res.json({
            ok: true,
            provider: 'barcode',
            usage: { inputTokens: 0, outputTokens: 0 },
            reply,
            drafts: [formatted],
            toolCalls: [],
          });
        }

        const executeTool = async (name, args) => {
          // Strict allowlist: no user/password/admin/delete tools exist. Never accept pharmacyId from args.
          if (name === 'list_batches') {
            let items = await getEnrichedBatches(pharmacyId, req.pharmacy);
            if (args.includeInactive !== true) items = items.filter(i => i.status === 'active');
            if (args.level && ['expired', 'urgent', 'soon', 'normal'].includes(args.level)) {
              items = items.filter(i => i.bucket === args.level);
            }
            if (args.q) {
              const q = String(args.q).trim().toLowerCase();
              items = items.filter(i =>
                i.medicineName.toLowerCase().includes(q) ||
                i.batchNo.toLowerCase().includes(q) ||
                i.supplier.toLowerCase().includes(q)
              );
            }
            return {
              dataAsPassiveRecords: true,
              availableQuantity: items.reduce((s, i) => s + i.availableQuantity, 0),
              expiredQuantity: items.reduce((s, i) => s + i.expiredQuantity, 0),
              items: items.slice(0, 40).map(i => ({
                id: i.id,
                medicineName: sanitizeDataText(i.medicineName),
                strength: sanitizeDataText(i.strength, 40),
                category: sanitizeDataText(i.category, 60),
                batchNo: sanitizeDataText(i.batchNo, 40),
                quantity: i.quantity,
                expiryDate: i.expiryDate,
                daysLeft: i.days,
                bucket: i.bucket,
                status: i.status,
                purchasePrice: i.purchasePrice,
                supplier: sanitizeDataText(i.supplier, 80),
              })),
            };
          }

          if (name === 'list_alerts') {
            const live = await getLiveAlerts(pharmacyId, req.pharmacy, {
              unreadOnly: args.unreadOnly === true,
              level: args.level ? String(args.level) : '',
              limit: 30,
            });
            return {
              dataAsPassiveRecords: true,
              count: live.items.length,
              items: live.items.map(a => ({
                id: a.id,
                type: a.type,
                batchId: a.batchId || null,
                medicineId: a.medicineId || null,
                level: a.type === 'low_stock' ? 'low_stock' : a.level,
                expiryDate: a.expiryDate || null,
                recommendation: a.recommendation || '',
                message: sanitizeDataText(a.message, 220),
                read: Boolean(a.readAt),
                emailStatus: a.emailStatus || 'not_configured',
              })),
            };
          }

          if (name === 'list_low_stock') {
            let items = (await getMedicineStock(pharmacyId)).filter(item => item.needsRestock);
            if (args.q) {
              const q = String(args.q).trim().toLowerCase();
              items = items.filter(item => `${item.name} ${item.strength}`.toLowerCase().includes(q));
            }
            return {
              dataAsPassiveRecords: true,
              count: items.length,
              items: items.slice(0, 40).map(item => ({
                id: item.id,
                medicineName: sanitizeDataText(item.name),
                strength: sanitizeDataText(item.strength, 40),
                availableQuantity: item.availableQuantity,
                lowStockThreshold: item.lowStockThreshold,
              })),
            };
          }

          if (name === 'get_expiry_report') {
            const all = await getEnrichedBatches(pharmacyId, req.pharmacy);
            const filtered = filterReportItems(all, {
              level: args.level,
              from: args.from,
              to: args.to,
              category: args.category,
              supplier: args.supplier,
              includeNormal: args.includeNormal === true,
            });
            const totals = computeExpiryTotals(filtered);
            return {
              dataAsPassiveRecords: true,
              availableQuantity: totals.availableStock,
              expiredQuantity: totals.expiredStock,
              valueAtRisk: totals.valueAtRisk,
              missingPrice: totals.missingPrice,
              items: filtered.slice(0, 40).map(i => ({
                id: i.id,
                medicineName: sanitizeDataText(i.medicineName),
                batchNo: sanitizeDataText(i.batchNo, 40),
                expiryDate: i.expiryDate,
                daysLeft: i.days,
                bucket: i.bucket,
                quantity: i.quantity,
                purchasePrice: i.purchasePrice,
                valueAtRisk: i.valueAtRisk,
              })),
            };
          }

          if (name === 'get_today_priorities') {
            const all = await getEnrichedBatches(pharmacyId, req.pharmacy);
            const ranked = rankDailyPriorities(all);
            return {
              dataAsPassiveRecords: true,
              rule: 'For <= 7 days (including expired): NEVER suggest selling; say "Remove; pharmacist review required". For 8-90 days: say "Pharmacist decision: sell first or return".',
              counts: ranked.counts,
              totalValue: ranked.totalValue,
              missingPrice: ranked.missingPrice,
              items: ranked.items.slice(0, 20).map(i => ({
                id: i.id,
                medicineName: sanitizeDataText(i.medicineName),
                batchNo: sanitizeDataText(i.batchNo, 40),
                daysLeft: i.days,
                quantity: i.quantity,
                value: i.value,
                missingPrice: i.missingPrice,
                supplier: sanitizeDataText(i.supplier, 80),
                action: i.action,
                recommendation: i.recommendation,
              })),
            };
          }

          if (name === 'draft_supplier_return') {
            const all = await getEnrichedBatches(pharmacyId, req.pharmacy);
            let matches = all.filter(i => i.status === 'active' && i.quantity > 0 && i.bucket !== 'normal');
            if (args.batchNo) {
              const bn = String(args.batchNo).trim().toUpperCase();
              matches = matches.filter(i => i.batchNo === bn);
            }
            if (args.supplier) {
              const sup = String(args.supplier).trim().toLowerCase();
              matches = matches.filter(i => i.supplier.toLowerCase().includes(sup));
            }
            if (matches.length === 0) {
              return { ok: false, error: 'NO_MATCHING_BATCHES', message: 'No matching expiring/expired batches found.' };
            }
            const draft = buildSupplierReturnDraft(matches.slice(0, 10), {
              supplier: args.supplier || matches[0].supplier,
              pharmacyName: req.pharmacy?.name,
            });
            return { ok: true, dataAsPassiveRecords: true, ...draft };
          }

          if (name === 'get_action_history') {
            const limit = Math.min(Math.max(Number(args.limit || 20), 1), 50);
            const logs = await ActionLog.find({ pharmacyId }).sort({ createdAt: -1 }).limit(limit).lean();
            return {
              dataAsPassiveRecords: true,
              items: logs.map(l => ({
                id: String(l._id),
                batchId: String(l.batchId),
                action: l.action,
                type: l.type || '',
                previousQuantity: l.previousQuantity,
                newQuantity: l.newQuantity,
                source: l.source || 'user',
                note: sanitizeDataText(l.note || '', 150),
                createdAt: l.createdAt,
              })),
            };
          }

          if (name === 'propose_register_batches') {
            if (isUnpaid) {
              return { ok: false, error: 'PAYMENT_REQUIRED', message: 'Subscription is unpaid; account is read-only' };
            }
            const rawList = Array.isArray(args.batches) ? args.batches.slice(0, 10) : [];
            if (rawList.length === 0) {
              return { ok: false, error: 'MISSING_BATCHES', message: 'No batches provided. Ask the user for details.' };
            }

            const createdDrafts = [];
            const summaryForModel = [];
            for (const raw of rawList) {
              const checked = validateRegisterInput({
                medicineName: raw?.medicineName,
                strength: raw?.strength,
                category: raw?.category,
                batchNo: raw?.batchNo,
                quantity: raw?.quantity,
                expiryDate: raw?.expiryDate,
                supplier: raw?.supplier,
                purchasePrice: raw?.purchasePrice,
              });
              const hasConflict = Boolean(checked.strengthConflict?.conflict);
              if (hasConflict) {
                checked.draft.strength = ''; // Do not save both conflicting strengths!
              }
              const proposal = await AgentProposal.create({
                pharmacyId,
                createdBy: req.user.id,
                kind: 'register_batch',
                type: 'register_batch',
                payload: checked.draft,
                missingFields: checked.missingFields,
                note: hasConflict ? checked.strengthConflict.message : '',
                status: 'pending',
              });
              const formatted = formatProposal(proposal.toObject());
              createdDrafts.push(formatted);
              summaryForModel.push({
                draftId: formatted.id,
                saved: false,
                medicineName: checked.draft.medicineName,
                batchNo: checked.draft.batchNo,
                expiryDate: checked.draft.expiryDate,
                quantity: checked.draft.quantity,
                missingFields: checked.missingFields,
                strengthConflict: hasConflict ? checked.strengthConflict.message : '',
              });
            }

            return {
              ok: true,
              saved: false,
              message: 'Draft card(s) created. Nothing is saved until the user selects Confirm.',
              drafts: summaryForModel,
              _drafts: createdDrafts,
            };
          }

          if (name === 'propose_stock_action') {
            if (isUnpaid) {
              return { ok: false, error: 'PAYMENT_REQUIRED', message: 'Subscription is unpaid; account is read-only' };
            }
            const type = String(args.type || '');
            if (!['set_quantity', 'finished', 'removed'].includes(type)) {
              return { ok: false, error: 'INVALID_TYPE', message: 'Action type must be set_quantity, finished, or removed' };
            }

            const all = await getEnrichedBatches(pharmacyId, req.pharmacy);
            let target = null;
            if (args.batchId) {
              target = all.find(i => i.id === String(args.batchId));
            }
            if (!target && args.batchNo) {
              const bn = String(args.batchNo).trim().toUpperCase();
              const matches = all.filter(i => i.batchNo === bn && (!args.medicineName || i.medicineName.toLowerCase().includes(String(args.medicineName).trim().toLowerCase())));
              if (matches.length === 1) target = matches[0];
              else if (matches.length > 1) {
                return { ok: false, error: 'AMBIGUOUS_BATCH', message: 'Multiple batches matched; ask user to clarify.' };
              }
            }
            if (!target && args.medicineName) {
              const mn = String(args.medicineName).trim().toLowerCase();
              const matches = all.filter(i => i.status === 'active' && i.medicineName.toLowerCase().includes(mn));
              if (matches.length === 1) target = matches[0];
              else if (matches.length > 1) {
                return {
                  ok: false,
                  error: 'AMBIGUOUS_BATCH',
                  message: 'Multiple active batches matched this medicine; ask user which batch number.',
                  candidates: matches.slice(0, 5).map(m => ({ id: m.id, medicineName: m.medicineName, batchNo: m.batchNo, quantity: m.quantity })),
                };
              }
            }
            if (!target) {
              return { ok: false, error: 'BATCH_NOT_FOUND', message: 'Batch not found in this pharmacy; ask user to clarify.' };
            }

            const missingFields = [];
            let quantity = undefined;
            if (type === 'set_quantity') {
              const q = args.quantity !== undefined && args.quantity !== null && args.quantity !== '' ? Number(args.quantity) : NaN;
              if (Number.isInteger(q) && q >= 0) quantity = q;
              else missingFields.push('quantity');
            }

            const proposal = await AgentProposal.create({
              pharmacyId,
              createdBy: req.user.id,
              kind: 'stock_action',
              batchId: target.id,
              type,
              quantity,
              missingFields,
              note: typeof args.note === 'string' ? args.note.trim().slice(0, 300) : '',
              status: 'pending',
            });

            const batchMap = new Map([[target.id, { batchNo: target.batchNo, medicineId: target.medicineId }]]);
            const medMap = new Map([[target.medicineId, target.medicineName]]);
            const formatted = formatProposal(proposal.toObject(), batchMap, medMap);

            return {
              ok: true,
              saved: false,
              message: 'Draft card created. Nothing is modified until the user selects Confirm.',
              draft: {
                draftId: formatted.id,
                medicineName: target.medicineName,
                batchNo: target.batchNo,
                currentQuantity: target.quantity,
                type,
                quantity: quantity ?? null,
                missingFields,
              },
              _drafts: [formatted],
            };
          }

          if (name === 'propose_restock_request') {
            if (isUnpaid) {
              return { ok: false, error: 'PAYMENT_REQUIRED', message: 'Subscription is unpaid; account is read-only' };
            }
            let medicine = null;
            if (args.medicineId) {
              medicine = await Medicine.findOne({ _id: args.medicineId, pharmacyId }).lean();
            } else if (args.medicineName) {
              const q = String(args.medicineName).trim().toLowerCase();
              const matches = await Medicine.find({ pharmacyId }).lean();
              const found = matches.filter(m => m.name.toLowerCase().includes(q));
              if (found.length > 1) {
                return {
                  ok: false,
                  error: 'AMBIGUOUS_MEDICINE',
                  message: 'Multiple medicines matched; ask the user to clarify the medicine name.',
                  candidates: found.slice(0, 8).map(m => ({ id: String(m._id), medicineName: m.name, strength: m.strength || '' })),
                };
              }
              medicine = found[0] || null;
            }
            if (!medicine) {
              return { ok: false, error: 'MEDICINE_NOT_FOUND', message: 'Medicine not found in this pharmacy; ask the user for its exact name.' };
            }

            const stock = (await getMedicineStock(pharmacyId)).find(item => item.id === String(medicine._id));
            const rawQuantity = args.requestedQuantity;
            const requestedQuantity = Number.isInteger(Number(rawQuantity)) && rawQuantity !== undefined && rawQuantity !== null && rawQuantity !== '' && Number(rawQuantity) > 0
              ? Number(rawQuantity)
              : null;
            const missingFields = requestedQuantity === null ? ['requestedQuantity'] : [];
            const payload = {
              medicineId: String(medicine._id),
              medicineName: medicine.name,
              strength: medicine.strength || '',
              availableQuantity: stock?.availableQuantity || 0,
              lowStockThreshold: stock?.lowStockThreshold || 0,
              requestedQuantity,
              supplier: typeof args.supplier === 'string' ? args.supplier.trim().slice(0, 160) : '',
              note: typeof args.note === 'string' ? args.note.trim().slice(0, 300) : '',
            };
            const proposal = await AgentProposal.create({
              pharmacyId,
              createdBy: req.user.id,
              kind: 'restock_request',
              type: 'restock_request',
              payload,
              missingFields,
              note: payload.note,
              status: 'pending',
            });
            const formatted = formatProposal(proposal.toObject());
            return {
              ok: true,
              saved: false,
              message: 'Restock request draft created. Nothing is ordered or added to stock until the user selects Confirm.',
              draft: {
                draftId: formatted.id,
                medicineName: medicine.name,
                availableQuantity: payload.availableQuantity,
                lowStockThreshold: payload.lowStockThreshold,
                requestedQuantity,
                missingFields,
              },
              _drafts: [formatted],
            };
          }

          return { ok: false, error: 'TOOL_NOT_ALLOWED', message: 'This action is not allowed in chat.' };
        };

        const result = await runAgentChatTurn({ messages: history, message, image, executeTool });
        if (!result.ok) {
          const fallbackReplies = {
            not_configured: 'The AI assistant is not configured. Standard app forms are still available.',
            rate_limited: 'The AI request limit (429) was reached. Wait a moment and try again; standard forms are still available.',
            overloaded: `The AI service is busy right now (${result.status || 503}). Try again in a moment; standard forms are still available.`,
            timeout: 'The AI service timed out. Please try again; standard forms are still available.',
          };
          const statusSuffix = result.status ? ` (HTTP ${result.status})` : '';
          return res.json({
            ok: false,
            reason: result.reason,
            status: result.status || null,
            provider: result.provider || getConfig().llmProvider,
            usage: result.usage || { inputTokens: 0, outputTokens: 0 },
            reply: fallbackReplies[result.reason] || `The AI assistant failed${statusSuffix}. Standard app forms are still available.`,
            drafts: result.drafts || [],
            toolCalls: result.toolCalls || [],
          });
        }

        return res.json({
          ok: true,
          provider: result.provider || getConfig().llmProvider,
          usage: result.usage || { inputTokens: 0, outputTokens: 0 },
          reply: result.reply,
          drafts: result.drafts || [],
          toolCalls: result.toolCalls || [],
        });
      } catch (innerErr) {
        return next(innerErr);
      }
    };

    if (contentType.includes('multipart/form-data')) {
      return upload.single('image')(req, res, handleChat);
    }
    return handleChat();
  });

  // Agent proposals — NEVER modify stock or register batches until explicitly confirmed (A3/A5)
  app.get('/api/agent/proposals', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const proposals = await AgentProposal.find({
        pharmacyId: req.user.pharmacyId,
        status: 'pending',
      }).sort({ createdAt: -1 }).lean();

      const batchIds = proposals.filter(p => p.batchId).map(p => p.batchId);
      const batches = batchIds.length > 0
        ? await Batch.find({ _id: { $in: batchIds }, pharmacyId: req.user.pharmacyId }).lean()
        : [];
      const meds = batches.length > 0
        ? await Medicine.find({ _id: { $in: batches.map(b => b.medicineId) }, pharmacyId: req.user.pharmacyId }).lean()
        : [];
      const medMap = new Map(meds.map(m => [String(m._id), m.name]));
      const batchMap = new Map(batches.map(b => [String(b._id), b]));

      return res.json({
        items: proposals.map(p => formatProposal(p, batchMap, medMap)),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/agent/proposals', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      const { batchId, type, quantity, note } = req.body || {};
      if (!['set_quantity', 'finished', 'removed'].includes(type)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid action type' });
      }
      if (type === 'set_quantity') {
        const q = Number(quantity);
        if (!Number.isInteger(q) || q < 0) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Quantity must be a non-negative integer' });
        }
      }
      const batch = await Batch.findOne({ _id: batchId, pharmacyId: req.user.pharmacyId }).lean();
      if (!batch) return res.status(404).json({ error: 'NOT_FOUND', message: 'Batch not found' });

      const proposal = await AgentProposal.create({
        pharmacyId: req.user.pharmacyId,
        createdBy: req.user.id,
        kind: 'stock_action',
        batchId: batch._id,
        type,
        quantity: type === 'set_quantity' ? Number(quantity) : undefined,
        note: typeof note === 'string' ? note.trim().slice(0, 300) : '',
        status: 'pending',
      });

      return res.status(201).json({
        item: formatProposal(proposal.toObject()),
      });
    } catch (err) {
      return next(err);
    }
  });

  // Beddel: edit a pending draft card without executing/saving it yet.
  app.patch('/api/agent/proposals/:id', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      const proposal = await AgentProposal.findOne({
        _id: req.params.id,
        pharmacyId: req.user.pharmacyId,
        status: 'pending',
      });
      if (!proposal) return res.status(404).json({ error: 'NOT_FOUND', message: 'Pending proposal not found' });

      if (proposal.kind === 'register_batch') {
        const merged = { ...(proposal.payload || {}), ...(req.body?.payload || req.body || {}) };
        const checked = validateRegisterInput(merged);
        if (checked.priceError) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Purchase price must be 0 or greater' });
        }
        if (checked.barcodeError) {
          return res.status(400).json({ error: 'INVALID_BARCODE', message: 'Barcode is invalid' });
        }
        if (checked.barcodeCheckDigitError) {
          return res.status(400).json({ error: 'INVALID_BARCODE_CHECK_DIGIT', message: 'Barcode check digit is invalid' });
        }
        proposal.payload = checked.draft;
        proposal.missingFields = checked.missingFields;
        proposal.markModified('payload');
      } else if (proposal.kind === 'restock_request') {
        const merged = { ...(proposal.payload || {}), ...(req.body?.payload || req.body || {}) };
        const rawQuantity = merged.requestedQuantity;
        const requestedQuantity = rawQuantity !== '' && rawQuantity !== null && rawQuantity !== undefined
          ? Number(rawQuantity)
          : NaN;
        if (!Number.isInteger(requestedQuantity) || requestedQuantity < 1 || requestedQuantity > 1000000) {
          proposal.payload = { ...merged, requestedQuantity: null };
          proposal.missingFields = ['requestedQuantity'];
        } else {
          proposal.payload = {
            ...merged,
            requestedQuantity,
            supplier: typeof merged.supplier === 'string' ? merged.supplier.trim().slice(0, 160) : '',
            note: typeof merged.note === 'string' ? merged.note.trim().slice(0, 300) : '',
          };
          proposal.missingFields = [];
          proposal.note = proposal.payload.note;
        }
        proposal.markModified('payload');
      } else {
        const nextType = req.body?.type || proposal.type;
        if (!['set_quantity', 'finished', 'removed'].includes(nextType)) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid action type' });
        }
        proposal.type = nextType;
        const missing = [];
        if (nextType === 'set_quantity') {
          const rawQ = req.body?.quantity !== undefined ? req.body.quantity : proposal.quantity;
          const q = rawQ !== '' && rawQ !== null && rawQ !== undefined ? Number(rawQ) : NaN;
          if (Number.isInteger(q) && q >= 0) proposal.quantity = q;
          else {
            proposal.quantity = undefined;
            missing.push('quantity');
          }
        } else {
          proposal.quantity = undefined;
        }
        proposal.missingFields = missing;
        if (typeof req.body?.note === 'string') {
          proposal.note = req.body.note.trim().slice(0, 300);
        }
      }

      await proposal.save();
      let batchMap = new Map();
      let medMap = new Map();
      if (proposal.batchId) {
        const b = await Batch.findOne({ _id: proposal.batchId, pharmacyId: req.user.pharmacyId }).lean();
        if (b) {
          batchMap.set(String(b._id), b);
          const m = await Medicine.findOne({ _id: b.medicineId, pharmacyId: req.user.pharmacyId }).lean();
          if (m) medMap.set(String(m._id), m.name);
        }
      }
      return res.json({ item: formatProposal(proposal.toObject(), batchMap, medMap) });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/agent/proposals/:id/confirm', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      if (req.body?.confirm !== true) {
        return res.status(400).json({
          error: 'CONFIRMATION_REQUIRED',
          message: 'Explicit human confirmation (confirm: true) is required',
        });
      }
      const proposal = await AgentProposal.findOne({
        _id: req.params.id,
        pharmacyId: req.user.pharmacyId,
      });
      if (!proposal) return res.status(404).json({ error: 'NOT_FOUND', message: 'Proposal not found' });
      if (proposal.status !== 'pending') {
        return res.status(409).json({ error: 'ALREADY_RESOLVED', message: 'Proposal is already resolved' });
      }

      if (proposal.kind === 'register_batch') {
        const created = await createBatchRecord({
          pharmacyId: req.user.pharmacyId,
          pharmacy: req.pharmacy,
          userId: req.user.id,
          input: proposal.payload || {},
          source: 'agent_confirmed',
          logAction: true,
        });
        if (!created.ok) {
          return res.status(created.status).json({ error: created.error, message: created.message });
        }
        if (proposal.payload?.barcode) {
          await addBarcodeCatalogueEntryIfMissing({
            barcode: proposal.payload.barcode,
            name: proposal.payload.medicineName,
            strength: proposal.payload.strength,
            form: proposal.payload.category,
          });
        }
        proposal.status = 'confirmed';
        proposal.batchId = created.batch._id;
        proposal.resolvedBy = req.user.id;
        proposal.resolvedAt = new Date();
        await proposal.save();
        await onStockChanged(req.user.pharmacyId, req.pharmacy);

        return res.json({
          ok: true,
          kind: 'register_batch',
          proposalId: String(proposal._id),
          actionLogId: created.log ? String(created.log._id) : null,
          item: created.item,
        });
      }

      if (proposal.kind === 'restock_request') {
        const requestedQuantity = Number(proposal.payload?.requestedQuantity);
        if (!Number.isInteger(requestedQuantity) || requestedQuantity < 1 || requestedQuantity > 1000000) {
          return res.status(400).json({ error: 'MISSING_FIELDS', missingFields: ['requestedQuantity'], message: 'Enter the requested quantity before confirming.' });
        }
        const medicine = await Medicine.findOne({
          _id: proposal.payload?.medicineId,
          pharmacyId: req.user.pharmacyId,
        }).lean();
        if (!medicine) return res.status(404).json({ error: 'NOT_FOUND', message: 'Medicine not found' });
        const request = await RestockRequest.create({
          pharmacyId: req.user.pharmacyId,
          medicineId: medicine._id,
          requestedQuantity,
          supplier: String(proposal.payload?.supplier || '').trim().slice(0, 160),
          note: String(proposal.payload?.note || '').trim().slice(0, 300),
          createdBy: req.user.id,
        });
        proposal.status = 'confirmed';
        proposal.resolvedBy = req.user.id;
        proposal.resolvedAt = new Date();
        await proposal.save();
        return res.json({
          ok: true,
          kind: 'restock_request',
          proposalId: String(proposal._id),
          requestId: String(request._id),
          requestedQuantity: request.requestedQuantity,
          stockChanged: false,
        });
      }

      const result = await applyStockAction({
        pharmacyId: req.user.pharmacyId,
        userId: req.user.id,
        batchId: proposal.batchId,
        type: proposal.type,
        quantity: proposal.quantity,
        note: proposal.note,
        source: 'agent_confirmed',
      });
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error, message: result.message });
      }

      proposal.status = 'confirmed';
      proposal.resolvedBy = req.user.id;
      proposal.resolvedAt = new Date();
      await proposal.save();
      await onStockChanged(req.user.pharmacyId, req.pharmacy);

      return res.json({
        ok: true,
        kind: 'stock_action',
        proposalId: String(proposal._id),
        actionLogId: String(result.log._id),
        newQuantity: result.batch.quantity,
        batchStatus: result.batch.status,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/agent/proposals/:id/cancel', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      const proposal = await AgentProposal.findOneAndUpdate(
        { _id: req.params.id, pharmacyId: req.user.pharmacyId, status: 'pending' },
        { $set: { status: 'cancelled', resolvedBy: req.user.id, resolvedAt: new Date() } },
        { returnDocument: 'after' }
      ).lean();
      if (!proposal) return res.status(404).json({ error: 'NOT_FOUND', message: 'Pending proposal not found' });
      return res.json({ ok: true, id: String(proposal._id), status: 'cancelled' });
    } catch (err) {
      return next(err);
    }
  });

  // Photo scan (S1) — draft fields only; NEVER saves to database.
  app.post('/api/scan', requireAuth, requireRole('owner', 'employee'), (req, res, next) => {
    upload.single('image')(req, res, async err => {
      if (err) {
        if (err.message === 'INVALID_FILE_TYPE') {
          return res.status(400).json({ error: 'INVALID_FILE_TYPE', message: 'Only JPEG, PNG, or WebP images are allowed' });
        }
        return next(err);
      }
      try {
        if (!req.file) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Image file is required' });
        }
        const scanRes = await scanMedicineImage({
          buffer: req.file.buffer,
          mimeType: req.file.mimetype,
        });
        if (!scanRes.ok) {
          if (scanRes.reason === 'not_configured') {
            return res.status(503).json({ error: 'NOT_CONFIGURED', message: scanRes.error });
          }
          if (scanRes.reason === 'rate_limited') {
            return res.status(429).json({ error: 'RATE_LIMITED', message: scanRes.error });
          }
          return res.status(502).json({ error: 'SCAN_FAILED', message: scanRes.error });
        }
        const strengthConflict = detectStrengthConflict(scanRes.draft.medicineName, scanRes.draft.strength);
        const draft = strengthConflict.conflict
          ? { ...scanRes.draft, strength: '' } // Do not save/fill both conflicting strengths.
          : scanRes.draft;
        return res.json({
          requiresConfirmation: true,
          requiresClarification: strengthConflict.conflict,
          strengthConflict: strengthConflict.conflict ? strengthConflict : null,
          draft,
        });
      } catch (innerErr) {
        return next(innerErr);
      }
    });
  });

  // A7: AI-driven typed intake — returns an editable draft only; NEVER saves to the database.
  app.post('/api/agent/intake', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const text = String(req.body?.text || '').trim();
      if (!text) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Describe the medicine or batch' });
      }
      if (text.length > 1000) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Description is too long (max 1000 characters)' });
      }
      const extracted = await extractMedicineText({ text });
      if (!extracted.ok) {
        if (extracted.reason === 'not_configured') {
          return res.status(503).json({ error: 'NOT_CONFIGURED', message: extracted.error });
        }
        if (extracted.reason === 'rate_limited') {
          return res.status(429).json({ error: 'RATE_LIMITED', message: extracted.error });
        }
        if (extracted.reason === 'overloaded') {
          return res.status(503).json({ error: 'OVERLOADED', message: extracted.error });
        }
        if (extracted.reason === 'timeout') {
          return res.status(504).json({ error: 'TIMEOUT', message: extracted.error });
        }
        return res.status(502).json({ error: 'SCAN_FAILED', message: extracted.error || 'Could not read the description' });
      }

      const rawDraft = extracted.draft;
      const checked = validateRegisterInput(rawDraft);
      const strengthConflict = detectStrengthConflict(rawDraft.medicineName, rawDraft.strength);
      const draft = {
        medicineName: checked.draft.medicineName,
        strength: strengthConflict.conflict ? '' : checked.draft.strength,
        category: checked.draft.category,
        batchNo: checked.draft.batchNo,
        quantity: checked.draft.quantity === null ? '' : String(checked.draft.quantity),
        expiryDate: checked.draft.expiryDate,
        supplier: checked.draft.supplier,
        purchasePrice: checked.draft.purchasePrice === null ? '' : String(checked.draft.purchasePrice),
      };
      return res.json({
        requiresConfirmation: true,
        requiresClarification: strengthConflict.conflict,
        strengthConflict: strengthConflict.conflict ? strengthConflict : null,
        draft,
        missingFields: checked.missingFields.filter(f => f !== 'strength'),
      });
    } catch (err) {
      return next(err);
    }
  });

  // A7 conversational Add intake — one chat turn; returns draft state only, NEVER writes to DB.
  app.post('/api/agent/intake/chat', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const message = String(req.body?.message || '').trim();
      if (!message) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Message is required' });
      }
      if (message.length > 1000) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Message is too long (max 1000 characters)' });
      }
      const history = Array.isArray(req.body?.history) ? req.body.history : [];
      const beforeState = buildMedicineIntakeState(req.body?.draft || {});

      if (isSchemaRequest(message)) {
        return res.json({
          ok: true,
          reply: buildMedicineIntakeSchemaReply(beforeState),
          draft: beforeState.draft,
          missingFields: beforeState.missingFields,
          strengthConflict: beforeState.strengthConflict,
          requiresConfirmation: true,
          readyToConfirm: beforeState.readyToConfirm,
          saved: false,
        });
      }

      const turn = await converseMedicineIntake({
        messages: history,
        message,
        draft: beforeState.draft,
        missingFields: beforeState.missingFields,
      });
      if (!turn.ok) return respondIntakeLlmError(res, turn);

      const merged = mergeMedicineIntakeDraft(beforeState.draft, turn.fields);
      const state = buildMedicineIntakeState(merged);
      const status = intakeStatusLine(
        state,
        MEDICINE_INTAKE_LABELS,
        'The draft is complete. Review it and select Confirm and save.'
      );
      const reply = [String(turn.reply || '').trim(), status].filter(Boolean).join(' ');
      return res.json({
        ok: true,
        reply,
        draft: state.draft,
        missingFields: state.missingFields,
        strengthConflict: state.strengthConflict,
        requiresConfirmation: true,
        readyToConfirm: state.readyToConfirm,
        saved: false,
        provider: turn.provider,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Supplier return message draft (Item 5) — built deterministically from real DB batch data.
  app.post('/api/suppliers/return-draft', requireAuth, requireRole('owner', 'employee'), async (req, res, next) => {
    try {
      const batchIds = Array.isArray(req.body?.batchIds) ? req.body.batchIds.map(String) : [];
      const supplierFilter = String(req.body?.supplier || '').trim();
      const all = await getEnrichedBatches(req.user.pharmacyId, req.pharmacy);

      let matches;
      if (batchIds.length > 0) {
        matches = all.filter(i => batchIds.includes(i.id));
      } else if (supplierFilter) {
        const lower = supplierFilter.toLowerCase();
        matches = all.filter(i => i.status === 'active' && i.quantity > 0 && i.bucket !== 'normal' && i.supplier.toLowerCase().includes(lower));
      } else {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'batchIds or supplier is required' });
      }

      if (matches.length === 0) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'No matching batches found for this pharmacy' });
      }

      const draft = buildSupplierReturnDraft(matches.slice(0, 20), {
        supplier: supplierFilter || matches[0].supplier,
        pharmacyName: req.pharmacy?.name,
      });
      return res.json({
        ...draft,
        items: matches.slice(0, 20).map(m => ({
          id: m.id,
          medicineName: m.medicineName,
          batchNo: m.batchNo,
          quantity: m.quantity,
          expiryDate: m.expiryDate,
          days: m.days,
          purchasePrice: m.purchasePrice,
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  // Shared helper for re-validating editable preview rows (used by invoice preview & PATCH /api/imports/:id/rows).
  async function evaluateImportRows(rawRows, pharmacyId) {
    const [meds, existingBatches] = await Promise.all([
      Medicine.find({ pharmacyId }).lean(),
      Batch.find({ pharmacyId }).lean(),
    ]);
    const medById = new Map(meds.map(m => [String(m._id), m]));
    const existingKeys = new Set();
    for (const b of existingBatches) {
      const med = medById.get(String(b.medicineId));
      if (med) existingKeys.add(batchKey(med.name, med.strength || '', b.batchNo));
    }

    const seenInFile = new Set();
    const rows = [];
    let valid = 0;
    let duplicates = 0;
    let invalid = 0;

    for (let i = 0; i < rawRows.length; i += 1) {
      const raw = rawRows[i] || {};
      const rowNumber = Number(raw.rowNumber) || (i + 1);
      const checked = validateRegisterInput({
        medicineName: raw.medicineName,
        strength: raw.strength,
        category: raw.category,
        batchNo: raw.batchNo,
        quantity: raw.quantity,
        expiryDate: raw.expiryDate,
        supplier: raw.supplier,
        purchasePrice: raw.purchasePrice,
      });
      const { draft, missingFields, priceError, strengthConflict } = checked;

      let status = 'valid';
      let error = '';
      if (strengthConflict?.conflict) {
        status = 'invalid';
        error = strengthConflict.message;
        draft.strength = '';
        invalid += 1;
      } else if (missingFields.length > 0 || priceError) {
        status = 'invalid';
        const parts = [];
        if (missingFields.length > 0) parts.push(`missing/invalid: ${missingFields.join(', ')}`);
        if (priceError) parts.push('invalid purchasePrice');
        error = parts.join('; ');
        invalid += 1;
      } else {
        const key = batchKey(draft.medicineName, draft.strength, draft.batchNo);
        if (existingKeys.has(key)) {
          status = 'duplicate';
          error = 'Already exists in pharmacy';
          duplicates += 1;
        } else if (seenInFile.has(key)) {
          status = 'duplicate';
          error = 'Duplicate row inside import';
          duplicates += 1;
        } else {
          seenInFile.add(key);
          valid += 1;
        }
      }
      rows.push({ rowNumber, ...draft, status, error });
    }

    return { rows, summary: { total: rows.length, valid, duplicates, invalid } };
  }

  // Invoice photo preview (Item 6) — extracts multiple items; missing batch/expiry stays empty; never writes to DB until confirm.
  app.post('/api/imports/invoice/preview', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, (req, res, next) => {
    upload.single('image')(req, res, async err => {
      if (err) {
        if (err.message === 'INVALID_FILE_TYPE') {
          return res.status(400).json({ error: 'INVALID_FILE_TYPE', message: 'Only JPEG, PNG, or WebP images are allowed' });
        }
        return next(err);
      }
      try {
        if (!req.file) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invoice image is required' });
        }
        const scanRes = await scanInvoiceImage({
          buffer: req.file.buffer,
          mimeType: req.file.mimetype,
        });
        if (!scanRes.ok) {
          if (scanRes.reason === 'not_configured') {
            return res.status(503).json({ error: 'NOT_CONFIGURED', message: scanRes.error });
          }
          if (scanRes.reason === 'rate_limited') {
            return res.status(429).json({ error: 'RATE_LIMITED', message: scanRes.error });
          }
          return res.status(502).json({ error: 'SCAN_FAILED', message: scanRes.error });
        }
        const evaluated = await evaluateImportRows(scanRes.items || [], req.user.pharmacyId);
        const job = await ImportJob.create({
          pharmacyId: req.user.pharmacyId,
          createdBy: req.user.id,
          filename: String(req.file.originalname || 'invoice-photo').slice(0, 120),
          status: 'pending',
          rows: evaluated.rows,
          summary: evaluated.summary,
        });
        return res.status(201).json({
          importId: String(job._id),
          filename: job.filename,
          supplier: scanRes.supplier || '',
          status: job.status,
          summary: job.summary,
          rows: job.rows,
        });
      } catch (innerErr) {
        return next(innerErr);
      }
    });
  });

  // Update editable preview rows (Excel or invoice photo) without saving to Batch/Medicine.
  app.patch('/api/imports/:id/rows', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      const job = await ImportJob.findOne({
        _id: req.params.id,
        pharmacyId: req.user.pharmacyId,
        status: 'pending',
      });
      if (!job) return res.status(404).json({ error: 'NOT_FOUND', message: 'Pending import preview not found' });
      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 200) : null;
      if (!rawRows) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'rows array is required' });
      }
      const evaluated = await evaluateImportRows(rawRows, req.user.pharmacyId);
      job.rows = evaluated.rows;
      job.summary = evaluated.summary;
      job.markModified('rows');
      await job.save();
      return res.json({
        importId: String(job._id),
        status: job.status,
        summary: job.summary,
        rows: job.rows,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Excel import (B8) — preview first, confirm explicitly, report duplicates, scoped by pharmacyId.
  app.get('/api/imports/template', requireAuth, requireRole('owner', 'employee'), async (_req, res, next) => {
    try {
      const wb = await buildTemplateWorkbook();
      const buffer = await wb.toBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="daawooyin-template.xlsx"');
      return res.send(buffer);
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/imports/excel/preview', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, (req, res, next) => {
    excelUpload.single('file')(req, res, async err => {
      if (err) {
        if (err.message === 'INVALID_EXCEL_TYPE') {
          return res.status(400).json({ error: 'INVALID_FILE_TYPE', message: 'Only .xlsx Excel files are allowed' });
        }
        return next(err);
      }
      try {
        if (!req.file) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Excel (.xlsx) file is required' });
        }
        const parsed = await parseExcelForPreview({
          buffer: req.file.buffer,
          pharmacyId: req.user.pharmacyId,
        });
        if (!parsed.ok) {
          return res.status(parsed.status).json({ error: parsed.error, message: parsed.message });
        }
        const job = await ImportJob.create({
          pharmacyId: req.user.pharmacyId,
          createdBy: req.user.id,
          filename: String(req.file.originalname || 'import.xlsx').slice(0, 120),
          status: 'pending',
          rows: parsed.rows,
          summary: parsed.summary,
        });
        return res.status(201).json({
          importId: String(job._id),
          filename: job.filename,
          status: job.status,
          summary: job.summary,
          rows: job.rows,
        });
      } catch (innerErr) {
        return next(innerErr);
      }
    });
  });

  app.post('/api/imports/:id/confirm', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      if (req.body?.confirm !== true) {
        return res.status(400).json({
          error: 'CONFIRMATION_REQUIRED',
          message: 'Explicit human confirmation (confirm: true) is required',
        });
      }
      const job = await ImportJob.findOne({ _id: req.params.id, pharmacyId: req.user.pharmacyId });
      if (!job) return res.status(404).json({ error: 'NOT_FOUND', message: 'Import preview not found' });
      if (job.status !== 'pending') {
        return res.status(409).json({ error: 'ALREADY_RESOLVED', message: 'Import job is already resolved' });
      }

      let inserted = 0;
      const duplicateRows = [];
      const failedRows = [];
      let skippedInvalid = 0;

      for (const row of job.rows || []) {
        if (row.status === 'duplicate') {
          duplicateRows.push({
            rowNumber: row.rowNumber,
            medicineName: row.medicineName,
            batchNo: row.batchNo,
            reason: row.error || 'Duplicate',
          });
          continue;
        }
        if (row.status !== 'valid') {
          skippedInvalid += 1;
          continue;
        }

        try {
          const created = await createBatchRecord({
            pharmacyId: req.user.pharmacyId,
            pharmacy: req.pharmacy,
            userId: req.user.id,
            input: row,
            source: 'user',
            logAction: true,
          });
          if (created.ok) inserted += 1;
          else failedRows.push({ rowNumber: row.rowNumber, error: created.message });
        } catch (err) {
          if (err && err.code === 11000) {
            duplicateRows.push({
              rowNumber: row.rowNumber,
              medicineName: row.medicineName,
              batchNo: row.batchNo,
              reason: 'Already exists in pharmacy',
            });
          } else {
            failedRows.push({ rowNumber: row.rowNumber, error: err?.message || 'Insert failed' });
          }
        }
      }

      const result = {
        inserted,
        skippedDuplicates: duplicateRows.length,
        skippedInvalid,
        failed: failedRows.length,
        duplicateRows,
        failedRows,
      };
      job.status = 'confirmed';
      job.result = result;
      job.resolvedBy = req.user.id;
      job.resolvedAt = new Date();
      await job.save();
      if (inserted > 0) {
        await onStockChanged(req.user.pharmacyId, req.pharmacy);
      }

      return res.json({ ok: true, importId: String(job._id), ...result });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/imports/:id/cancel', requireAuth, requireRole('owner', 'employee'), requireWritableSubscription, async (req, res, next) => {
    try {
      const job = await ImportJob.findOneAndUpdate(
        { _id: req.params.id, pharmacyId: req.user.pharmacyId, status: 'pending' },
        { $set: { status: 'cancelled', resolvedBy: req.user.id, resolvedAt: new Date() } },
        { returnDocument: 'after' }
      ).lean();
      if (!job) return res.status(404).json({ error: 'NOT_FOUND', message: 'Pending import preview not found' });
      return res.json({ ok: true, id: String(job._id), status: 'cancelled' });
    } catch (err) {
      return next(err);
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Endpoint not found' });
  });

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
