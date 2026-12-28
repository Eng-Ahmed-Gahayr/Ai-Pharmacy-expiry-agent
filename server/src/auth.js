const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { User, Pharmacy } = require('../models');
const { getConfig } = require('./config');

const SCRYPT_KEYLEN = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function signToken(user) {
  const { jwtSecret, jwtExpiresIn } = getConfig();
  if (!jwtSecret) {
    throw new Error('JWT_SECRET is not set in environment');
  }
  const payload = {
    sub: String(user._id),
    role: user.role,
    pharmacyId: user.pharmacyId ? String(user.pharmacyId) : null,
    pharmacyIds: user.role === 'owner'
      ? (Array.isArray(user.pharmacyIds) && user.pharmacyIds.length
        ? user.pharmacyIds.map(String)
        : (user.pharmacyId ? [String(user.pharmacyId)] : []))
      : (user.pharmacyId ? [String(user.pharmacyId)] : []),
    accountPharmacyId: String(user.accountPharmacyId || user.pharmacyId || ''),
  };
  return jwt.sign(payload, jwtSecret, { expiresIn: jwtExpiresIn });
}

function verifyToken(token) {
  const { jwtSecret } = getConfig();
  if (!jwtSecret) {
    throw new Error('JWT_SECRET is not set in environment');
  }
  return jwt.verify(token, jwtSecret);
}

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required' });
    }
    const decoded = verifyToken(match[1]);
    const user = await User.findById(decoded.sub).lean();
    if (!user) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid token user' });
    }
    if (user.active === false) {
      return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account is disabled' });
    }

    let pharmacy = null;
    let accountPharmacy = null;
    let allowedPharmacyIds = [];
    if (user.role !== 'admin') {
      if (!user.pharmacyId) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'No pharmacy assigned' });
      }
      const tokenAccountId = String(decoded.accountPharmacyId || user.accountPharmacyId || user.pharmacyId);
      const claimedIds = Array.isArray(decoded.pharmacyIds) ? decoded.pharmacyIds.map(String) : [String(decoded.pharmacyId || user.pharmacyId)];
      const userIds = user.role === 'owner' && Array.isArray(user.pharmacyIds) && user.pharmacyIds.length
        ? user.pharmacyIds.map(String)
        : [String(user.pharmacyId)];
      if (String(decoded.pharmacyId || '') !== String(user.pharmacyId) ||
        !claimedIds.includes(String(user.pharmacyId)) ||
        claimedIds.some(id => !userIds.includes(id)) ||
        (user.role !== 'owner' && claimedIds.length !== 1)) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Branch access has changed; sign in again' });
      }
      allowedPharmacyIds = claimedIds;
      const requestedPharmacyId = String(req.headers['x-pharmacy-id'] || decoded.pharmacyId || user.pharmacyId);
      if (!allowedPharmacyIds.includes(requestedPharmacyId)) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'You do not have access to this pharmacy branch' });
      }
      pharmacy = await Pharmacy.findById(requestedPharmacyId).lean();
      if (!pharmacy || pharmacy.active === false) {
        return res.status(403).json({ error: 'PHARMACY_DISABLED', message: 'Pharmacy is inactive' });
      }
      if (String(pharmacy._id) !== String(user.pharmacyId) && String(pharmacy.accountPharmacyId || '') !== tokenAccountId) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Branch does not belong to this account' });
      }
      accountPharmacy = await Pharmacy.findById(tokenAccountId).lean();
      if (!accountPharmacy || accountPharmacy.active === false ||
        (String(pharmacy._id) === String(user.pharmacyId) && String(pharmacy.accountPharmacyId || pharmacy._id) !== tokenAccountId)) {
        return res.status(403).json({ error: 'PHARMACY_DISABLED', message: 'Pharmacy account is inactive' });
      }
      if (accountPharmacy.subscriptionPlan !== 'pro' && String(pharmacy._id) !== tokenAccountId) {
        return res.status(403).json({ error: 'PRO_REQUIRED', message: 'The Pro plan is required to use additional branches' });
      }
    }

    // Always derive pharmacyId from the verified user/token record, never request input.
    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
      pharmacyId: pharmacy ? String(pharmacy._id) : (user.pharmacyId ? String(user.pharmacyId) : null),
      accountPharmacyId: accountPharmacy ? String(accountPharmacy._id) : null,
      pharmacyIds: allowedPharmacyIds,
    };
    req.pharmacy = pharmacy;
    req.accountPharmacy = accountPharmacy;
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid or expired token' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Insufficient permissions' });
    }
    return next();
  };
}

// Enforce M4: unpaid pharmacies are read-only while keeping data intact.
function requireWritableSubscription(req, res, next) {
  if (req.user && req.user.role !== 'admin' && req.accountPharmacy?.subscriptionStatus === 'unpaid') {
    return res.status(402).json({
      error: 'PAYMENT_REQUIRED',
      message: 'Subscription is unpaid; account is read-only',
    });
  }
  return next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  requireAuth,
  requireRole,
  requireWritableSubscription,
};
