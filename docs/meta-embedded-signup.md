# Connecting customers' WhatsApp numbers — now and later

## Today (MVP): manual connection

Each customer connects their own WhatsApp Business number by pasting four
values into **Settings → WhatsApp** (unchanged from upstream wacrm):

1. Phone number ID
2. WhatsApp Business Account (WABA) ID
3. A permanent access token (System User token)
4. The registration PIN (production numbers only)

The values come from the customer's own Meta Business account. See
[whatsapp-connection-troubleshooting.md](./whatsapp-connection-troubleshooting.md)
and [multi-waba.md](./multi-waba.md). This works for a pilot but is too
technical for most small businesses, so in practice you (the operator)
will often do it for them on a screen-share.

Plan limit: the schema allows **one WhatsApp number per account**
(`whatsapp_config` is unique per `account_id`). `wabaNumbers` in
`src/config/plans.ts` is therefore 1 on every plan for now.

## Later: one-click "Connect WhatsApp" (Meta Embedded Signup)

> **TODO (blocked on Meta approval):** replace the manual form with Meta
> Embedded Signup. This can only be built after:
>
> 1. Your business is registered and **Meta Business Verification** is approved.
> 2. Your Meta app is approved as a **Tech Provider** (WhatsApp Business
>    Platform → "Become a Tech Provider"), including App Review for the
>    `whatsapp_business_management` and `whatsapp_business_messaging`
>    permissions.
>
> Then the work is roughly:
>
> - Add the Facebook JS SDK and a "Connect WhatsApp" button that launches
>   Embedded Signup (`FB.login` with your `config_id`).
> - New route `/api/whatsapp/embedded-signup` that exchanges the returned
>   code for a business token, reads the shared WABA + phone number IDs,
>   subscribes your app to the WABA's webhooks, registers the number, and
>   saves an encrypted `whatsapp_config` row exactly like the manual form does.
> - Keep the manual form as a fallback.
>
> Code markers: search the codebase for `TODO(embedded-signup)`.

Meta docs: https://developers.facebook.com/docs/whatsapp/embedded-signup
