// ============================================================
// Subscription plans — the ONE place to change prices and limits.
//
// Prices are monthly, in Indian rupees, EXCLUDING GST (18% is added at
// checkout by the Razorpay plan you create — see MVP-SETUP.md).
//
// Limits are enforced on the server:
//   - seats, contacts, automations, broadcasts/month → database triggers
//     (migration 071) + API checks, using the copy of this table that the
//     app syncs into `billing_plans` on start-up (src/lib/billing/catalogue.ts).
//   - messages/month and AI replies/month → metered per account in
//     `account_usage` by the send / broadcast / AI routes.
//
// `null` means "unlimited".
//
// After editing a price here you must ALSO create a matching plan in the
// Razorpay dashboard and put its plan_id in the RAZORPAY_PLAN_ID_* env var.
// ============================================================

export type PlanId = 'basic' | 'pro' | 'business';

export interface PlanLimits {
  /** Team members (logins) in one account, including the owner. */
  seats: number | null;
  /** Saved contacts in the CRM. */
  contacts: number | null;
  /** Broadcast campaigns created per calendar month. */
  broadcastsPerMonth: number | null;
  /** Outgoing messages per calendar month (inbox sends + broadcast recipients + API). */
  messagesPerMonth: number | null;
  /** AI replies (drafts + auto-replies) per month using the platform's AI key. */
  aiRepliesPerMonth: number | null;
  /** Automations (no-code rules) that can exist at once. */
  automations: number | null;
  /** WhatsApp numbers (WABA phone numbers) per account. The current schema allows 1. */
  wabaNumbers: number | null;
}

export interface Plan {
  id: PlanId;
  name: string;
  /** Monthly price in rupees, excluding GST. */
  priceInr: number;
  description: string;
  highlights: string[];
  limits: PlanLimits;
  /** Env var that holds the Razorpay plan_id for this plan. */
  razorpayPlanEnv: string;
  popular?: boolean;
}

export const PLANS: Record<PlanId, Plan> = {
  basic: {
    id: 'basic',
    name: 'Basic',
    priceInr: 1499,
    description: 'For solo owners and small teams getting started.',
    highlights: [
      'Shared inbox',
      'Contacts & tags',
      'Template broadcasts',
      'Lead pipeline',
    ],
    limits: {
      seats: 2,
      contacts: 2000,
      broadcastsPerMonth: 4,
      messagesPerMonth: 5000,
      aiRepliesPerMonth: 300,
      automations: 3,
      wabaNumbers: 1,
    },
    razorpayPlanEnv: 'RAZORPAY_PLAN_ID_BASIC',
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    priceInr: 3499,
    description: 'For growing teams that want AI replies and automation.',
    highlights: [
      'Everything in Basic',
      'AI chatbot replies',
      'Automatic flows',
      'Reports dashboard',
    ],
    limits: {
      seats: 5,
      contacts: 10000,
      broadcastsPerMonth: 20,
      messagesPerMonth: 25000,
      aiRepliesPerMonth: 2000,
      automations: 15,
      wabaNumbers: 1,
    },
    razorpayPlanEnv: 'RAZORPAY_PLAN_ID_PRO',
    popular: true,
  },
  business: {
    id: 'business',
    name: 'Business',
    priceInr: 7999,
    description: 'For busy sales and support teams.',
    highlights: [
      'Everything in Pro',
      'More seats and contacts',
      'Higher AI and message limits',
      'REST API & webhooks',
    ],
    limits: {
      seats: 15,
      contacts: 50000,
      broadcastsPerMonth: 100,
      messagesPerMonth: 100000,
      aiRepliesPerMonth: 10000,
      automations: 50,
      wabaNumbers: 1,
    },
    razorpayPlanEnv: 'RAZORPAY_PLAN_ID_BUSINESS',
  },
};

export const PLAN_IDS: PlanId[] = ['basic', 'pro', 'business'];

/** Self sign-up gets a free trial of this plan for this many days.
 *  Keep in sync with the defaults in supabase/migrations/071 (a unit test checks). */
export const TRIAL_DAYS = 14;
export const TRIAL_PLAN: PlanId = 'pro';

/** GST rate shown on the pricing page (prices above exclude it). */
export const GST_RATE = 0.18;

export function isPlanId(value: unknown): value is PlanId {
  return value === 'basic' || value === 'pro' || value === 'business';
}

export function getPlan(id: string | null | undefined): Plan | null {
  return isPlanId(id) ? PLANS[id] : null;
}

/** Human-readable label for a limit value. */
export function formatLimit(value: number | null): string {
  if (value === null) return 'Unlimited';
  return value.toLocaleString('en-IN');
}

export function formatInr(amount: number): string {
  return '₹' + amount.toLocaleString('en-IN');
}

export const LIMIT_LABELS: Record<keyof PlanLimits, string> = {
  seats: 'Team members',
  contacts: 'Contacts',
  broadcastsPerMonth: 'Broadcasts / month',
  messagesPerMonth: 'Messages / month',
  aiRepliesPerMonth: 'AI replies / month (built-in AI)',
  automations: 'Automations',
  wabaNumbers: 'WhatsApp numbers',
};
