import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { billingAdmin } from '@/lib/billing/admin-client';
import { getSubscription } from '@/lib/billing/entitlements';
import {
  cancelSubscription,
  RazorpayApiError,
  unixToIso,
} from '@/lib/billing/razorpay';

/**
 * POST /api/billing/cancel  (owner only)
 *
 * Cancels the paid subscription at the end of the current billing
 * period. The account keeps access until then; the webhook flips the
 * status to 'cancelled' when Razorpay ends it.
 */
export async function POST() {
  try {
    const { accountId } = await requireRole('owner');
    const admin = billingAdmin();
    const row = await getSubscription(admin, accountId);
    if (!row?.razorpay_subscription_id) {
      return NextResponse.json(
        { error: 'There is no paid subscription to cancel.' },
        { status: 400 }
      );
    }
    const rzp = await cancelSubscription(row.razorpay_subscription_id, true);
    const { error } = await admin
      .from('account_subscriptions')
      .update({
        cancel_at_period_end: true,
        current_period_end:
          unixToIso(rzp.current_end) ?? row.current_period_end,
      })
      .eq('account_id', accountId);
    if (error) console.error('[billing/cancel] update failed:', error);
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof RazorpayApiError) {
      return NextResponse.json(
        { error: `Payment provider error: ${err.message}` },
        { status: 502 }
      );
    }
    return toErrorResponse(err);
  }
}
