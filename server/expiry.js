// Xisaabinta dhicitaanka: xeerar go'an, AI kuma jiro.
const DAY = 86400000;
const EAT_OFFSET_MS = 3 * 3600000; // Africa/Mogadishu & Hargeisa (UTC+3)

// "2027-06-15" ama "2027-06" (bil kaliya = maalinta ugu dambeysa). Khalad => null.
function parseExpiry(text) {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(String(text || '').trim());
  if (!m) return null;
  const [y, mo] = [+m[1], +m[2]];
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const d = m[3] ? +m[3] : last;
  return d >= 1 && d <= last ? new Date(Date.UTC(y, mo - 1, d)) : null;
}

// Maalmaha haray, iyadoo "maanta" lagu xisaabinayo waqtiga Hargeysa (UTC+3).
function daysLeft(expiry, now = new Date()) {
  const today = Math.floor((now.getTime() + EAT_OFFSET_MS) / DAY);
  return Math.floor(expiry.getTime() / DAY) - today;
}

// 'expired', 7, 30, 60, 90 ama 'normal'
function level(days, thresholds = [7, 30, 60, 90]) {
  if (days < 0) return 'expired';
  return [...thresholds].sort((a, b) => a - b).find(t => days <= t) ?? 'normal';
}

// Coarse UI status bucket used for badges and filters.
function statusBucket(days) {
  if (days < 0) return 'expired';
  if (days <= 30) return 'urgent';
  if (days <= 90) return 'soon';
  return 'normal';
}

// Current date string (YYYY-MM-DD) in Africa/Mogadishu (UTC+3).
function mogadishuDateKey(now = new Date()) {
  return new Date(now.getTime() + EAT_OFFSET_MS).toISOString().slice(0, 10);
}

// Current hour (0..23) in Africa/Mogadishu (UTC+3).
function mogadishuHour(now = new Date()) {
  return new Date(now.getTime() + EAT_OFFSET_MS).getUTCHours();
}

// Format a UTC Date as YYYY-MM-DD.
function formatUtcDate(date) {
  return date instanceof Date ? date.toISOString().slice(0, 10) : String(date || '').slice(0, 10);
}

// Batch-yada u baahan dareen, kan ugu degdegsan ayaa hormara.
function report(batches, now = new Date(), thresholds = [7, 30, 60, 90]) {
  const items = batches
    .filter(b => b.quantity > 0 && (!b.status || b.status === 'active'))
    .map(b => {
      const days = daysLeft(b.expiryDate, now);
      return { ...b, days, level: level(days, thresholds), bucket: statusBucket(days) };
    })
    .filter(b => b.level !== 'normal')
    .sort((a, b) => a.days - b.days);
  return {
    items,
    valueAtRisk: items.reduce((s, b) => s + b.quantity * (b.purchasePrice || 0), 0),
    missingPrice: items.filter(b => b.purchasePrice == null).length,
  };
}

module.exports = {
  parseExpiry,
  daysLeft,
  level,
  statusBucket,
  mogadishuDateKey,
  mogadishuHour,
  formatUtcDate,
  report,
};
