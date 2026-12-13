// ============================================================
// Minimal Razorpay REST client for Subscriptions (no SDK dependency).
// Docs: https://razorpay.com/docs/api/payments/subscriptions/
//
// Test mode only for the MVP: use rzp_test_ keys. Switching to live is
// just swapping the env vars once your business KYC is approved.
// ============================================================

import { createHmac, timingSafeEqual } from 'node:crypto';
import { PLANS, type PlanId } from '@/config/plans';

const API = 'https://api.razorpay.com/v1';

export class RazorpayConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RazorpayConfigError';
  }
}

export class RazorpayApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'RazorpayApiError';
    this.status = status;
  }
}

export function razorpayKeyId(): string {
  const id = process.env.RAZORPAY_KEY_ID;
  if (!id) throw new RazorpayConfigError('RAZORPAY_KEY_ID is not set');
  return id;
}

function keySecret(): string {
  const s = process.env.RAZORPAY_KEY_SECRET;
  if (!s) throw new RazorpayConfigError('RAZORPAY_KEY_SECRET is not set');
  return s;
}

export function razorpayConfigured(): boolean {
  return !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

/** Razorpay plan_id for one of our plans, from RAZORPAY_PLAN_ID_* env. */
export function razorpayPlanId(plan: PlanId): string {
  const env = PLANS[plan].razorpayPlanEnv;
  const id = process.env[env];
  if (!id) throw new RazorpayConfigError(`${env} is not set`);
  return id;
}

/** Reverse lookup: which of our plans does a Razorpay plan_id belong to? */
export function planFromRazorpayPlanId(
  planId: string | null | undefined
): PlanId | null {
  if (!planId) return null;
  for (const p of Object.values(PLANS)) {
    if (process.env[p.razorpayPlanEnv] === planId) return p.id;
  }
  return null;
}

async function call<T>(
  path: string,
  init: { method: string; body?: unknown }
): Promise<T> {
  const auth = Buffer.from(`${razorpayKeyId()}:${keySecret()}`).toString(
    'base64'
  );
  const res = await fetch(`${API}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const desc =
      (json as { error?: { description?: string } } | null)?.error
        ?.description ?? `Razorpay request failed (${res.status})`;
    throw new RazorpayApiError(desc, res.status);
  }
  return json as T;
}

export interface RazorpaySubscription {
  id: string;
  plan_id: string;
  status: string;
  customer_id?: string | null;
  current_start?: number | null;
  current_end?: number | null;
  charge_at?: number | null;
  short_url?: string;
  notes?: Record<string, string> | [];
}

export function createSubscription(args: {
  plan: PlanId;
  accountId: string;
  /** Billing cycles to authorise. 120 = ten years of monthly billing. */
  totalCount?: number;
  customerEmail?: string;
}): Promise<RazorpaySubscription> {
  return call<RazorpaySubscription>('/subscriptions', {
    method: 'POST',
    body: {
      plan_id: razorpayPlanId(args.plan),
      total_count: args.totalCount ?? 120,
      quantity: 1,
      customer_notify: 1,
      notes: {
        account_id: args.accountId,
        plan: args.plan,
        ...(args.customerEmail ? { email: args.customerEmail } : {}),
      },
    },
  });
}

export function cancelSubscription(
  subscriptionId: string,
  atCycleEnd: boolean
): Promise<RazorpaySubscription> {
  return call<RazorpaySubscription>(
    `/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
    {
      method: 'POST',
      body: { cancel_at_cycle_end: atCycleEnd ? 1 : 0 },
    }
  );
}

export function fetchSubscription(
  subscriptionId: string
): Promise<RazorpaySubscription> {
  return call<RazorpaySubscription>(
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    {
      method: 'GET',
    }
  );
}

function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Verify the X-Razorpay-Signature header on a webhook: HMAC-SHA256 of
 * the RAW request body with the webhook secret (set when you create the
 * webhook in the Razorpay dashboard).
 */
export function verifyWebhookSignature(
  rawBody: string,
  signature: string | null,
  secret: string
): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeEqualHex(expected, signature);
}

/**
 * Verify the checkout handler response for a subscription payment:
 * HMAC-SHA256(payment_id + "|" + subscription_id) with the key secret.
 */
export function verifySubscriptionPaymentSignature(args: {
  paymentId: string;
  subscriptionId: string;
  signature: string;
  secret?: string;
}): boolean {
  const secret = args.secret ?? process.env.RAZORPAY_KEY_SECRET ?? '';
  if (!secret || !args.signature) return false;
  const expected = createHmac('sha256', secret)
    .update(`${args.paymentId}|${args.subscriptionId}`)
    .digest('hex');
  return safeEqualHex(expected, args.signature);
}

export function unixToIso(sec: number | null | undefined): string | null {
  return typeof sec === 'number' && sec > 0
    ? new Date(sec * 1000).toISOString()
    : null;
}
