// ============================================================
// Razorpay subscription webhook → account_subscriptions.
//
// Called by src/app/api/billing/webhook/route.ts AFTER the signature
// has been verified. Idempotent via billing_events (Razorpay retries
// deliveries and may send the same event more than once).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { isPlanId, type PlanId } from '@/config/plans';
import {
  cancelSubscription,
  planFromRazorpayPlanId,
  unixToIso,
  type RazorpaySubscription,
} from './razorpay';
import {
  mapRazorpayStatus,
  type SubscriptionRow,
  type SubscriptionStatus,
} from './status';

export interface RazorpayWebhookEvent {
  event: string;
  payload?: {
    subscription?: { entity?: RazorpaySubscription };
    payment?: { entity?: { id?: string; amount?: number; status?: string } };
  };
  created_at?: number;
}

export type WebhookOutcome =
  | { result: 'duplicate' }
  | { result: 'ignored'; reason: string }
  | {
      result: 'updated';
      accountId: string;
      status: SubscriptionStatus;
      plan: PlanId;
    };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Our status for a subscription event (event name wins over entity status). */
export function statusForEvent(
  event: string,
  entityStatus: string
): SubscriptionStatus | null {
  switch (event) {
    case 'subscription.activated':
    case 'subscription.charged':
    case 'subscription.resumed':
      return 'active';
    case 'subscription.authenticated':
      return 'active';
    case 'subscription.pending':
      return 'pending';
    case 'subscription.halted':
      return 'halted';
    case 'subscription.cancelled':
      return 'cancelled';
    case 'subscription.completed':
      return 'expired';
    case 'subscription.paused':
      return 'paused';
    case 'subscription.updated':
      return mapRazorpayStatus(entityStatus);
    default:
      return null;
  }
}

function notesOf(sub: RazorpaySubscription): Record<string, string> {
  return sub.notes && !Array.isArray(sub.notes) ? sub.notes : {};
}

export async function applyRazorpayEvent(
  admin: SupabaseClient,
  eventId: string,
  evt: RazorpayWebhookEvent
): Promise<WebhookOutcome> {
  const sub = evt.payload?.subscription?.entity;
  const notes = sub ? notesOf(sub) : {};
  const noteAccount = UUID_RE.test(notes.account_id ?? '')
    ? notes.account_id
    : null;

  // 1. Idempotency — record the event first; a unique violation means
  //    we've already processed it.
  const { error: logErr } = await admin.from('billing_events').insert({
    id: eventId,
    event: evt.event,
    account_id: noteAccount,
    razorpay_subscription_id: sub?.id ?? null,
    payload: evt as unknown as Record<string, unknown>,
  });
  if (logErr) {
    if ((logErr as { code?: string }).code === '23505')
      return { result: 'duplicate' };
    throw new Error(`billing_events insert failed: ${logErr.message}`);
  }

  if (!sub?.id) return { result: 'ignored', reason: 'no subscription entity' };
  const status = statusForEvent(evt.event, sub.status);
  if (!status)
    return { result: 'ignored', reason: `unhandled event ${evt.event}` };

  // 2. Find the account this subscription belongs to.
  let row: SubscriptionRow | null = null;
  const cols =
    'account_id, plan, status, trial_ends_at, current_period_start, current_period_end, cancel_at_period_end, razorpay_subscription_id, razorpay_pending_subscription_id, razorpay_pending_plan, razorpay_customer_id, limits_override';
  {
    const { data } = await admin
      .from('account_subscriptions')
      .select(cols)
      .or(
        `razorpay_subscription_id.eq.${sub.id},razorpay_pending_subscription_id.eq.${sub.id}`
      )
      .maybeSingle();
    row = (data as SubscriptionRow | null) ?? null;
  }
  if (!row && noteAccount) {
    const { data } = await admin
      .from('account_subscriptions')
      .select(cols)
      .eq('account_id', noteAccount)
      .maybeSingle();
    row = (data as SubscriptionRow | null) ?? null;
  }
  if (!row) return { result: 'ignored', reason: 'no matching account' };

  const isCurrent = row.razorpay_subscription_id === sub.id;
  const isPending = row.razorpay_pending_subscription_id === sub.id;
  const isFromNotes =
    !isCurrent && !isPending && noteAccount === row.account_id;

  const plan: PlanId =
    planFromRazorpayPlanId(sub.plan_id) ??
    (isPlanId(notes.plan) ? notes.plan : null) ??
    (isPlanId(row.razorpay_pending_plan) ? row.razorpay_pending_plan : null) ??
    (isPlanId(row.plan) ? row.plan : 'pro');

  const periods = {
    current_period_start: unixToIso(sub.current_start),
    current_period_end: unixToIso(sub.current_end),
  };

  // 3a. A new subscription (first purchase or plan change) became live →
  //     promote it and cancel the one it replaces.
  if ((isPending || isFromNotes) && status === 'active') {
    const previous = row.razorpay_subscription_id;
    const { error } = await admin
      .from('account_subscriptions')
      .update({
        plan,
        status: 'active',
        razorpay_subscription_id: sub.id,
        razorpay_pending_subscription_id: null,
        razorpay_pending_plan: null,
        razorpay_customer_id: sub.customer_id ?? row.razorpay_customer_id,
        cancel_at_period_end: false,
        ...periods,
      })
      .eq('account_id', row.account_id);
    if (error) throw new Error(`subscription promote failed: ${error.message}`);
    if (previous && previous !== sub.id) {
      try {
        await cancelSubscription(previous, false);
      } catch (err) {
        console.error(
          `[billing] could not cancel replaced subscription ${previous}:`,
          err
        );
      }
    }
    return {
      result: 'updated',
      accountId: row.account_id,
      status: 'active',
      plan,
    };
  }

  // 3b. Events for a replaced / abandoned subscription don't touch the
  //     account (e.g. the 'cancelled' we trigger ourselves above).
  if (!isCurrent)
    return { result: 'ignored', reason: 'not the current subscription' };

  // 3c. Lifecycle update of the current subscription.
  const update: Record<string, unknown> = { status, plan, ...periods };
  if (status === 'cancelled') {
    // Keep access until the paid period ends.
    update.current_period_end =
      periods.current_period_end ?? row.current_period_end;
    update.cancel_at_period_end = false;
  }
  if (status === 'active')
    update.cancel_at_period_end = row.cancel_at_period_end;
  const { error } = await admin
    .from('account_subscriptions')
    .update(update)
    .eq('account_id', row.account_id);
  if (error) throw new Error(`subscription update failed: ${error.message}`);
  return { result: 'updated', accountId: row.account_id, status, plan };
}
