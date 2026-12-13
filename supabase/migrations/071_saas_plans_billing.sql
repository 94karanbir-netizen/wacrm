-- ============================================================
-- 071_saas_plans_billing.sql — Paid plans, trials, usage metering,
-- Razorpay subscription state and the platform AI key option.
--
-- Turns the self-hosted template into a multi-customer SaaS:
--   1. billing_plans          — the plan catalogue (Basic / Pro / Business)
--                               and their limits. The app re-syncs this
--                               table from src/config/plans.ts on start-up,
--                               so that file stays the single source of
--                               truth; the seed below only bootstraps it.
--   2. account_subscriptions  — one row per account: plan, status, trial
--                               end, Razorpay subscription ids.
--   3. account_usage          — per-account, per-month counters for
--                               metered limits (messages, AI replies).
--   4. billing_events         — Razorpay webhook event log (idempotency).
--   5. ai_configs.use_platform_key — account uses the operator's AI key
--                               instead of bringing its own.
--   6. Trigger on accounts    — every new account (self sign-up) gets a
--                               14-day Pro trial automatically.
--   7. Limit triggers         — contacts, automations, broadcasts/month
--                               and seats are enforced in the database so
--                               direct (RLS) client inserts cannot bypass
--                               them.
--
-- Security model
--   - Members may READ their own account's subscription and usage (RLS,
--     via is_account_member). Nobody but the service role may WRITE
--     them: there are no INSERT/UPDATE/DELETE policies and the table
--     privileges are revoked from anon/authenticated as well.
--   - billing_events is service-role only.
--   - consume_account_usage() is EXECUTE-granted to service_role only.
--
-- Idempotent — safe to re-run (IF NOT EXISTS / ON CONFLICT / DROP …
-- IF EXISTS before CREATE).
-- ============================================================

-- ============================================================
-- 1. PLAN CATALOGUE
-- ============================================================
CREATE TABLE IF NOT EXISTS billing_plans (
  id TEXT PRIMARY KEY CHECK (id IN ('basic', 'pro', 'business')),
  name TEXT NOT NULL,
  price_inr INTEGER NOT NULL CHECK (price_inr >= 0),
  limits JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE billing_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS billing_plans_read ON billing_plans;
CREATE POLICY billing_plans_read ON billing_plans
  FOR SELECT TO authenticated, anon
  USING (true);

-- Bootstrap values (mirrors src/config/plans.ts at the time of writing).
-- ON CONFLICT DO NOTHING: once the app has synced its config we don't
-- want a re-run of this migration to roll prices back.
INSERT INTO billing_plans (id, name, price_inr, limits) VALUES
  ('basic', 'Basic', 1499, '{"seats":2,"contacts":2000,"broadcastsPerMonth":4,"messagesPerMonth":5000,"aiRepliesPerMonth":300,"automations":3,"wabaNumbers":1}'),
  ('pro', 'Pro', 3499, '{"seats":5,"contacts":10000,"broadcastsPerMonth":20,"messagesPerMonth":25000,"aiRepliesPerMonth":2000,"automations":15,"wabaNumbers":1}'),
  ('business', 'Business', 7999, '{"seats":15,"contacts":50000,"broadcastsPerMonth":100,"messagesPerMonth":100000,"aiRepliesPerMonth":10000,"automations":50,"wabaNumbers":1}')
ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- 2. ACCOUNT SUBSCRIPTIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS account_subscriptions (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  plan TEXT NOT NULL DEFAULT 'pro' REFERENCES billing_plans(id),
  -- trialing  : free trial, usable until trial_ends_at
  -- pending   : Razorpay is retrying a failed charge (still usable)
  -- active    : paid and current
  -- halted    : Razorpay gave up retrying — blocked until paid
  -- cancelled : cancelled; usable until current_period_end
  -- expired   : trial or subscription ended
  -- paused    : paused in Razorpay
  status TEXT NOT NULL DEFAULT 'trialing'
    CHECK (status IN ('trialing', 'pending', 'active', 'halted', 'cancelled', 'expired', 'paused')),
  trial_ends_at TIMESTAMPTZ,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
  razorpay_subscription_id TEXT UNIQUE,
  -- Checkout started but not yet paid (an upgrade, or the first purchase).
  razorpay_pending_subscription_id TEXT,
  razorpay_pending_plan TEXT REFERENCES billing_plans(id),
  razorpay_customer_id TEXT,
  -- Optional per-account override of plan limits, set by a super-admin
  -- (e.g. a custom deal). Keys as in billing_plans.limits.
  limits_override JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_account_subscriptions_pending
  ON account_subscriptions(razorpay_pending_subscription_id)
  WHERE razorpay_pending_subscription_id IS NOT NULL;

ALTER TABLE account_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_subscriptions_member_read ON account_subscriptions;
CREATE POLICY account_subscriptions_member_read ON account_subscriptions
  FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'viewer'));

