import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLANS, PLAN_IDS, TRIAL_DAYS, TRIAL_PLAN } from '@/config/plans';
import { brandText } from '@/config/brand';
import {
  verifySubscriptionPaymentSignature,
  verifyWebhookSignature,
} from './razorpay';
import {
  isSubscriptionUsable,
  mapRazorpayStatus,
  trialDaysLeft,
  effectiveLimits,
} from './status';
import { statusForEvent } from './webhook';
import { billingPeriodStart, billingPeriodStartIso } from './period';

const MIGRATION = readFileSync(
  join(process.cwd(), 'supabase/migrations/071_saas_plans_billing.sql'),
  'utf8'
);

describe('Razorpay signatures', () => {
  it('accepts a webhook signed with the secret and rejects anything else', () => {
    const body = JSON.stringify({ event: 'subscription.charged' });
    const sig = createHmac('sha256', 'whsec').update(body).digest('hex');
    expect(verifyWebhookSignature(body, sig, 'whsec')).toBe(true);
    expect(verifyWebhookSignature(body + ' ', sig, 'whsec')).toBe(false);
    expect(verifyWebhookSignature(body, sig, 'other')).toBe(false);
    expect(verifyWebhookSignature(body, null, 'whsec')).toBe(false);
    expect(verifyWebhookSignature(body, sig, '')).toBe(false);
  });

  it('verifies the checkout payment|subscription signature', () => {
    const sig = createHmac('sha256', 'keysecret')
      .update('pay_1|sub_1')
      .digest('hex');
    expect(
      verifySubscriptionPaymentSignature({
        paymentId: 'pay_1',
        subscriptionId: 'sub_1',
        signature: sig,
        secret: 'keysecret',
      })
    ).toBe(true);
    expect(
      verifySubscriptionPaymentSignature({
        paymentId: 'pay_2',
        subscriptionId: 'sub_1',
        signature: sig,
        secret: 'keysecret',
      })
    ).toBe(false);
  });
});

describe('subscription status', () => {
  const now = new Date('2026-12-14T00:00:00Z');
  it('maps Razorpay statuses', () => {
    expect(mapRazorpayStatus('active')).toBe('active');
    expect(mapRazorpayStatus('halted')).toBe('halted');
    expect(mapRazorpayStatus('completed')).toBe('expired');
    expect(mapRazorpayStatus('created')).toBeNull();
  });
  it('maps webhook events', () => {
    expect(statusForEvent('subscription.charged', 'active')).toBe('active');
    expect(statusForEvent('subscription.pending', 'pending')).toBe('pending');
    expect(statusForEvent('subscription.cancelled', 'cancelled')).toBe(
      'cancelled'
    );
    expect(statusForEvent('payment.captured', '')).toBeNull();
  });
  it('decides whether an account is usable', () => {
    expect(isSubscriptionUsable(null, now)).toBe(true);
    expect(
      isSubscriptionUsable(
        { status: 'active', trial_ends_at: null, current_period_end: null },
        now
      )
    ).toBe(true);
    expect(
      isSubscriptionUsable(
        {
          status: 'trialing',
          trial_ends_at: '2026-12-20T00:00:00Z',
          current_period_end: null,
        },
        now
      )
    ).toBe(true);
    expect(
      isSubscriptionUsable(
        {
          status: 'trialing',
          trial_ends_at: '2026-12-01T00:00:00Z',
          current_period_end: null,
        },
        now
      )
    ).toBe(false);
    expect(
      isSubscriptionUsable(
        {
          status: 'cancelled',
          trial_ends_at: null,
          current_period_end: '2026-12-31T00:00:00Z',
        },
        now
      )
    ).toBe(true);
    expect(
      isSubscriptionUsable(
        { status: 'halted', trial_ends_at: null, current_period_end: null },
        now
      )
    ).toBe(false);
  });
  it('counts trial days left', () => {
    expect(
      trialDaysLeft(
        { status: 'trialing', trial_ends_at: '2026-12-15T12:00:00Z' },
        now
      )
    ).toBe(2);
    expect(
      trialDaysLeft(
        { status: 'active', trial_ends_at: '2026-12-15T12:00:00Z' },
        now
      )
    ).toBeNull();
  });
  it('overlays per-account overrides on plan limits', () => {
    const l = effectiveLimits({
      plan: 'basic',
      limits_override: { contacts: 9 },
    });
    expect(l.contacts).toBe(9);
    expect(l.seats).toBe(PLANS.basic.limits.seats);
  });
});

describe('billing period (India time)', () => {
  it('rolls over at midnight IST, not UTC', () => {
    // 30 Nov 19:00 UTC = 1 Dec 00:30 IST
    expect(billingPeriodStart(new Date('2026-11-30T19:00:00Z'))).toBe(
      '2026-12-01'
    );
    expect(billingPeriodStart(new Date('2026-11-30T18:00:00Z'))).toBe(
      '2026-11-01'
    );
    expect(billingPeriodStartIso(new Date('2026-12-14T00:00:00Z'))).toBe(
      '2026-11-30T18:30:00.000Z'
    );
  });
});

describe('migration 071 stays in sync with src/config/plans.ts', () => {
  it('uses the same trial plan and length', () => {
    expect(MIGRATION).toContain(
      `VALUES (NEW.id, '${TRIAL_PLAN}', 'trialing', NOW() + INTERVAL '${TRIAL_DAYS} days')`
    );
  });
  it('seeds the same prices and limits', () => {
    for (const id of PLAN_IDS) {
      const plan = PLANS[id];
      const re = new RegExp(`\\('${id}', '${plan.name}', (\\d+), '([^']+)'\\)`);
      const m = MIGRATION.match(re);
      expect(m, `seed row for ${id}`).not.toBeNull();
      expect(Number(m![1])).toBe(plan.priceInr);
      expect(JSON.parse(m![2])).toEqual(plan.limits);
    }
  });
});

describe('branding', () => {
  it('replaces the upstream product name in UI copy', () => {
    expect(brandText('Join Acme on wacrm using this link')).toBe(
      'Join Acme on YourBrand using this link'
    );
  });
});
