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

const ACTION_REMOVE_TEXT = 'Ka saar, farmasiiste ha hubiyo';
const ACTION_DECIDE_TEXT = "Farmasiistuhu ha go'aamiyo: iibi hore ama celi";

function expiryRecommendation(days) {
  if (days <= 7) return ACTION_REMOVE_TEXT;
  if (days <= 90) return ACTION_DECIDE_TEXT;
  return '';
}

// Deterministic daily priority ranking ("Maxaan maanta qabtaa?").
// Expired and <= 7 day stock is ALWAYS assigned action='remove' and NEVER suggested for sale.
function rankDailyPriorities(batches, now = new Date()) {
  const ranked = batches
    .filter(b => b.quantity > 0 && (!b.status || b.status === 'active'))
    .map(b => {
      const days = typeof b.days === 'number' ? b.days : daysLeft(b.expiryDate, now);
      const value = b.purchasePrice != null ? Number((b.quantity * b.purchasePrice).toFixed(2)) : 0;
      const missingPrice = b.purchasePrice == null;

      let tier;
      let action;
      let recommendation;
      if (days < 0) {
        tier = 0;
        action = 'remove'; // NEVER suggest expired stock for sale!
        recommendation = ACTION_REMOVE_TEXT;
      } else if (days <= 7) {
        tier = 1;
        action = 'remove'; // NEVER suggest <= 7 days stock for sale!
        recommendation = ACTION_REMOVE_TEXT;
      } else if (days <= 30) {
        tier = 2;
        action = 'pharmacist_decide';
        recommendation = ACTION_DECIDE_TEXT;
      } else if (days <= 90) {
        tier = 3;
        action = 'pharmacist_decide';
        recommendation = ACTION_DECIDE_TEXT;
      } else {
        return null;
      }

      return { ...b, days, value, missingPrice, tier, action, recommendation };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (b.value !== a.value) return b.value - a.value;
      return a.days - b.days;
    });

  return {
    items: ranked,
    counts: {
      remove: ranked.filter(i => i.action === 'remove').length,
      pharmacist_decide: ranked.filter(i => i.action === 'pharmacist_decide').length,
      contact_supplier: 0,
      sell_first: 0,
    },
    totalValue: Number(ranked.reduce((s, i) => s + i.value, 0).toFixed(2)),
    missingPrice: ranked.filter(i => i.missingPrice).length,
  };
}

module.exports = {
  ACTION_REMOVE_TEXT,
  ACTION_DECIDE_TEXT,
  expiryRecommendation,
  parseExpiry,
  daysLeft,
  level,
  statusBucket,
  mogadishuDateKey,
  mogadishuHour,
  formatUtcDate,
  report,
  rankDailyPriorities,
};
