import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { billingAdmin } from '@/lib/billing/admin-client';
import { isSuperAdminEmail } from '@/lib/billing/super-admin';
import { billingPeriodStart } from '@/lib/billing/period';
import {
  effectiveLimits,
  isSubscriptionUsable,
  trialDaysLeft,
  type SubscriptionRow,
} from '@/lib/billing/status';
import { PLANS, formatInr, formatLimit, getPlan } from '@/config/plans';
import { BRAND } from '@/config/brand';

export const metadata: Metadata = { title: 'Super admin' };
export const dynamic = 'force-dynamic';

interface AccountRow {
  id: string;
  name: string;
  owner_user_id: string;
  created_at: string;
}

const MAX_ACCOUNTS = 500;

/**
 * /admin — the SaaS operator's view of every customer account.
 * Visible only to emails listed in SUPER_ADMIN_EMAILS; everyone else
 * gets a 404 (we don't reveal that the page exists).
 * Read-only for the MVP.
 */
export default async function SuperAdminPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSuperAdminEmail(user.email)) notFound();

  const admin = billingAdmin();
  const period = billingPeriodStart();

  const [accountsRes, subsRes, profilesRes, usageRes] = await Promise.all([
    admin
      .from('accounts')
      .select('id, name, owner_user_id, created_at')
      .order('created_at', { ascending: false })
      .limit(MAX_ACCOUNTS),
    admin.from('account_subscriptions').select('*'),
    admin
      .from('profiles')
      .select('account_id, user_id, email, account_role')
      .limit(10000),
    admin
      .from('account_usage')
      .select('account_id, messages_sent, ai_replies')
      .eq('period_start', period),
  ]);

  const accounts = (accountsRes.data ?? []) as AccountRow[];
  const subs = new Map<string, SubscriptionRow>(
    ((subsRes.data ?? []) as SubscriptionRow[]).map((s) => [s.account_id, s])
  );
  const profiles = (profilesRes.data ?? []) as {
    account_id: string | null;
    user_id: string;
    email: string | null;
    account_role: string | null;
  }[];
  const usage = new Map(
    (
      (usageRes.data ?? []) as {
        account_id: string;
        messages_sent: number;
        ai_replies: number;
      }[]
    ).map((u) => [u.account_id, u])
  );

  const contactCounts = new Map<string, number>();
  await Promise.all(
    accounts.map(async (a) => {
      const { count } = await admin
        .from('contacts')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', a.id);
      contactCounts.set(a.id, count ?? 0);
    })
  );

  const rows = accounts.map((a) => {
    const sub = subs.get(a.id) ?? null;
    const members = profiles.filter((p) => p.account_id === a.id);
    const owner = profiles.find((p) => p.user_id === a.owner_user_id);
    const limits = effectiveLimits(sub);
    const u = usage.get(a.id);
    return {
      account: a,
      sub,
      ownerEmail: owner?.email ?? '—',
      members: members.length,
      contacts: contactCounts.get(a.id) ?? 0,
      messages: u?.messages_sent ?? 0,
      ai: u?.ai_replies ?? 0,
      limits,
      usable: isSubscriptionUsable(sub),
      trialLeft: trialDaysLeft(sub),
    };
  });

  const paying = rows.filter(
    (r) => r.sub?.status === 'active' || r.sub?.status === 'pending'
  );
  const mrr = paying.reduce(
    (sum, r) => sum + (getPlan(r.sub?.plan)?.priceInr ?? 0),
    0
  );
  const trials = rows.filter(
    (r) => r.sub?.status === 'trialing' && r.usable
  ).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-foreground text-2xl font-bold tracking-tight">
          Super admin
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          All {BRAND.name} customer accounts (newest first, up to {MAX_ACCOUNTS}
          ). Usage is for the month starting {period}.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Accounts" value={rows.length.toLocaleString('en-IN')} />
        <Stat label="Paying" value={paying.length.toLocaleString('en-IN')} />
        <Stat label="Active trials" value={trials.toLocaleString('en-IN')} />
        <Stat label="MRR (excl. GST)" value={formatInr(mrr)} />
      </div>

      <div className="border-border overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-muted-foreground text-left text-xs uppercase">
            <tr>
              <th className="px-3 py-2">Account</th>
              <th className="px-3 py-2">Owner</th>
              <th className="px-3 py-2">Plan</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Seats</th>
              <th className="px-3 py-2">Contacts</th>
              <th className="px-3 py-2">Messages (mo)</th>
              <th className="px-3 py-2">AI replies (mo)</th>
              <th className="px-3 py-2">Created</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.account.id} className="border-border border-t">
                <td className="px-3 py-2">
                  <div className="text-foreground font-medium">
                    {r.account.name}
                  </div>
                  <div className="text-muted-foreground font-mono text-[11px]">
                    {r.account.id}
                  </div>
                </td>
                <td className="px-3 py-2">{r.ownerEmail}</td>
                <td className="px-3 py-2">
                  {getPlan(r.sub?.plan)?.name ?? (r.sub ? r.sub.plan : '—')}
                </td>
                <td className="px-3 py-2">
                  <span
                    className={r.usable ? 'text-emerald-600' : 'text-red-600'}
                  >
                    {r.sub?.status ?? 'unmanaged'}
                  </span>
                  {r.trialLeft !== null && (
                    <span className="text-muted-foreground">
                      {' '}
                      ({r.trialLeft}d left)
                    </span>
                  )}
                  {r.sub?.cancel_at_period_end && (
                    <span className="text-muted-foreground"> (cancelling)</span>
                  )}
                </td>
                <td className="px-3 py-2">
                  {r.members} / {formatLimit(r.limits.seats)}
                </td>
                <td className="px-3 py-2">
                  {r.contacts.toLocaleString('en-IN')} /{' '}
                  {formatLimit(r.limits.contacts)}
                </td>
                <td className="px-3 py-2">
                  {r.messages.toLocaleString('en-IN')} /{' '}
                  {formatLimit(r.limits.messagesPerMonth)}
                </td>
                <td className="px-3 py-2">
                  {r.ai.toLocaleString('en-IN')} /{' '}
                  {formatLimit(r.limits.aiRepliesPerMonth)}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {new Date(r.account.created_at).toLocaleDateString('en-IN')}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={9}
                  className="text-muted-foreground px-3 py-6 text-center"
                >
                  No accounts yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground text-xs">
        Plans:{' '}
        {Object.values(PLANS)
          .map((p) => `${p.name} ${formatInr(p.priceInr)}`)
          .join(' · ')}
        . To give one account a custom deal, set <code>limits_override</code> on
        its row in <code>account_subscriptions</code> (Supabase table editor).
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-border rounded-md border p-3">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="text-foreground mt-1 text-xl font-semibold">{value}</div>
    </div>
  );
}
