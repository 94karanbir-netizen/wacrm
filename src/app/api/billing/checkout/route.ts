import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { isPlanId, PLANS } from '@/config/plans';
import { BRAND } from '@/config/brand';
import { billingAdmin } from '@/lib/billing/admin-client';
import { getSubscription } from '@/lib/billing/entitlements';
import {
  createSubscription,
  razorpayKeyId,
  RazorpayApiError,
  RazorpayConfigError,
} from '@/lib/billing/razorpay';

/**
 * POST /api/billing/checkout  (admin+)
 * Body: { plan: 'basic' | 'pro' | 'business' }
 *
 * Creates a Razorpay subscription for the plan and returns what the
 * browser needs to open Razorpay Checkout. Nothing changes on the
 * account until Razorpay confirms payment (verify route / webhook).
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId, account } = await requireRole('admin');

    const limit = checkRateLimit(
      `billing-checkout:${userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => null);
    const plan = body?.plan;
    if (!isPlanId(plan)) {
      return NextResponse.json(
        { error: 'Choose a valid plan.' },
        { status: 400 }
      );
    }

    const admin = billingAdmin();
    const current = await getSubscription(admin, accountId);
    if (!current) {
      return NextResponse.json(
        {
          error:
            'Billing is not set up for this account yet (database migration 071 missing).',
        },
        { status: 409 }
      );
    }
    if (
      current.status === 'active' &&
      current.plan === plan &&
      current.razorpay_subscription_id
    ) {
      return NextResponse.json(
        { error: `You are already on the ${PLANS[plan].name} plan.` },
        { status: 400 }
      );
    }

    const rzpSub = await createSubscription({ plan, accountId });

    const { error } = await admin
      .from('account_subscriptions')
      .update({
        razorpay_pending_subscription_id: rzpSub.id,
        razorpay_pending_plan: plan,
      })
      .eq('account_id', accountId);
    if (error) {
      console.error(
        '[billing/checkout] could not record pending subscription:',
        error
      );
      return NextResponse.json(
        { error: 'Could not start checkout.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      keyId: razorpayKeyId(),
      subscriptionId: rzpSub.id,
      plan,
      planName: PLANS[plan].name,
      brandName: BRAND.name,
      accountName: account.name,
    });
  } catch (err) {
    if (err instanceof RazorpayConfigError) {
      console.error('[billing/checkout] config:', err.message);
      return NextResponse.json(
        {
          error:
            'Online payments are not configured yet. Please contact support.',
        },
        { status: 503 }
      );
    }
    if (err instanceof RazorpayApiError) {
      console.error('[billing/checkout] razorpay:', err.status, err.message);
      return NextResponse.json(
        { error: `Payment provider error: ${err.message}` },
        { status: 502 }
      );
    }
    return toErrorResponse(err);
  }
}
