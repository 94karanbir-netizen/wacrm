'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { CreditCard, Loader2 } from 'lucide-react';
import { BRAND } from '@/config/brand';
import {
  GST_RATE,
  LIMIT_LABELS,
  PLAN_IDS,
  PLANS,
  formatInr,
  formatLimit,
  type PlanId,
  type PlanLimits,
} from '@/config/plans';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface BillingStatus {
  plan: PlanId;
  status: string | null;
  managed: boolean;
  usable: boolean;
  trialDaysLeft: number | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  hasSubscription: boolean;
  pendingPlan: PlanId | null;
  limits: PlanLimits;
  usage: {
    seats: number;
    contacts: number;
    automations: number;
    broadcastsThisMonth: number;
    messagesThisMonth: number;
    aiRepliesThisMonth: number;
  };
  canManageBilling: boolean;
  checkoutAvailable: boolean;
}

// Minimal typing for the Razorpay Checkout global.
interface RazorpayHandlerResponse {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}
interface RazorpayInstance {
  open: () => void;
  on: (
    event: string,
    cb: (resp: { error?: { description?: string } }) => void
  ) => void;
}
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

function loadRazorpay(): Promise<RazorpayCtor> {
  return new Promise((resolve, reject) => {
    const w = window as unknown as { Razorpay?: RazorpayCtor };
    if (w.Razorpay) return resolve(w.Razorpay);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () =>
      w.Razorpay
        ? resolve(w.Razorpay)
        : reject(new Error('Razorpay failed to load'));
    script.onerror = () =>
      reject(new Error('Could not load Razorpay Checkout'));
    document.body.appendChild(script);
  });
}

const STATUS_LABEL: Record<string, string> = {
  trialing: 'Free trial',
  active: 'Active',
  pending: 'Payment retrying',
  halted: 'Payment failed',
  cancelled: 'Cancelled',
  expired: 'Expired',
  paused: 'Paused',
};

const USAGE_ROWS: {
  key: keyof PlanLimits;
  usage: keyof BillingStatus['usage'];
}[] = [
  { key: 'seats', usage: 'seats' },
  { key: 'contacts', usage: 'contacts' },
  { key: 'messagesPerMonth', usage: 'messagesThisMonth' },
  { key: 'broadcastsPerMonth', usage: 'broadcastsThisMonth' },
  { key: 'aiRepliesPerMonth', usage: 'aiRepliesThisMonth' },
  { key: 'automations', usage: 'automations' },
];

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export default function BillingPage() {
  return (
    <Suspense fallback={null}>
      <BillingPageInner />
    </Suspense>
  );
}

