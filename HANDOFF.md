# WhatsApp CRM SaaS — Handoff notes

_Last updated: 17 December 2026. For the founder (non-technical) and for any AI coding assistant that continues this project._

> **Security:** this file lists **environment variable names only**, never their values. Secrets live in the dashboards of Vercel, Supabase and Meta (and in local, git-ignored `.env.local` files). Never commit `.env*` files, tokens, passwords or API keys to GitHub. `.gitignore` already excludes `.env*` (except `.env.example`).

---

## 1. For the founder: what this is, in plain English

A WhatsApp CRM is a website where a business handles all its WhatsApp customer chats, contacts, sales pipelines, broadcasts and automations in one place.

This project started from a free, open-source WhatsApp CRM called **wacrm** (MIT licence), which was copied ("forked") into your GitHub account. It was then turned into a **paid, multi-tenant SaaS**: many businesses can sign up, each gets its own workspace, and each pays a monthly subscription.

To actually send and receive WhatsApp messages, the CRM must be connected to Meta's official **WhatsApp Cloud API** with a working phone number. That connection is the one piece still blocked (see section 5).

## 2. What's built

- **Base:** fork of the MIT-licensed `wacrm` template. The original copyright notice in `LICENSE` must stay (see `NOTICE`).
- **SaaS features added:**
  - Self sign-up with a **14-day free trial**.
  - **Basic / Pro / Business** plans, with limits enforced on the server.
  - **Razorpay** subscription billing (checkout and webhooks). Not yet tested live.
  - Optional built-in **AI assistant**, metered per account, running on the operator's own AI key.
  - **Super-admin page** for the owner to see all customer businesses.
- **Key files:**
  - Brand config: `src/config/brand.ts` (still defaults to the name "YourBrand"; change it or set the `NEXT_PUBLIC_BRAND_*` variables).
  - Plans and limits: `src/config/plans.ts`.
  - Plain-English setup guide: `MVP-SETUP.md`.
  - Database migrations: `supabase/migrations/` (the SaaS migration is `071`).

## 3. Repository and pull request state

- Repository: `github.com/94karanbir-netizen/wacrm`
- Working branch: `mvp-saas`
- Open **PR #1** (`mvp-saas` → `main`). **The owner needs to merge it** so all the SaaS work lands on `main`.

## 4. Live test infrastructure

All of these are in the owner's own accounts. No secret values are listed here.

| Piece | Details |
| --- | --- |
| Hosting | Vercel project `wacrm-test`, live at https://wacrm-test-olive.vercel.app |
| Database and login | Supabase project `aqkkqvjmqcawpnxgtupu`. Email auto-confirm is **temporarily ON** for testing. One smoke-test user exists. |
| Meta app | "WACRM Test", App ID `1458218786379341` |
| Meta business | "Karanbir Singh", ID `1792797071810842` |
| Own WhatsApp Business Account (WABA) | `2999531040409573` ("Test Messaging Account"), self-owned, currently with no phone numbers |
| System user | `wacrm-bot`, with a permanent (never-expiring) token that has the `whatsapp_business_management` and `whatsapp_business_messaging` permissions |
| Webhook URL | `https://wacrm-test-olive.vercel.app/api/whatsapp/webhook` |

How the CRM stores WhatsApp settings: the phone number ID, WABA ID, access token and verify token are entered in the app under **Settings → WhatsApp**. The verify token is stored encrypted in the database. `META_APP_SECRET` (set in Vercel) is used to verify incoming webhook requests.

## 5. Current blocker and immediate next step

**Blocker:** Meta's free test number sits under a Meta-owned WABA (`1868143160883838`, a Meta "Paid Message Account"). Sending from it fails with:

```
(#10) Viewer cannot access the provided Paid Message Account 1868143160883838
```

The number itself shows as connected and verified, and asset assignment was correct, so the problem appears to be on Meta's side. Retrying later is unlikely to fix it.

