import type { Metadata } from 'next';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { BRAND } from '@/config/brand';
import {
  GST_RATE,
  LIMIT_LABELS,
  PLAN_IDS,
  PLANS,
  TRIAL_DAYS,
  formatInr,
  formatLimit,
  type PlanLimits,
} from '@/config/plans';
import { BrandLogo } from '@/components/brand/brand-logo';

export const metadata: Metadata = {
  title: 'Pricing',
  description: `${BRAND.name} plans and pricing`,
};

const LIMIT_ORDER: (keyof PlanLimits)[] = [
  'seats',
  'contacts',
  'messagesPerMonth',
  'broadcastsPerMonth',
  'aiRepliesPerMonth',
  'automations',
  'wabaNumbers',
];

/**
 * Public pricing page. Prices and limits come from src/config/plans.ts.
 * "Start free trial" → sign-up (every new account gets a TRIAL_DAYS trial);
 * signed-in users go straight to Billing to pay.
 */
export default function PricingPage() {
  return (
    <div className="bg-background text-foreground min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5">
        <Link href="/" className="flex items-center gap-2">
          <BrandLogo size={32} />
          <span className="text-lg font-semibold">{BRAND.name}</span>
        </Link>
        <nav className="flex items-center gap-3 text-sm">
          <Link
            href="/login"
            className="text-muted-foreground hover:text-foreground"
          >
            Sign in
          </Link>
          <Link
            href="/signup"
            className="bg-primary text-primary-foreground rounded-md px-3 py-2 font-medium hover:opacity-90"
          >
            Start free trial
          </Link>
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-16">
        <section className="py-10 text-center">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Simple monthly pricing
          </h1>
          <p className="text-muted-foreground mx-auto mt-3 max-w-2xl">
            {BRAND.tagline}
          </p>
          <p className="text-muted-foreground mt-2 text-sm">
            {TRIAL_DAYS}-day free trial on every new account. No card needed to
            start.
          </p>
        </section>

        <section className="grid gap-6 md:grid-cols-3">
          {PLAN_IDS.map((id) => {
            const plan = PLANS[id];
            return (
              <div
                key={id}
                className={
                  'bg-card relative flex flex-col rounded-xl border p-6 ' +
                  (plan.popular ? 'border-primary shadow-lg' : 'border-border')
                }
              >
                {plan.popular && (
                  <span className="bg-primary text-primary-foreground absolute -top-3 left-6 rounded-full px-3 py-0.5 text-xs font-medium">
                    Most popular
                  </span>
                )}
                <h2 className="text-xl font-semibold">{plan.name}</h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  {plan.description}
                </p>
                <p className="mt-5">
                  <span className="text-3xl font-bold">
                    {formatInr(plan.priceInr)}
                  </span>
                  <span className="text-muted-foreground text-sm">
                    {' '}
                    / month + GST
                  </span>
                </p>
                <p className="text-muted-foreground text-xs">
                  {formatInr(Math.round(plan.priceInr * (1 + GST_RATE)))} incl.{' '}
                  {Math.round(GST_RATE * 100)}% GST
                </p>

                <ul className="mt-5 space-y-2 text-sm">
                  {plan.highlights.map((h) => (
                    <li key={h} className="flex items-start gap-2">
                      <Check className="text-primary mt-0.5 h-4 w-4 shrink-0" />
                      {h}
                    </li>
                  ))}
                </ul>

                <dl className="border-border mt-5 space-y-1 border-t pt-4 text-sm">
                  {LIMIT_ORDER.map((k) => (
                    <div key={k} className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">
                        {LIMIT_LABELS[k]}
                      </dt>
                      <dd className="font-medium">
                        {formatLimit(plan.limits[k])}
                      </dd>
                    </div>
                  ))}
                </dl>

                <div className="mt-6 flex-1" />
                <Link
                  href={`/signup?plan=${id}`}
                  className={
                    'block rounded-md px-4 py-2 text-center text-sm font-medium ' +
                    (plan.popular
                      ? 'bg-primary text-primary-foreground hover:opacity-90'
                      : 'border-border hover:bg-muted border')
                  }
                >
                  Start {TRIAL_DAYS}-day free trial
                </Link>
                <Link
                  href={`/billing?plan=${id}`}
                  className="text-muted-foreground hover:text-foreground mt-2 block text-center text-xs"
                >
                  Already a customer? Choose {plan.name}
                </Link>
              </div>
            );
          })}
        </section>

        <section className="text-muted-foreground mx-auto mt-12 max-w-3xl space-y-2 text-sm">
          <p>
            WhatsApp conversation charges are billed by Meta directly to your
            own WhatsApp Business account and are not included in the plan
            price.
          </p>
          <p>
            &ldquo;AI replies&rdquo; counts replies made with the built-in AI.
            You can also connect your own OpenAI or Anthropic key, which is not
            limited by your plan.
          </p>
          <p>
            Questions? Write to{' '}
            <a className="underline" href={`mailto:${BRAND.supportEmail}`}>
              {BRAND.supportEmail}
            </a>
            .
          </p>
        </section>
      </main>

      <footer className="border-border text-muted-foreground border-t py-6 text-center text-xs">
        <p>
          © {new Date().getFullYear()} {BRAND.legalName}. Payments are processed
          securely by Razorpay.
        </p>
        <p className="mt-1">{BRAND.upstreamCredit}</p>
      </footer>
    </div>
  );
}