function BillingPageInner() {
  const searchParams = useSearchParams();
  const highlighted = searchParams.get('plan');
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyPlan, setBusyPlan] = useState<PlanId | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/billing/status');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not load billing');
      setStatus(data as BillingStatus);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not load billing'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const choosePlan = async (plan: PlanId) => {
    setBusyPlan(plan);
    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not start checkout');

      const Razorpay = await loadRazorpay();
      const rzp = new Razorpay({
        key: data.keyId,
        subscription_id: data.subscriptionId,
        name: BRAND.name,
        description: `${data.planName} plan — monthly`,
        image: BRAND.logoUrl.startsWith('http') ? BRAND.logoUrl : undefined,
        notes: { account: data.accountName },
        theme: { color: BRAND.primaryColor },
        handler: async (resp: RazorpayHandlerResponse) => {
          try {
            const v = await fetch('/api/billing/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(resp),
            });
            const vd = await v.json();
            if (!v.ok) throw new Error(vd.error ?? 'Could not confirm payment');
            toast.success(
              vd.pending
                ? 'Payment received — your plan will update in a moment.'
                : `You're on the ${data.planName} plan. Thank you!`
            );
          } catch (err) {
            toast.error(
              err instanceof Error ? err.message : 'Could not confirm payment'
            );
          } finally {
            void load();
          }
        },
        modal: { ondismiss: () => setBusyPlan(null) },
      });
      rzp.on('payment.failed', (resp) => {
        toast.error(resp.error?.description ?? 'Payment failed');
      });
      rzp.open();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not start checkout'
      );
    } finally {
      setBusyPlan(null);
    }
  };

  const cancel = async () => {
    if (
      !window.confirm(
        'Cancel your subscription at the end of the current billing period?'
      )
    )
      return;
    setCancelling(true);
    try {
      const res = await fetch('/api/billing/cancel', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not cancel');
      toast.success(
        'Your subscription will end at the close of this billing period.'
      );
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not cancel');
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="text-muted-foreground flex items-center justify-center py-16">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading billing…
      </div>
    );
  }
  if (!status) return null;

  const current = PLANS[status.plan] ?? PLANS.pro;
  const isPaid = status.status === 'active' || status.status === 'pending';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-foreground text-2xl font-bold tracking-tight">
          Billing
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Your plan, usage this month, and upgrades.
        </p>
      </div>

      {!status.managed && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
          Billing isn&apos;t set up for this account yet (run database migration
          071). Limits are not enforced.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CreditCard className="text-primary h-4 w-4" /> Current plan:{' '}
            {current.name}
          </CardTitle>
          <CardDescription>
            {STATUS_LABEL[status.status ?? ''] ?? '—'}
            {status.status === 'trialing' && status.trialDaysLeft !== null && (
              <>
                {' '}
                — {status.trialDaysLeft} day
                {status.trialDaysLeft === 1 ? '' : 's'} left (ends{' '}
                {fmtDate(status.trialEndsAt)})
              </>
            )}
            {isPaid && status.currentPeriodEnd && (
              <>
                {' '}
                — {status.cancelAtPeriodEnd ? 'ends' : 'renews'} on{' '}
                {fmtDate(status.currentPeriodEnd)}
              </>
            )}
            {status.status === 'cancelled' && status.currentPeriodEnd && (
              <> — access until {fmtDate(status.currentPeriodEnd)}</>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!status.usable && (
            <p className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm">
              Your trial or subscription has ended. Sending, adding contacts and
              AI replies are paused until you choose a plan below. Your data is
              safe.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {USAGE_ROWS.map(({ key, usage }) => {
              const used = status.usage[usage];
              const limit = status.limits[key];
              const pct = limit
                ? Math.min(100, Math.round((used / limit) * 100))
                : 0;
              return (
                <div key={key} className="border-border rounded-md border p-3">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">
                      {LIMIT_LABELS[key]}
                    </span>
                    <span className="font-medium">
                      {used.toLocaleString('en-IN')} / {formatLimit(limit)}
                    </span>
                  </div>
                  <div className="bg-muted mt-2 h-1.5 rounded-full">
                    <div
                      className={
                        'h-1.5 rounded-full ' +
                        (pct >= 90 ? 'bg-red-500' : 'bg-primary')
                      }
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {status.hasSubscription &&
            isPaid &&
            !status.cancelAtPeriodEnd &&
            status.canManageBilling && (
              <Button variant="outline" onClick={cancel} disabled={cancelling}>
                {cancelling && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Cancel subscription
              </Button>
            )}
        </CardContent>
      </Card>

      <div>
        <h2 className="text-foreground text-lg font-semibold">
          {isPaid ? 'Change plan' : 'Choose a plan'}
        </h2>
        <p className="text-muted-foreground text-sm">
          Prices exclude {Math.round(GST_RATE * 100)}% GST. Plan changes start a
          new monthly subscription; the old one is cancelled automatically once
          the new payment succeeds.
        </p>
        {!status.canManageBilling && (
          <p className="text-muted-foreground mt-2 text-sm">
            Only the account owner or an admin can change the plan.
          </p>
        )}
        {!status.checkoutAvailable && (
          <p className="mt-2 text-sm text-amber-600">
            Online payment isn&apos;t configured yet (Razorpay keys missing).
          </p>
        )}
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {PLAN_IDS.map((id) => {
            const plan = PLANS[id];
            const isCurrentPaid = isPaid && status.plan === id;
            return (
              <Card
                key={id}
                className={
                  highlighted === id || plan.popular
                    ? 'border-primary'
                    : undefined
                }
              >
                <CardHeader>
                  <CardTitle className="text-base">{plan.name}</CardTitle>
                  <CardDescription>{plan.description}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p>
                    <span className="text-2xl font-bold">
                      {formatInr(plan.priceInr)}
                    </span>
                    <span className="text-muted-foreground text-sm">
                      {' '}
                      / month + GST
                    </span>
                  </p>
                  <ul className="text-muted-foreground space-y-1 text-sm">
                    <li>{formatLimit(plan.limits.seats)} team members</li>
                    <li>{formatLimit(plan.limits.contacts)} contacts</li>
                    <li>
                      {formatLimit(plan.limits.messagesPerMonth)} messages /
                      month
                    </li>
                    <li>
                      {formatLimit(plan.limits.aiRepliesPerMonth)} built-in AI
                      replies / month
                    </li>
                    <li>{formatLimit(plan.limits.automations)} automations</li>
                  </ul>
                  <Button
                    className="w-full"
                    disabled={
                      isCurrentPaid ||
                      !status.canManageBilling ||
                      !status.checkoutAvailable ||
                      busyPlan !== null
                    }
                    onClick={() => choosePlan(id)}
                  >
                    {busyPlan === id && (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    {isCurrentPaid
                      ? 'Current plan'
                      : isPaid
                        ? `Switch to ${plan.name}`
                        : `Subscribe to ${plan.name}`}
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      <p className="text-muted-foreground text-xs">
        Need help with billing? Email{' '}
        <a className="underline" href={`mailto:${BRAND.supportEmail}`}>
          {BRAND.supportEmail}
        </a>
        .
      </p>
    </div>
  );
}
