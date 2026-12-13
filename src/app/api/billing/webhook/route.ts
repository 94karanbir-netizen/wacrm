import { NextResponse } from 'next/server';
import { billingAdmin } from '@/lib/billing/admin-client';
import { verifyWebhookSignature } from '@/lib/billing/razorpay';
import {
  applyRazorpayEvent,
  type RazorpayWebhookEvent,
} from '@/lib/billing/webhook';

/**
 * POST /api/billing/webhook  (public — Razorpay calls this)
 *
 * Set this URL in Razorpay Dashboard → Settings → Webhooks:
 *   https://<your-domain>/api/billing/webhook
 * with the same secret as RAZORPAY_WEBHOOK_SECRET, and tick the
 * subscription.* events (see MVP-SETUP.md).
 *
 * The signature (X-Razorpay-Signature) is an HMAC-SHA256 of the RAW
 * body, so we read text() — never json() — before verifying.
 */
export async function POST(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET ?? '';
  if (!secret) {
    console.error(
      '[billing/webhook] RAZORPAY_WEBHOOK_SECRET is not set — rejecting'
    );
    return NextResponse.json(
      { error: 'Webhook not configured' },
      { status: 503 }
    );
  }

  const raw = await request.text();
  const signature = request.headers.get('x-razorpay-signature');
  if (!verifyWebhookSignature(raw, signature, secret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let evt: RazorpayWebhookEvent;
  try {
    evt = JSON.parse(raw) as RazorpayWebhookEvent;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!evt?.event)
    return NextResponse.json({ error: 'Missing event' }, { status: 400 });

  // Razorpay sends a unique id per event; fall back to a body hash-free
  // composite for older deliveries without the header.
  const eventId =
    request.headers.get('x-razorpay-event-id') ??
    `${evt.event}:${evt.payload?.subscription?.entity?.id ?? 'none'}:${evt.created_at ?? Date.now()}`;

  try {
    const outcome = await applyRazorpayEvent(billingAdmin(), eventId, evt);
    if (outcome.result === 'ignored') {
      console.info(`[billing/webhook] ${evt.event} ignored: ${outcome.reason}`);
    }
    return NextResponse.json({ ok: true, result: outcome.result });
  } catch (err) {
    // 500 → Razorpay retries later. The event row may already be logged;
    // a retry would then be treated as a duplicate, so remove it.
    console.error('[billing/webhook] processing failed:', err);
    try {
      await billingAdmin().from('billing_events').delete().eq('id', eventId);
    } catch {
      /* best effort */
    }
    return NextResponse.json({ error: 'Processing failed' }, { status: 500 });
  }
}
