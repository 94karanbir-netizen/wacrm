import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isPlanId } from '@/config/plans';
import { billingAdmin } from '@/lib/billing/admin-client';
import { getSubscription } from '@/lib/billing/entitlements';
import {
  cancelSubscription,
  fetchSubscription,
  unixToIso,
  verifySubscriptionPaymentSignature,
} from '@/lib/billing/razorpay';
import { mapRazorpayStatus } from '@/lib/billing/status';

/**
 * POST /api/billing/verify  (admin+)
 * Body: { razorpay_payment_id, razorpay_subscription_id, razorpay_signature }
 *
 * Called by the browser right after Razorpay Checkout succeeds, so the
 * new plan shows immediately. The signature proves the response came
 * from Razorpay; we then re-read the subscription from Razorpay's API
 * before activating. The webhook remains the source of truth for every
 * later renewal / failure / cancellation.
 */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin');
    const body = await request.json().catch(() => null);
    const paymentId =
      typeof body?.razorpay_payment_id === 'string'
        ? body.razorpay_payment_id
        : '';
    const subscriptionId =
      typeof body?.razorpay_subscription_id === 'string'
        ? body.razorpay_subscription_id
        : '';
    const signature =
      typeof body?.razorpay_signature === 'string'
        ? body.razorpay_signature
        : '';
    if (!paymentId || !subscriptionId || !signature) {
      return NextResponse.json(
        { error: 'Missing payment details.' },
        { status: 400 }
      );
    }
    if (
      !verifySubscriptionPaymentSignature({
        paymentId,
        subscriptionId,
        signature,
      })
    ) {
      return NextResponse.json(
        { error: 'Payment signature did not verify.' },
        { status: 400 }
      );
    }

    const admin = billingAdmin();
    const row = await getSubscription(admin, accountId);
    // Already promoted by the webhook → nothing to do.
    if (row && row.razorpay_subscription_id === subscriptionId) {
      return NextResponse.json({
        success: true,
        plan: row.plan,
        status: row.status,
      });
    }
    if (!row || row.razorpay_pending_subscription_id !== subscriptionId) {
      return NextResponse.json(
        { error: 'This payment does not belong to your account.' },
        { status: 400 }
      );
    }

    const rzp = await fetchSubscription(subscriptionId);
    const status = mapRazorpayStatus(rzp.status);
    if (status !== 'active') {
      // Payment authorised but not yet active — the webhook will finish it.
      return NextResponse.json({ success: true, pending: true });
    }
    const plan = isPlanId(row.razorpay_pending_plan)
      ? row.razorpay_pending_plan
      : row.plan;
    const previous = row.razorpay_subscription_id;
    const { error } = await admin
      .from('account_subscriptions')
      .update({
        plan,
        status: 'active',
        razorpay_subscription_id: subscriptionId,
        razorpay_pending_subscription_id: null,
        razorpay_pending_plan: null,
        razorpay_customer_id: rzp.customer_id ?? row.razorpay_customer_id,
        cancel_at_period_end: false,
        current_period_start: unixToIso(rzp.current_start),
        current_period_end: unixToIso(rzp.current_end),
      })
      .eq('account_id', accountId);
    if (error) {
      console.error('[billing/verify] update failed:', error);
      return NextResponse.json(
        {
          error:
            'Payment received but the plan could not be updated yet. It will update shortly.',
        },
        { status: 500 }
      );
    }
    if (previous && previous !== subscriptionId) {
      cancelSubscription(previous, false).catch((err) =>
        console.error(
          `[billing/verify] could not cancel replaced subscription ${previous}:`,
          err
        )
      );
    }
    return NextResponse.json({ success: true, plan, status: 'active' });
  } catch (err) {
    return toErrorResponse(err);
  }
}
