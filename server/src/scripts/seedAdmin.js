const mongoose = require('mongoose');
const { User } = require('../../models');
const { getConfig } = require('../config');
const { hashPassword } = require('../auth');

async function main() {
  const cfg = getConfig();
  const name = (process.env.ADMIN_NAME || 'Admin').trim();
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';

  if (!email || !password) {
    console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD in .env before running seed:admin.');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('ADMIN_PASSWORD must be at least 8 characters.');
    process.exit(1);
  }

  await mongoose.connect(cfg.mongoUri);
  try {
    const existing = await User.findOne({ email }).lean();
    if (existing) {
      console.log(`Admin account already exists for ${email}. No changes made.`);
      return;
    }
    await User.create({
      name,
      email,
      passwordHash: hashPassword(password),
      role: 'admin',
      active: true,
    });
    console.log(`Created admin account for ${email}.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(err => {
  console.error('seed:admin failed:', err.message);
  process.exit(1);
});
