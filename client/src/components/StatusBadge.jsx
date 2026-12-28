import { XCircle, AlertTriangle, Clock, CheckCircle2, Ban, PackageCheck } from 'lucide-react';
import { SO } from '../so';

// Maps expiry level (number thresholds or string statuses) to color + icon + Somali word.
export function normalizeBucket(level) {
  if (level === 'expired') return 'expired';
  if (level === 'removed') return 'removed';
  if (level === 'finished') return 'finished';
  if (typeof level === 'number') {
    if (level <= 30) return 'urgent';
    if (level <= 90) return 'soon';
    return 'normal';
  }
  if (level === 'urgent' || level === 'soon' || level === 'normal') return level;
  return 'normal';
}

const STYLES = {
  expired: {
    className: 'bg-expired text-expired-text',
    Icon: XCircle,
    label: SO.status.expired,
  },
  urgent: {
    className: 'bg-urgent text-urgent-text',
    Icon: AlertTriangle,
    label: SO.status.urgent,
  },
  soon: {
    className: 'bg-soon text-soon-text',
    Icon: Clock,
    label: SO.status.soon,
  },
  normal: {
    className: 'bg-normal text-normal-text',
    Icon: CheckCircle2,
    label: SO.status.normal,
  },
  removed: {
    className: 'bg-slate-600 text-white',
    Icon: Ban,
    label: SO.status.removed,
  },
  finished: {
    className: 'bg-slate-500 text-white',
    Icon: PackageCheck,
    label: SO.status.finished,
  },
};

export default function StatusBadge({ level, days, compact = false }) {
  const bucket = normalizeBucket(level);
  const { className, Icon, label } = STYLES[bucket];
  const thresholdTag = typeof level === 'number' ? ` ≤${level}d` : '';
  const daysTag = typeof days === 'number'
    ? (days < 0 ? ` (${Math.abs(days)} ${SO.expiredDaysAgo})` : days === 0 ? ` (${SO.today})` : ` (${days} ${SO.daysLeftSuffix})`)
    : '';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-semibold ${compact ? 'px-2.5 py-0.5 text-xs' : 'px-3 py-1 text-sm'} ${className}`}
    >
      <Icon className={compact ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'} aria-hidden="true" />
      <span>{label}{thresholdTag}{daysTag}</span>
    </span>
  );
}
