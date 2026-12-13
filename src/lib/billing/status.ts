// Pure helpers for subscription state — shared by API routes, the
// webhook handler, pages and tests. No I/O here.

import {
  PLANS,
  TRIAL_DAYS,
  getPlan,
  type PlanId,
  type PlanLimits,
} from '@/config/plans';

export type SubscriptionStatus =
  | 'trialing'
  | 'pending'
  | 'active'
  | 'halted'
  | 'cancelled'
  | 'expired'
  | 'paused';

export interface SubscriptionRow {
  account_id: string;
  plan: string;
  status: SubscriptionStatus;
  trial_ends_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  razorpay_subscription_id: string | null;
  razorpay_pending_subscription_id: string | null;
  razorpay_pending_plan: string | null;
  razorpay_customer_id: string | null;
  limits_override: Partial<PlanLimits> | null;
}

/** Mirrors the SQL function account_subscription_usable() (migration 071). */
export function isSubscriptionUsable(
  sub: Pick<
    SubscriptionRow,
    'status' | 'trial_ends_at' | 'current_period_end'
  > | null,
  now: Date = new Date()
): boolean {
  if (!sub) return true;
  switch (sub.status) {
    case 'active':
    case 'pending':
      return true;
    case 'trialing':
      return !sub.trial_ends_at || new Date(sub.trial_ends_at) > now;
    case 'cancelled':
      return !!sub.current_period_end && new Date(sub.current_period_end) > now;
    default:
      return false;
  }
}

export function trialDaysLeft(
  sub: Pick<SubscriptionRow, 'status' | 'trial_ends_at'> | null,
  now: Date = new Date()
): number | null {
  if (!sub || sub.status !== 'trialing' || !sub.trial_ends_at) return null;
  const ms = new Date(sub.trial_ends_at).getTime() - now.getTime();
  return Math.max(0, Math.ceil(ms / 86_400_000));
}

export function effectiveLimits(
  sub: Pick<SubscriptionRow, 'plan' | 'limits_override'> | null
): PlanLimits {
  const plan = getPlan(sub?.plan) ?? PLANS.pro;
  return { ...plan.limits, ...(sub?.limits_override ?? {}) };
}

/**
 * Map a Razorpay subscription status to ours.
 * Razorpay: created | authenticated | active | pending | halted |
 * cancelled | completed | expired | paused.
 */
export function mapRazorpayStatus(rzp: string): SubscriptionStatus | null {
  switch (rzp) {
    case 'active':
      return 'active';
    case 'authenticated':
      // Mandate set up, first charge not yet captured (e.g. a future
      // start date). Treat as active so the customer isn't locked out.
      return 'active';
    case 'pending':
      return 'pending';
    case 'halted':
      return 'halted';
    case 'cancelled':
      return 'cancelled';
    case 'completed':
    case 'expired':
      return 'expired';
    case 'paused':
      return 'paused';
    default:
      return null; // 'created' — checkout not finished; ignore
  }
}

export function defaultTrialEnd(from: Date = new Date()): string {
  return new Date(from.getTime() + TRIAL_DAYS * 86_400_000).toISOString();
}

export type { PlanId };
