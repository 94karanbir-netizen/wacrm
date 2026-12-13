# MVP setup guide (plain English)

This guide takes you from zero to a working, paid version of your CRM:
customers sign up on their own, get a **14-day free trial**, then pay monthly
through **Razorpay** for **Basic, Pro or Business**. No coding is needed to
follow it — just copying and pasting values between websites.

> Everything below uses **test mode** for payments. No real money moves until
> you swap in live Razorpay keys (step 10).

---

## What was added to the original wacrm

| Feature                                                                                                                     | Where you see it                                                         | Where to change it                                                         |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Your brand name, logo, colour                                                                                               | Sidebar, login/sign-up pages, browser tab, invite messages, pricing page | `src/config/brand.ts` and `public/brand/logo.svg`                          |
| Plans: Basic ₹1,499, Pro ₹3,499, Business ₹7,999 / month + GST                                                              | `/pricing` page and **Billing** in the sidebar                           | `src/config/plans.ts`                                                      |
| Limits per plan (team members, contacts, messages/month, broadcasts/month, AI replies/month, automations, WhatsApp numbers) | Usage bars on the Billing page; friendly "Plan limit reached" errors     | `src/config/plans.ts`                                                      |
| 14-day free trial (Pro) for every new sign-up                                                                               | Banner at the top of the app                                             | `TRIAL_DAYS` / `TRIAL_PLAN` in `src/config/plans.ts` **and** migration 071 |
| Razorpay subscription billing (test mode)                                                                                   | Billing page → "Subscribe" opens Razorpay                                | Env vars (step 4)                                                          |
| Built-in AI (your OpenAI/Anthropic key, metered per customer)                                                               | Settings → AI Agents → "Use YourBrand built-in AI"                       | Env vars (step 7)                                                          |
| Super-admin page for you                                                                                                    | `/admin` (only for your email)                                           | `SUPER_ADMIN_EMAILS` env var                                               |
| Licence credit to the original author                                                                                       | `NOTICE` file and pricing page footer                                    | Keep it (the MIT licence requires the notice)                              |

Connecting a customer's WhatsApp number is still **manual** (they paste IDs in
Settings → WhatsApp). One-click "Connect WhatsApp" needs Meta's Tech Provider
approval first — see [docs/meta-embedded-signup.md](./docs/meta-embedded-signup.md).

---

## Accounts you need (all have free tiers or free test modes)

