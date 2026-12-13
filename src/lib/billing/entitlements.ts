// Server-only: an account's plan, limits, status and current usage.

import type { SupabaseClient } from '@supabase/supabase-js';
import { PLANS, getPlan, type Plan, type PlanLimits } from '@/config/plans';
import { billingAdmin } from './admin-client';
import { ensurePlanCatalogue } from './catalogue';
import { billingPeriodStart, billingPeriodStartIso } from './period';
import {
  effectiveLimits,
  isSubscriptionUsable,
  trialDaysLeft,
  type SubscriptionRow,
} from './status';

export interface AccountUsage {
  seats: number;
  contacts: number;
  automations: number;
  broadcastsThisMonth: number;
  messagesThisMonth: number;
  aiRepliesThisMonth: number;
}

export interface AccountEntitlements {
  subscription: SubscriptionRow | null;
  plan: Plan;
  limits: PlanLimits;
  usable: boolean;
  trialDaysLeft: number | null;
  usage: AccountUsage;
  periodStart: string;
}

const SUB_COLUMNS =
  'account_id, plan, status, trial_ends_at, current_period_start, current_period_end, cancel_at_period_end, razorpay_subscription_id, razorpay_pending_subscription_id, razorpay_pending_plan, razorpay_customer_id, limits_override';

export async function getSubscription(
  db: SupabaseClient,
  accountId: string
): Promise<SubscriptionRow | null> {
  const { data, error } = await db
    .from('account_subscriptions')
    .select(SUB_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) {
    // Most likely: migration 071 not applied yet. Don't take the app down.
    console.error('[billing] subscription lookup failed:', error.message);
    return null;
  }
  return (data as SubscriptionRow | null) ?? null;
}

async function countRows(
  db: SupabaseClient,
  table: string,
  accountId: string,
  sinceIso?: string
): Promise<number> {
  let q = db
    .from(table)
    .select('*', { count: 'exact', head: true })
    .eq('account_id', accountId);
  if (sinceIso) q = q.gte('created_at', sinceIso);
  const { count, error } = await q;
  if (error) {
    console.error(`[billing] count ${table} failed:`, error.message);
    return 0;
  }
  return count ?? 0;
}

export async function getAccountUsage(
  db: SupabaseClient,
  accountId: string
): Promise<AccountUsage> {
  const period = billingPeriodStart();
  const [seats, contacts, automations, broadcastsThisMonth, usageRow] =
    await Promise.all([
      countRows(db, 'profiles', accountId),
      countRows(db, 'contacts', accountId),
      countRows(db, 'automations', accountId),
      countRows(db, 'broadcasts', accountId, billingPeriodStartIso()),
      db
        .from('account_usage')
        .select('messages_sent, ai_replies')
        .eq('account_id', accountId)
        .eq('period_start', period)
        .maybeSingle(),
    ]);
  const row =
    (usageRow.data as { messages_sent: number; ai_replies: number } | null) ??
    null;
  return {
    seats,
    contacts,
    automations,
    broadcastsThisMonth,
    messagesThisMonth: row?.messages_sent ?? 0,
    aiRepliesThisMonth: row?.ai_replies ?? 0,
  };
}

/**
 * Full entitlement picture for one account. Uses the service-role
 * client — callers MUST have already established that the caller may
 * see this account (e.g. via requireRole / getCurrentAccount).
 */
export async function getAccountEntitlements(
  accountId: string
): Promise<AccountEntitlements> {
  const admin = billingAdmin();
  await ensurePlanCatalogue(admin);
  const [subscription, usage] = await Promise.all([
    getSubscription(admin, accountId),
    getAccountUsage(admin, accountId),
  ]);
  return {
    subscription,
    plan: getPlan(subscription?.plan) ?? PLANS.pro,
    limits: effectiveLimits(subscription),
    usable: isSubscriptionUsable(subscription),
    trialDaysLeft: trialDaysLeft(subscription),
    usage,
    periodStart: billingPeriodStart(),
  };
}
