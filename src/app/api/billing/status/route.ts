import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { getAccountEntitlements } from '@/lib/billing/entitlements';
import { razorpayConfigured } from '@/lib/billing/razorpay';

/**
 * GET /api/billing/status  (any member)
 *
 * The caller's plan, status, trial days left, limits and this month's
 * usage. Never returns Razorpay ids beyond whether a subscription exists.
 */
export async function GET() {
  try {
    const { accountId, role } = await getCurrentAccount();
    const ent = await getAccountEntitlements(accountId);
    const sub = ent.subscription;
    return NextResponse.json({
      plan: ent.plan.id,
      status: sub?.status ?? null,
      managed: !!sub,
      usable: ent.usable,
      trialDaysLeft: ent.trialDaysLeft,
      trialEndsAt: sub?.trial_ends_at ?? null,
      currentPeriodEnd: sub?.current_period_end ?? null,
      cancelAtPeriodEnd: sub?.cancel_at_period_end ?? false,
      hasSubscription: !!sub?.razorpay_subscription_id,
      pendingPlan: sub?.razorpay_pending_plan ?? null,
      limits: ent.limits,
      usage: ent.usage,
      periodStart: ent.periodStart,
      canManageBilling: role === 'owner' || role === 'admin',
      checkoutAvailable: razorpayConfigured(),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
