import type { SupabaseClient } from '@supabase/supabase-js';
import { PLANS, PLAN_IDS } from '@/config/plans';

// Keeps the database copy of the plan catalogue (`billing_plans`, read by
// the limit triggers in migration 071) in step with src/config/plans.ts,
// which is the single source of truth. Runs at most once per server
// process, lazily, the first time billing code touches the database.

let synced: Promise<void> | null = null;

export function planCatalogueRows() {
  return PLAN_IDS.map((id) => ({
    id,
    name: PLANS[id].name,
    price_inr: PLANS[id].priceInr,
    limits: PLANS[id].limits,
    updated_at: new Date().toISOString(),
  }));
}

export function ensurePlanCatalogue(admin: SupabaseClient): Promise<void> {
  if (!synced) {
    synced = (async () => {
      const { error } = await admin
        .from('billing_plans')
        .upsert(planCatalogueRows(), { onConflict: 'id' });
      if (error) {
        console.error('[billing] plan catalogue sync failed:', error);
        synced = null; // retry next time
      }
    })();
  }
  return synced;
}
