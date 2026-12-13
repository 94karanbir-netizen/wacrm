// Billing months are calendar months in India time (Asia/Kolkata,
// UTC+5:30, no DST) — matches billing_period_start() in migration 071.

const IST_OFFSET_MS = 330 * 60 * 1000;

/** 'YYYY-MM-01' for the current billing month. */
export function billingPeriodStart(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}

/** ISO timestamp of midnight IST on the first of the current month. */
export function billingPeriodStartIso(now: Date = new Date()): string {
  return new Date(`${billingPeriodStart(now)}T00:00:00+05:30`).toISOString();
}
