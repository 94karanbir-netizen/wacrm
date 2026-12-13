'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

interface Status {
  status: string | null;
  usable: boolean;
  trialDaysLeft: number | null;
  managed: boolean;
}

/**
 * Thin banner above every dashboard page: trial days left, or "your
 * trial/subscription has ended" with a link to Billing. Renders nothing
 * for paid accounts or when billing isn't set up.
 */
export function TrialBanner() {
  const pathname = usePathname();
  const [status, setStatus] = useState<Status | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/billing/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d) setStatus(d as Status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // Re-check when navigating so the banner clears right after paying.
  }, [pathname]);

  if (!status?.managed) return null;

  if (!status.usable) {
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm">
        <span>
          Your trial or subscription has ended. Sending and adding contacts are
          paused.
        </span>
        <Link href="/billing" className="font-medium underline">
          Choose a plan
        </Link>
      </div>
    );
  }

  if (status.status === 'trialing' && status.trialDaysLeft !== null) {
    return (
      <div className="border-primary/30 bg-primary/5 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
        <span>
          Free trial: {status.trialDaysLeft} day
          {status.trialDaysLeft === 1 ? '' : 's'} left.
        </span>
        <Link href="/billing" className="font-medium underline">
          See plans
        </Link>
      </div>
    );
  }

  if (status.status === 'pending' || status.status === 'halted') {
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
        <span>
          We couldn&apos;t charge your last payment. Please update your payment
          method.
        </span>
        <Link href="/billing" className="font-medium underline">
          Billing
        </Link>
      </div>
    );
  }

  return null;
}
