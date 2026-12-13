// ============================================================
// Server-side plan enforcement helpers for API routes.
//
//   - consumeUsage()     metered limits (messages, AI replies): atomic
//                        check-and-increment in Postgres.
//   - assertUnderLimit() count limits (contacts, seats, automations)
//                        for service-role code paths that the database
//                        triggers deliberately don't police (public API).
//
// Failure policy: if the billing tables are missing (migration 071 not
// applied) or the database call errors, we FAIL OPEN and log — a
// billing glitch must never stop a customer's message going out.
// ============================================================

import { NextResponse } from 'next/server';
import { formatLimit, type PlanLimits } from '@/config/plans';
import { billingAdmin } from './admin-client';
import { ensurePlanCatalogue } from './catalogue';
import { getAccountUsage, getSubscription } from './entitlements';
import { effectiveLimits, isSubscriptionUsable } from './status';

export type UsageMetric = 'messages_sent' | 'ai_replies';

export interface UsageResult {
  allowed: boolean;
  reason?: 'limit_reached' | 'subscription_inactive';
  used?: number;
  limit?: number | null;
}

export class PlanLimitError extends Error {
  readonly status = 402 as const;
  readonly code: string;
  constructor(
    message: string,
    code: 'limit_reached' | 'subscription_inactive' = 'limit_reached'
  ) {
    super(message);
    this.name = 'PlanLimitError';
    this.code = code;
  }
}

const METRIC_LABEL: Record<UsageMetric, string> = {
  messages_sent: 'messages this month',
  ai_replies: 'built-in AI replies this month',
};

export function usageDeniedMessage(
  metric: UsageMetric,
  r: UsageResult
): string {
  if (r.reason === 'subscription_inactive') {
    return 'Your trial or subscription has ended. Open Billing to choose a plan.';
  }
  const limit =
    r.limit === undefined ? '' : ` of ${formatLimit(r.limit ?? null)}`;
  return `Plan limit reached: you have used all${limit} ${METRIC_LABEL[metric]}. Upgrade in Billing to continue.`;
}

export async function consumeUsage(
  accountId: string,
  metric: UsageMetric,
  amount = 1
): Promise<UsageResult> {
  if (amount <= 0) return { allowed: true };
  try {
    const admin = billingAdmin();
    await ensurePlanCatalogue(admin);
    const { data, error } = await admin.rpc('consume_account_usage', {
      p_account_id: accountId,
      p_metric: metric,
      p_amount: amount,
    });
    if (error) {
      console.error(
        '[billing] consume_account_usage failed (allowing):',
        error.message
      );
      return { allowed: true };
    }
    return (data as UsageResult) ?? { allowed: true };
  } catch (err) {
    console.error('[billing] consumeUsage threw (allowing):', err);
    return { allowed: true };
  }
}

export async function refundUsage(
  accountId: string,
  metric: UsageMetric,
  amount: number
): Promise<void> {
  if (amount <= 0) return;
  try {
    const { error } = await billingAdmin().rpc('refund_account_usage', {
      p_account_id: accountId,
      p_metric: metric,
      p_amount: amount,
    });
    if (error)
      console.error('[billing] refund_account_usage failed:', error.message);
  } catch (err) {
    console.error('[billing] refundUsage threw:', err);
  }
}

/** Throwing variant for routes that use a single try/catch. */
export async function requireUsage(
  accountId: string,
  metric: UsageMetric,
  amount = 1
): Promise<void> {
  const r = await consumeUsage(accountId, metric, amount);
  if (!r.allowed) {
    throw new PlanLimitError(
      usageDeniedMessage(metric, r),
      r.reason ?? 'limit_reached'
    );
  }
}

type CountKey = 'contacts' | 'seats' | 'automations' | 'broadcastsPerMonth';

const COUNT_LABEL: Record<CountKey, string> = {
  contacts: 'contacts',
  seats: 'team members',
  automations: 'automations',
  broadcastsPerMonth: 'broadcasts per month',
};

function currentCount(
  usage: Awaited<ReturnType<typeof getAccountUsage>>,
  key: CountKey
): number {
  switch (key) {
    case 'contacts':
      return usage.contacts;
    case 'seats':
      return usage.seats;
    case 'automations':
      return usage.automations;
    case 'broadcastsPerMonth':
      return usage.broadcastsThisMonth;
  }
}

/**
 * Throw PlanLimitError if adding `adding` more of `key` would exceed the
 * plan. `extra` lets the caller count things not yet in the table
 * (e.g. pending invitations toward seats).
 */
export async function assertUnderLimit(
  accountId: string,
  key: CountKey,
  opts: { adding?: number; extra?: number } = {}
): Promise<void> {
  const adding = opts.adding ?? 1;
  let sub;
  let usage;
  try {
    const admin = billingAdmin();
    await ensurePlanCatalogue(admin);
    [sub, usage] = await Promise.all([
      getSubscription(admin, accountId),
      getAccountUsage(admin, accountId),
    ]);
  } catch (err) {
    console.error('[billing] assertUnderLimit lookup failed (allowing):', err);
    return;
  }
  if (!sub) return; // not a SaaS-managed account (or migration missing)
  if (!isSubscriptionUsable(sub)) {
    throw new PlanLimitError(
      usageDeniedMessage('messages_sent', {
        allowed: false,
        reason: 'subscription_inactive',
      }),
      'subscription_inactive'
    );
  }
  const limits: PlanLimits = effectiveLimits(sub);
  const limit = limits[key];
  if (limit === null) return;
  const current = currentCount(usage, key) + (opts.extra ?? 0);
  if (current + adding > limit) {
    throw new PlanLimitError(
      `Plan limit reached: your plan allows ${formatLimit(limit)} ${COUNT_LABEL[key]}. Upgrade in Billing to add more.`
    );
  }
}

export function planLimitResponse(err: PlanLimitError): NextResponse {
  return NextResponse.json(
    { error: err.message, code: err.code },
    { status: err.status }
  );
}