1. **GitHub** — you already have it (`94karanbir-netizen`). Your code lives in the `wacrm` repository there.
2. **Supabase** (database + logins) — https://supabase.com
3. **Razorpay** (payments) — https://razorpay.com — test mode works before KYC.
4. **Meta for Developers** (WhatsApp) — https://developers.facebook.com — with a Facebook account and a Meta Business account.
5. **Hostinger** (hosting, recommended) — Business web hosting plan, _or_ **Vercel** (free hobby plan works for testing).
6. Optional: **OpenAI** (https://platform.openai.com) or **Anthropic** (https://console.anthropic.com) for built-in AI.

Keep a private note (for example in a password manager) of every key you copy.
**Never paste keys into GitHub, chat groups or email.**

---

## Step 0 — Put the new code on your main branch

The MVP code is in a pull request on your GitHub repository (branch `mvp-saas`).

1. Open your repository on GitHub → **Pull requests** → open "SaaS MVP…".
2. Read the description, then click **Merge pull request** → **Confirm merge**.

Hostinger and Vercel deploy from the `main` branch by default, so this makes
the new version the one that goes live. (If you'd rather test first, you can
point the host at the `mvp-saas` branch instead.)

---

## Step 1 — Create the Supabase project and run the migrations

1. Sign in at https://supabase.com → **New project**. Pick region **Mumbai (ap-south-1)**. Save the database password somewhere safe.
2. When it's ready, open **Project Settings → API** and copy three values:
   - **Project URL** → this is `NEXT_PUBLIC_SUPABASE_URL`
   - **anon public** key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - **service_role** key → `SUPABASE_SERVICE_ROLE_KEY` (secret! it can read everything)
3. Open **SQL Editor**. In GitHub, open the folder `supabase/migrations`. For **each file in number order** (001, 002, … up to **071_saas_plans_billing.sql**):
   - open the file on GitHub → click **Raw** → select all → copy,
   - paste into a new query in the Supabase SQL Editor → **Run**,
   - it should say "Success". (Some numbers like 050 and 056 don't exist — that's normal.)

   _Faster alternative if someone helps you with a terminal:_ install the Supabase CLI and run
   `supabase link --project-ref <your-ref>` then `supabase db push` from the project folder.

4. Check: **Table Editor** should list `accounts`, `contacts`, `account_subscriptions`, `billing_plans`, `account_usage`.
5. **Authentication → URL Configuration**: set **Site URL** to your live address (e.g. `https://app.yourbrand.in`) and add `https://app.yourbrand.in/**` under **Redirect URLs**. (Add `http://localhost:3000/**` too if you ever run it on your Mac.)
6. **Authentication → Providers → Email**: keep it on. For a real launch keep "Confirm email" on.

Migration 071 automatically gives every account (including any that already exist) a 14-day Pro trial.

---

## Step 2 — Make an encryption key

The app encrypts WhatsApp tokens and AI keys with a 64-character key.

On your Mac: open **Terminal** and paste:

```
openssl rand -hex 32
```

Copy the long line it prints → this is `ENCRYPTION_KEY`. **Never change it later**
(changing it makes saved WhatsApp tokens unreadable).

---

## Step 3 — Meta app and WhatsApp number

You need this for your own number (and later to become a Tech Provider). Each
customer connects _their own_ number from their own Meta account.

1. Make sure you have a **Meta Business account** (business.facebook.com). Business verification needs a registered business — start it as soon as your business is registered.
2. Go to https://developers.facebook.com → **My Apps → Create app** → use case **Other** → type **Business** → connect your Business account.
3. In the app, add the **WhatsApp** product. Meta gives you a free **test number**; you can add your new SIM's number later under **WhatsApp → API Setup → Add phone number** (the SIM must not be on the WhatsApp app — or delete that WhatsApp account first).
4. **App settings → Basic**: copy **App secret** → `META_APP_SECRET`, and **App ID** → `META_APP_ID` (optional, needed for image templates).
5. A permanent token: **business.facebook.com → Settings → Users → System users → Add** (Admin) → **Add assets** (your app + WhatsApp account, full control) → **Generate token** with permissions `whatsapp_business_messaging` and `whatsapp_business_management`. Copy it — you'll paste it inside the app, not into env vars.
6. After deploying (step 5), sign in to your app → **Settings → WhatsApp** and paste the Phone number ID, WhatsApp Business Account ID, the permanent token and a **verify token** you make up (any random word).
7. Back in Meta: **WhatsApp → Configuration → Webhook → Edit**:
   - Callback URL: `https://<your-domain>/api/whatsapp/webhook`
   - Verify token: the same word you typed in step 6
   - Then **Manage** webhook fields and subscribe to **messages**.

More help: https://wacrm.tech/docs/whatsapp-setup and `docs/whatsapp-connection-troubleshooting.md`.

---

## Step 4 — Razorpay (test mode) keys, plans and webhook

1. Sign up at https://razorpay.com and open the **Dashboard**. Make sure the switch at the top says **Test Mode**.
2. **Account & Settings → API Keys → Generate Test Key**. Copy:
   - **Key Id** (starts with `rzp_test_`) → `RAZORPAY_KEY_ID`
   - **Key Secret** → `RAZORPAY_KEY_SECRET` (shown once!)
3. **Subscriptions → Plans → Create Plan**, three times (billing frequency **Monthly**, every **1** month):

   | Plan name          | Amount to enter              | Copy its Plan ID into       |
   | ------------------ | ---------------------------- | --------------------------- |
   | YourBrand Basic    | ₹1,768.82 (₹1,499 + 18% GST) | `RAZORPAY_PLAN_ID_BASIC`    |
   | YourBrand Pro      | ₹4,128.82 (₹3,499 + 18% GST) | `RAZORPAY_PLAN_ID_PRO`      |
   | YourBrand Business | ₹9,438.82 (₹7,999 + 18% GST) | `RAZORPAY_PLAN_ID_BUSINESS` |

   The amount in Razorpay is what the customer is actually charged. **Ask your CA**
   whether to add GST: if you aren't GST-registered yet you usually charge the base
   price only (₹1,499 / ₹3,499 / ₹7,999). If you change prices later, change them in
   `src/config/plans.ts` _and_ create new Razorpay plans (Razorpay plans can't be edited).

4. **Account & Settings → Webhooks → Add New Webhook**:
   - Webhook URL: `https://<your-domain>/api/billing/webhook`
   - Secret: make up a long random password → also put it in `RAZORPAY_WEBHOOK_SECRET`
   - Active events: tick all **subscription.*** events —
     `subscription.authenticated`, `subscription.activated`, `subscription.charged`,
     `subscription.pending`, `subscription.halted`, `subscription.cancelled`,
     `subscription.completed`, `subscription.paused`, `subscription.resumed`, `subscription.updated`.

---

## Step 5 — Deploy (Hostinger recommended)

### Option A: Hostinger (Business web hosting plan)

1. hPanel → **Websites → Create site → Web App** → **Continue with GitHub** → choose **94karanbir-netizen/wacrm**.
2. Pick your domain (or a free temporary `*.hostingersite.com` one to start).
3. On **Review build settings** check: Framework **Next.js**, Branch **main**, Node **22.x** or **24.x**.
4. **Environment variables → Import .env** or add them one by one (table below).
5. Click **Deploy**. Every later merge to `main` redeploys automatically.

Guide with screenshots: https://wacrm.tech/docs/deployment-hostinger

### Option B: Vercel

1. https://vercel.com → **Add New → Project** → import **94karanbir-netizen/wacrm**.
2. Framework is detected as Next.js. Add the same environment variables. **Deploy**.
3. Note: Vercel's free plan is for non-commercial use; use **Pro** once you charge customers.

### Environment variables

| Name                                                       | Required?                            | Where it comes from                                                 |
| ---------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`                                 | Yes                                  | Supabase → Project Settings → API                                   |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`                            | Yes                                  | Supabase → Project Settings → API                                   |
| `SUPABASE_SERVICE_ROLE_KEY`                                | Yes (secret)                         | Supabase → Project Settings → API                                   |
| `ENCRYPTION_KEY`                                           | Yes (secret)                         | Step 2                                                              |
| `META_APP_SECRET`                                          | Yes (secret)                         | Meta app → Settings → Basic                                         |
| `META_APP_ID`                                              | Optional                             | Meta app → Settings → Basic (image templates)                       |
| `NEXT_PUBLIC_SITE_URL`                                     | Recommended                          | Your address, e.g. `https://app.yourbrand.in` (no slash at the end) |
| `NEXT_PUBLIC_APP_LOCALE`                                   | Optional                             | `en`                                                                |
| `RAZORPAY_KEY_ID`                                          | For billing                          | Razorpay → API Keys (test: `rzp_test_…`)                            |
| `RAZORPAY_KEY_SECRET`                                      | For billing (secret)                 | Razorpay → API Keys                                                 |
| `RAZORPAY_WEBHOOK_SECRET`                                  | For billing (secret)                 | The secret you typed when creating the webhook                      |
| `RAZORPAY_PLAN_ID_BASIC` / `_PRO` / `_BUSINESS`            | For billing                          | Razorpay → Subscriptions → Plans                                    |
| `SUPER_ADMIN_EMAILS`                                       | Recommended                          | Your login email(s), comma-separated                                |
| `PLATFORM_OPENAI_API_KEY`                                  | Optional (secret)                    | OpenAI → API keys — enables built-in AI                             |
| `PLATFORM_OPENAI_MODEL`                                    | Optional                             | Default `gpt-5.4-mini`                                              |
| `PLATFORM_ANTHROPIC_API_KEY` / `PLATFORM_ANTHROPIC_MODEL`  | Optional                             | Anthropic console                                                   |
| `NEXT_PUBLIC_BRAND_NAME` (and other `NEXT_PUBLIC_BRAND_*`) | Optional                             | Overrides the defaults in `src/config/brand.ts`                     |
| `AUTOMATION_CRON_SECRET`                                   | Only for "Wait" steps in automations | Any long random string; see upstream docs                           |

After changing any `NEXT_PUBLIC_…` variable you must **redeploy** (they are baked in at build time).

---

## Step 6 — First sign-in and your admin page

1. Open `https://<your-domain>/signup` and create your own account.
2. Make sure your email is in `SUPER_ADMIN_EMAILS` (then redeploy/restart).
3. Open `https://<your-domain>/admin` — you'll see every customer account, plan, status, seats, contacts, messages and AI replies this month, and MRR. Other users get a "not found" page.
4. Your public pricing page is `https://<your-domain>/pricing` — link to it from your website / Instagram.

---

## Step 7 — Built-in AI (optional)

1. Create an API key at https://platform.openai.com (add a small prepaid balance and a monthly spend cap).
2. Put it in `PLATFORM_OPENAI_API_KEY` and redeploy.
3. Customers then see **"Use YourBrand built-in AI"** in **Settings → AI Agents**. Each AI reply (draft, auto-reply, playground) counts toward their plan's monthly limit (300 / 2,000 / 10,000). When they run out, AI stops for them until next month or an upgrade; customer messages still arrive in the inbox.
4. Customers can still paste **their own** OpenAI/Anthropic key instead — that isn't limited by the plan.

---

## Step 8 — Test the whole paid flow (test mode)

1. Sign up a second test account (use another email) — it starts on a 14-day Pro trial.
2. Go to **Billing** → **Subscribe to Basic**. Razorpay opens. Pay with a test method:
   - Card `4111 1111 1111 1111`, any future expiry, any CVV, OTP from the test page; or
   - UPI ID `success@razorpay`.
3. You should see "You're on the Basic plan". In `/admin` the account shows **active / Basic**.
4. In Razorpay → **Webhooks**, the deliveries should show **200**.
5. Try going over a limit (e.g. invite 2 team members on Basic) — you'll get a clear "Plan limit reached" message.
6. Cancel from Billing → it stays active until the period ends.

Razorpay test details: https://razorpay.com/docs/payments/payments/test-card-upi-details/

---

## Step 9 — Change the brand name and logo

1. In GitHub open `src/config/brand.ts` → click the ✏️ pencil → change `'YourBrand'` to your name (and the tagline, support email, legal name, colour). **Commit changes**.
   - Or, without editing code: set `NEXT_PUBLIC_BRAND_NAME` (etc.) in your host's environment variables and redeploy.
2. Logo: in GitHub open `public/brand/` → **Add file → Upload files** → upload your square logo as `logo.svg` (or upload `logo.png` and set `NEXT_PUBLIC_BRAND_LOGO_URL=/brand/logo.png`).
3. Wait for the automatic redeploy. The name also replaces "wacrm" inside app messages automatically.
4. Don't use "WhatsApp" in your product name (Meta's trademark rules). Keep the `LICENSE` and `NOTICE` files.

---

## Step 10 — Before taking real money (go-live checklist)

- [ ] Business registered; GST decision made with your CA; invoices plan (Razorpay can email invoices).
- [ ] Razorpay **KYC / activation** done → generate **Live** keys → create the 3 plans again in **Live Mode** → new webhook in Live Mode → swap all `RAZORPAY_*` env vars → redeploy.
- [ ] Meta Business verification approved; your own number moved off the test number.
- [ ] Terms of service, privacy policy and refund policy pages on your website (Razorpay requires them).
- [ ] Supabase: turn on daily backups (paid plan) once you have paying customers.
- [ ] A support email that you actually check (`NEXT_PUBLIC_SUPPORT_EMAIL`).

---

## How the limits work (for when a customer asks)

- **Contacts, automations, broadcasts per month, team members**: checked by the database whenever someone adds one from the app, and by the public API. Contacts created automatically when a _new customer messages in_ are never blocked, so no incoming message is lost.
- **Messages per month**: counts messages your customers send from the inbox, broadcasts (one per recipient) and the public API. Automated replies from automations/flows/AI auto-reply are not counted in this MVP.
- **AI replies per month**: only for built-in AI.
- **Trial ended / payment failed (halted)**: sending, adding contacts and AI replies pause; everything stays readable. Paying on the Billing page restores it instantly.
- **Upgrading**: choosing another plan starts a new Razorpay subscription; the old one is cancelled automatically once the new payment succeeds. (No pro-rata refund of the old plan in this MVP.)
- **Custom deal for one customer**: in Supabase **Table Editor → account_subscriptions**, set `limits_override` on their row, e.g. `{"contacts": 20000}`.

## Things not tested live yet

The code builds and passes all automated checks, and the new database migration
was tested on a local Postgres copy. These still need a real run-through with
your accounts: Razorpay checkout + webhooks, Supabase sign-up with the trial
trigger, Meta WhatsApp sending, and built-in AI with a real key.