DROP TRIGGER IF EXISTS set_updated_at ON account_subscriptions;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON account_subscriptions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- 3. USAGE COUNTERS (metered limits)
-- ============================================================
CREATE TABLE IF NOT EXISTS account_usage (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- First day of the calendar month (Asia/Kolkata) the counters cover.
  period_start DATE NOT NULL,
  messages_sent INTEGER NOT NULL DEFAULT 0 CHECK (messages_sent >= 0),
  ai_replies INTEGER NOT NULL DEFAULT 0 CHECK (ai_replies >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, period_start)
);

ALTER TABLE account_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_usage_member_read ON account_usage;
CREATE POLICY account_usage_member_read ON account_usage
  FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'viewer'));

-- ============================================================
-- 4. RAZORPAY WEBHOOK EVENT LOG
-- ============================================================
CREATE TABLE IF NOT EXISTS billing_events (
  -- X-Razorpay-Event-Id header — unique per event, used for idempotency.
  id TEXT PRIMARY KEY,
  event TEXT NOT NULL,
  account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  razorpay_subscription_id TEXT,
  payload JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_events_account
  ON billing_events(account_id, received_at DESC);

ALTER TABLE billing_events ENABLE ROW LEVEL SECURITY;
-- No policies: service role only.

-- ============================================================
-- PRIVILEGES — writes are service-role only (defence in depth on
-- top of "no write policies"; 064's default privileges would
-- otherwise grant authenticated INSERT/UPDATE/DELETE).
-- ============================================================
REVOKE INSERT, UPDATE, DELETE ON billing_plans FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON account_subscriptions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON account_usage FROM anon, authenticated;
REVOKE ALL ON billing_events FROM anon, authenticated;
REVOKE ALL ON account_subscriptions FROM anon;
REVOKE ALL ON account_usage FROM anon;
GRANT SELECT ON billing_plans TO anon, authenticated;
GRANT SELECT ON account_subscriptions, account_usage TO authenticated;
GRANT ALL ON billing_plans, account_subscriptions, account_usage, billing_events TO service_role;

-- ============================================================
-- 5. PLATFORM AI KEY OPTION
-- ============================================================
ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS use_platform_key BOOLEAN NOT NULL DEFAULT false;

-- An account on the platform key has no key of its own.
ALTER TABLE ai_configs ALTER COLUMN api_key DROP NOT NULL;

ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_key_or_platform;
ALTER TABLE ai_configs ADD CONSTRAINT ai_configs_key_or_platform
  CHECK (use_platform_key OR api_key IS NOT NULL);

-- ============================================================
-- HELPERS
-- ============================================================

-- Start of the current billing month in India time.
CREATE OR REPLACE FUNCTION billing_period_start()
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT date_trunc('month', NOW() AT TIME ZONE 'Asia/Kolkata')::date;
$$;

-- Effective limits for an account: plan limits overlaid with any
-- per-account override. NULL when the account has no subscription row
-- (treated as "no limits" so legacy/self-hosted rows aren't locked out).
CREATE OR REPLACE FUNCTION account_effective_limits(p_account_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(bp.limits, '{}'::jsonb) || COALESCE(s.limits_override, '{}'::jsonb)
  FROM account_subscriptions s
  JOIN billing_plans bp ON bp.id = s.plan
  WHERE s.account_id = p_account_id;
$$;

-- Is the account allowed to use the product right now?
CREATE OR REPLACE FUNCTION account_subscription_usable(p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN s.status IN ('active', 'pending') THEN true
      WHEN s.status = 'trialing' THEN s.trial_ends_at IS NULL OR s.trial_ends_at > NOW()
      WHEN s.status = 'cancelled' THEN s.current_period_end IS NOT NULL AND s.current_period_end > NOW()
      ELSE false
    END
    FROM account_subscriptions s
    WHERE s.account_id = p_account_id
  ), true);  -- no subscription row → not a SaaS-managed account → allow
$$;

-- Numeric limit for one key; NULL = unlimited (missing key or JSON null).
CREATE OR REPLACE FUNCTION account_limit(p_account_id UUID, p_key TEXT)
RETURNS BIGINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN jsonb_typeof(account_effective_limits(p_account_id) -> p_key) = 'number'
      THEN (account_effective_limits(p_account_id) ->> p_key)::bigint
    ELSE NULL
  END;
$$;

ALTER FUNCTION billing_period_start() OWNER TO postgres;
ALTER FUNCTION account_effective_limits(UUID) OWNER TO postgres;
ALTER FUNCTION account_subscription_usable(UUID) OWNER TO postgres;
ALTER FUNCTION account_limit(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION account_effective_limits(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION account_subscription_usable(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION account_limit(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_period_start() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION account_effective_limits(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION account_subscription_usable(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION account_limit(UUID, TEXT) TO service_role;

-- ============================================================
-- METERED USAGE — atomic check-and-increment.
--
-- Returns {allowed, used, limit, reason}. When allowed, the counter
-- has already been incremented by p_amount. Service role only: the
-- send / broadcast / AI routes call it with the admin client.
-- ============================================================
CREATE OR REPLACE FUNCTION consume_account_usage(
  p_account_id UUID,
  p_metric TEXT,
  p_amount INTEGER DEFAULT 1
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit_key TEXT;
  v_limit BIGINT;
  v_period DATE := billing_period_start();
  v_used BIGINT;
BEGIN
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'p_amount must be >= 0';
  END IF;

  v_limit_key := CASE p_metric
    WHEN 'messages_sent' THEN 'messagesPerMonth'
    WHEN 'ai_replies' THEN 'aiRepliesPerMonth'
    ELSE NULL
  END;
  IF v_limit_key IS NULL THEN
    RAISE EXCEPTION 'unknown usage metric %', p_metric;
  END IF;

  IF NOT account_subscription_usable(p_account_id) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'subscription_inactive');
  END IF;

  v_limit := account_limit(p_account_id, v_limit_key);

  INSERT INTO account_usage (account_id, period_start)
  VALUES (p_account_id, v_period)
  ON CONFLICT (account_id, period_start) DO NOTHING;

  IF p_metric = 'messages_sent' THEN
    UPDATE account_usage
       SET messages_sent = messages_sent + p_amount, updated_at = NOW()
     WHERE account_id = p_account_id AND period_start = v_period
       AND (v_limit IS NULL OR messages_sent + p_amount <= v_limit)
     RETURNING messages_sent INTO v_used;
  ELSE
    UPDATE account_usage
       SET ai_replies = ai_replies + p_amount, updated_at = NOW()
     WHERE account_id = p_account_id AND period_start = v_period
       AND (v_limit IS NULL OR ai_replies + p_amount <= v_limit)
     RETURNING ai_replies INTO v_used;
  END IF;

  IF v_used IS NULL THEN
    SELECT CASE WHEN p_metric = 'messages_sent' THEN messages_sent ELSE ai_replies END
      INTO v_used
      FROM account_usage
     WHERE account_id = p_account_id AND period_start = v_period;
    RETURN jsonb_build_object('allowed', false, 'reason', 'limit_reached',
                              'used', v_used, 'limit', v_limit);
  END IF;

  RETURN jsonb_build_object('allowed', true, 'used', v_used, 'limit', v_limit);
END;
$$;

-- Give back units that were reserved but not actually sent (e.g. a
-- broadcast whose recipients partly failed validation). Never below 0.
CREATE OR REPLACE FUNCTION refund_account_usage(
  p_account_id UUID,
  p_metric TEXT,
  p_amount INTEGER
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RETURN; END IF;
  IF p_metric = 'messages_sent' THEN
    UPDATE account_usage SET messages_sent = GREATEST(0, messages_sent - p_amount), updated_at = NOW()
     WHERE account_id = p_account_id AND period_start = billing_period_start();
  ELSIF p_metric = 'ai_replies' THEN
    UPDATE account_usage SET ai_replies = GREATEST(0, ai_replies - p_amount), updated_at = NOW()
     WHERE account_id = p_account_id AND period_start = billing_period_start();
  ELSE
    RAISE EXCEPTION 'unknown usage metric %', p_metric;
  END IF;
END;
$$;

ALTER FUNCTION consume_account_usage(UUID, TEXT, INTEGER) OWNER TO postgres;
ALTER FUNCTION refund_account_usage(UUID, TEXT, INTEGER) OWNER TO postgres;
REVOKE ALL ON FUNCTION consume_account_usage(UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION refund_account_usage(UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION consume_account_usage(UUID, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION refund_account_usage(UUID, TEXT, INTEGER) TO service_role;

-- ============================================================
-- 6. TRIAL ON SIGN-UP
--
-- Every new account (the 017 handle_new_user trigger creates one per
-- self sign-up) gets a 14-day Pro trial. Keep 'pro' / 14 days in sync
-- with TRIAL_PLAN / TRIAL_DAYS in src/config/plans.ts.
-- ============================================================
CREATE OR REPLACE FUNCTION create_trial_subscription()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO account_subscriptions (account_id, plan, status, trial_ends_at)
  VALUES (NEW.id, 'pro', 'trialing', NOW() + INTERVAL '14 days')
  ON CONFLICT (account_id) DO NOTHING;
  RETURN NEW;
END;
$$;

ALTER FUNCTION create_trial_subscription() OWNER TO postgres;
REVOKE ALL ON FUNCTION create_trial_subscription() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_account_created_trial ON accounts;
CREATE TRIGGER on_account_created_trial
  AFTER INSERT ON accounts
  FOR EACH ROW EXECUTE FUNCTION create_trial_subscription();

-- Backfill: existing accounts start a fresh 14-day trial.
INSERT INTO account_subscriptions (account_id, plan, status, trial_ends_at)
SELECT a.id, 'pro', 'trialing', NOW() + INTERVAL '14 days'
FROM accounts a
ON CONFLICT (account_id) DO NOTHING;

-- ============================================================
-- 7. LIMIT TRIGGERS
--
-- Enforced only for requests made by signed-in users (auth.role() =
-- 'authenticated'), i.e. the dashboard writing through RLS. Service-
-- role writes — the inbound WhatsApp webhook creating a contact for a
-- new customer, the public API (which checks limits in the route) —
-- are not blocked here, so an inbound customer message is never lost
-- because of a plan limit.
-- ============================================================
CREATE OR REPLACE FUNCTION enforce_plan_row_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := COALESCE(auth.role(), '');
  v_limit BIGINT;
  v_count BIGINT;
  v_label TEXT;
BEGIN
  IF v_role <> 'authenticated' OR NEW.account_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT account_subscription_usable(NEW.account_id) THEN
    RAISE EXCEPTION 'Your trial or subscription has ended. Open Billing to choose a plan.'
      USING ERRCODE = 'P0001', HINT = 'subscription_inactive';
  END IF;

  IF TG_TABLE_NAME = 'contacts' THEN
    v_limit := account_limit(NEW.account_id, 'contacts');
    v_label := 'contacts';
    IF v_limit IS NOT NULL THEN
      SELECT count(*) INTO v_count FROM contacts WHERE account_id = NEW.account_id;
    END IF;
  ELSIF TG_TABLE_NAME = 'automations' THEN
    v_limit := account_limit(NEW.account_id, 'automations');
    v_label := 'automations';
    IF v_limit IS NOT NULL THEN
      SELECT count(*) INTO v_count FROM automations WHERE account_id = NEW.account_id;
    END IF;
  ELSIF TG_TABLE_NAME = 'broadcasts' THEN
    v_limit := account_limit(NEW.account_id, 'broadcastsPerMonth');
    v_label := 'broadcasts this month';
    IF v_limit IS NOT NULL THEN
      SELECT count(*) INTO v_count FROM broadcasts
       WHERE account_id = NEW.account_id
         AND created_at >= (billing_period_start()::timestamp AT TIME ZONE 'Asia/Kolkata');
    END IF;
  ELSE
    RETURN NEW;
  END IF;

  IF v_limit IS NOT NULL AND v_count >= v_limit THEN
    RAISE EXCEPTION 'Plan limit reached: your plan allows % %. Upgrade in Billing to add more.', v_limit, v_label
      USING ERRCODE = 'P0001', HINT = 'plan_limit';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION enforce_plan_row_limit() OWNER TO postgres;
REVOKE ALL ON FUNCTION enforce_plan_row_limit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_plan_limit ON contacts;
CREATE TRIGGER enforce_plan_limit BEFORE INSERT ON contacts
  FOR EACH ROW EXECUTE FUNCTION enforce_plan_row_limit();

DROP TRIGGER IF EXISTS enforce_plan_limit ON automations;
CREATE TRIGGER enforce_plan_limit BEFORE INSERT ON automations
  FOR EACH ROW EXECUTE FUNCTION enforce_plan_row_limit();

DROP TRIGGER IF EXISTS enforce_plan_limit ON broadcasts;
CREATE TRIGGER enforce_plan_limit BEFORE INSERT ON broadcasts
  FOR EACH ROW EXECUTE FUNCTION enforce_plan_row_limit();

-- Seats: a profile joining an account (invite redeemed) may not push the
-- member count past the plan's seat limit. Applies to every caller —
-- the invitation RPCs are SECURITY DEFINER but still run in the signed-
-- in user's request. A brand-new account (sign-up) has 0 members, so
-- the owner always fits.
CREATE OR REPLACE FUNCTION enforce_plan_seat_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit BIGINT;
  v_count BIGINT;
BEGIN
  IF NEW.account_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.account_id IS NOT DISTINCT FROM OLD.account_id THEN
    RETURN NEW;
  END IF;

  v_limit := account_limit(NEW.account_id, 'seats');
  IF v_limit IS NULL THEN RETURN NEW; END IF;

  SELECT count(*) INTO v_count FROM profiles
   WHERE account_id = NEW.account_id AND user_id <> NEW.user_id;

  IF v_count >= v_limit THEN
    RAISE EXCEPTION 'Plan limit reached: this account''s plan allows % team members. Ask the owner to upgrade in Billing.', v_limit
      USING ERRCODE = 'P0001', HINT = 'plan_limit';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION enforce_plan_seat_limit() OWNER TO postgres;
REVOKE ALL ON FUNCTION enforce_plan_seat_limit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_plan_seat_limit ON profiles;
CREATE TRIGGER enforce_plan_seat_limit BEFORE INSERT OR UPDATE OF account_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION enforce_plan_seat_limit();