**Fix / next step:**
1. Get a spare or new prepaid SIM that is **not** registered on WhatsApp. Do not use the owner's personal WhatsApp number: it would have to be deleted from the WhatsApp app and its chats lost.
2. In Meta, add that number to the self-owned WABA `2999531040409573`, with a display name, and verify it with the SMS code.
3. Register the number for the Cloud API.
4. In the CRM, go to **Settings → WhatsApp** and enter the Phone Number ID, WABA ID, the `wacrm-bot` System User token and a Verify Token. This needs a CRM login.
5. In the Meta app, set the webhook callback URL to the URL above with the same Verify Token, and subscribe to the `messages` field.
6. Send the number a WhatsApp message from another phone and check that the chat appears in the CRM.

## 6. Known small UI bug

`src/app/(auth)/signup/page.tsx` used to always show the "check your email" card after `signUp()`, even when Supabase auto-confirm returns an active `data.session`. The user then had to go to the login page manually.

**Status:** a fix was committed locally on `mvp-saas` on 14 December 2026 (commit `22d8d86`, "fix(auth): redirect to dashboard after signup when Supabase returns a session"). It redirects to the `next` page when `data.session` is present, and only shows the "check your email" card when there is no session. **That commit had not been pushed to GitHub**, so PR #1 did not contain it yet. Check `git log` and the live site to confirm it is pushed and deployed.

## 7. Pre-launch checklist

- [ ] Merge PR #1 into `main`.
- [ ] Turn Supabase email confirmation back **ON**.
- [ ] Delete the smoke-test user in Supabase.
- [ ] Add the Razorpay keys (and plan IDs and webhook secret) in Vercel environment variables.
- [ ] Optionally add an AI provider key in Vercel environment variables.
- [ ] Update `src/config/brand.ts` (name, logo, colour, support email) and `src/config/plans.ts` (plan names, prices, limits).
- [ ] Connect a working WhatsApp number (section 5).
- [ ] Consider turning on two-factor authentication for Vercel, and daily backups in Supabase.

## 8. Environment variables (names only)

Set these in the hosting dashboard (Vercel → project → Settings → Environment Variables). For local development, copy `.env.example` to `.env.local`. See `MVP-SETUP.md` for details.

**Required**
- `NEXT_PUBLIC_SUPABASE_URL` — Supabase dashboard (Project Settings → API)
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase dashboard
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase dashboard (secret)
- `ENCRYPTION_KEY` — generated once; stored in Vercel (secret)
- `META_APP_SECRET` — Meta for Developers → App Settings → Basic (secret; set in Vercel)

**Recommended / optional**
- `META_APP_ID` — Meta dashboard
- `NEXT_PUBLIC_SITE_URL`
- `NEXT_PUBLIC_APP_LOCALE`
- `AUTOMATION_CRON_SECRET` — only for "Wait" steps in automations

**Billing (Razorpay)**
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` — Razorpay dashboard
- `RAZORPAY_PLAN_ID_BASIC`, `RAZORPAY_PLAN_ID_PRO`, `RAZORPAY_PLAN_ID_BUSINESS` — Razorpay dashboard

**Admin**
- `SUPER_ADMIN_EMAILS`

**Built-in AI (optional)**
- `PLATFORM_OPENAI_API_KEY`, `PLATFORM_OPENAI_MODEL`
- `PLATFORM_ANTHROPIC_API_KEY`, `PLATFORM_ANTHROPIC_MODEL`

**Branding (optional overrides of `src/config/brand.ts`)**
- `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_TAGLINE`, `NEXT_PUBLIC_BRAND_LOGO_URL`, `NEXT_PUBLIC_BRAND_PRIMARY_COLOR`, `NEXT_PUBLIC_BRAND_LEGAL_NAME`, `NEXT_PUBLIC_SUPPORT_EMAIL`

Other optional variables documented in `.env.example`: `ENCRYPTION_KEYS`, `META_API_VERSION`, `ALLOWED_INVITE_HOSTS`, `AI_CONTEXT_MESSAGE_LIMIT`, `AI_REQUEST_TIMEOUT_MS`, `AI_PROVIDER_ALLOWED_PRIVATE_HOSTS`, `WHATSAPP_TEMPLATES_DRY_RUN`.

After changing any `NEXT_PUBLIC_…` variable, redeploy.

## 9. Run locally

```
npm install
cp .env.example .env.local   # fill in values from the dashboards; never commit .env.local
npm run dev
npm run build
```
