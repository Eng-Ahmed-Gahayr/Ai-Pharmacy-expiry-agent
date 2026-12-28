// Xisaabinta dhicitaanka: xeerar go'an, AI kuma jiro.
const DAY = 86400000;

// "2027-06-15" ama "2027-06" (bil kaliya = maalinta ugu dambeysa). Khalad => null.
function parseExpiry(text) {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(text || '');
  if (!m) return null;
  const [y, mo] = [+m[1], +m[2]];
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const d = m[3] ? +m[3] : last;
  return d >= 1 && d <= last ? new Date(Date.UTC(y, mo - 1, d)) : null;
}

// Maalmaha haray, iyadoo "maanta" lagu xisaabinayo waqtiga Hargeysa (UTC+3).
function daysLeft(expiry, now = new Date()) {
  const today = Math.floor((now.getTime() + 3 * 3600000) / DAY);
  return Math.floor(expiry.getTime() / DAY) - today;
}

// 'expired', 7, 30, 60, 90 ama 'normal'
function level(days, thresholds = [7, 30, 60, 90]) {
  if (days < 0) return 'expired';
  return [...thresholds].sort((a, b) => a - b).find(t => days <= t) ?? 'normal';
}

// Batch-yada u baahan dareen, kan ugu degdegsan ayaa hormara.
function report(batches, now, thresholds) {
  const items = batches
    .filter(b => b.quantity > 0)
    .map(b => {
      const days = daysLeft(b.expiryDate, now);
      return { ...b, days, level: level(days, thresholds) };
    })
    .filter(b => b.level !== 'normal')
    .sort((a, b) => a.days - b.days);
  return {
    items,
    valueAtRisk: items.reduce((s, b) => s + b.quantity * (b.purchasePrice || 0), 0),
    missingPrice: items.filter(b => b.purchasePrice == null).length,
  };
}

module.exports = { parseExpiry, daysLeft, level, report };
