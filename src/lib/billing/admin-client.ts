import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Lazy service-role client for billing (webhooks, metering, super-admin).
// Mirrors src/lib/ai/admin-client.ts. Server-only — never import from a
// client component.
let _client: SupabaseClient | null = null;

export function billingAdmin(): SupabaseClient {
  if (!_client) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      throw new Error('Supabase service-role env vars are not set');
    }
    _client = createClient(url, key, { auth: { persistSession: false } });
  }
  return _client;
}
