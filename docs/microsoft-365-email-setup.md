# Contact form email via Microsoft 365 (Outlook)

The website's contact form sends each enquiry **from** the firm's Outlook mailbox (`OUTLOOK_SENDER`) **to** the
enquiries inbox (`CONTACT_EMAIL`). It uses Microsoft Graph with delegated OAuth: no SMTP, no Gmail, no Nodemailer, no
PowerShell and no third-party email service. Everything below is done in a web browser.

## How it works

1. **Once:** the mailbox owner opens `/admin/outlook` on the website and signs in with Microsoft. Microsoft asks them to
   allow the app to *send mail as you* and *maintain access* (a refresh token).
2. The website checks the sign-in before keeping anything:
   - the request is genuine (state and PKCE);
   - the account is in the firm's tenant;
   - the account **is `OUTLOOK_SENDER`**.

   Any other account is refused. It then stores the refresh token, **encrypted** (AES-256-GCM), in Redis.
3. **Every enquiry:** the server gets a fresh access token from the stored refresh token, then calls
   `POST https://graph.microsoft.com/v1.0/me/sendMail`. The email:
   - is an HTML email containing every form field;
   - is addressed To `CONTACT_EMAIL`;
   - has Reply-To set to the visitor's address;
   - is saved in the sender's Sent Items.

   Visitors never sign in.
4. The visitor sees **"Inquiry Received"** only after Microsoft answers `202 Accepted`. Any failure shows a "please try
   again" message with the firm's phone and email.

> **202 Accepted is not proof of delivery.** It means Exchange Online queued the message. Only a message in the inbox
> proves delivery. If delivery fails, a non-delivery report arrives in the sender's mailbox.

**Why the earlier version failed with 403.** The earlier version used *app-only* access (client credentials). Its token
carried no mail permission (`roles: []`), and Exchange had no scoped grant for the mailbox either, so every send got
`403 ErrorAccessDenied: Access is denied. Check credentials and try again.` The delegated sign-in above replaces that
design. It gives the app the mailbox owner's own permission to send, and nothing more. No organisation-wide
`Mail.Send` is granted.

**Security:**
- Tokens never reach the browser, URLs or logs.
- Logs contain only error codes and Microsoft request IDs, never what the visitor typed.
- The admin page is available only after signing in as `OUTLOOK_SENDER`. Its session is an encrypted, HttpOnly cookie
  that lasts 2 hours.
- Spam protection:
  - A hidden trap field. If it's filled in and the form was sent too fast, it's a bot: nothing is sent. If it's filled
    in at a normal pace (for example by a browser's autofill), the enquiry is still delivered, with the subject starting
    `[Possible spam]`.
  - A minimum time to fill in the form (3 seconds). Anyone faster is asked to send the form again.
  - Rate limits, shared across all servers through Redis: 5 enquiries per 10 minutes per visitor, and at most 200 emails
    a day from the form in total.

## What you need

| Step | Who / where |
|---|---|
| Entra app settings (steps 1 to 3) | A Microsoft 365 admin: Global Administrator, or Application Administrator / Cloud Application Administrator |
| Vercel storage and variables (steps 4 to 6) | Vercel project owner or member |
| Connect Outlook (step 7) | The person who can sign in as `OUTLOOK_SENDER` |

## 1. Replace the client secret (required)

The previous client secret was exposed, so it must not be used again.

1. Go to [entra.microsoft.com](https://entra.microsoft.com) → **Entra ID → App registrations** → **Crest Line Website
   Contact Form** → **Certificates & secrets → Client secrets → New client secret**.
2. Enter a description (for example `website-2026-12`) and an expiry (Microsoft recommends under 12 months). Select **Add**.
3. Copy the **Value** immediately; it is shown once. Don't copy the Secret ID.
4. Put it in Vercel as `MS_CLIENT_SECRET` (step 5) and in your local `.env`.
5. **Delete the old secret** from the list. Stored Outlook connections keep working: refresh tokens belong to the app,
   not to one particular secret.

Set a reminder before the new secret expires. When it expires, sending stops and the logs show `AADSTS7000222`.

## 2. Add the redirect URIs

In the same app registration → **Authentication**. (The **Add a Redirect URI** link on the Overview page opens the
same place.)

1. Open the **Redirect URI configuration** tab → **Add Redirect URI** → choose the **Web** platform. (Older layout:
   **Add a platform** → **Web**.)
2. Enter `https://crest-kite-advisory-website.vercel.app/api/admin/outlook/callback` and select **Configure**.
3. Add a second **Web** redirect URI the same way, for local development:
   `http://localhost:3000/api/admin/outlook/callback`
4. Leave the implicit grant / hybrid flow options (access tokens, ID tokens) **unticked**. If the page shows **Save**,
   select it.

Redirect URIs must match exactly and are case-sensitive: `https`, the host, the path and no trailing slash. Microsoft
ignores the port number for `localhost`, so one localhost entry is enough. Preview deployments get a different URL each
time, so Connect Outlook works only on the URIs listed here. See "Preview deployments" below.

## 3. Set the API permissions

In the same app registration → **API permissions**:

1. **Add a permission → Microsoft Graph → Delegated permissions** and tick:
   - `Mail.Send`
   - `User.Read`
   - `offline_access`
   - `openid`
   - `profile`

   Select **Add permissions**.
2. Under **Configured permissions**, make sure there are **no "Application" type** permissions, in particular no
   Application `Mail.Send` (*Send mail as any user*). If one is listed:
   - if its status says *Granted for …*, first select **⋯ → Revoke admin consent → Yes, remove**;
   - then select **⋯ → Remove permission**.
3. **Don't** select **Grant admin consent for …**: that approves the permissions for every user in the organisation.
   The mailbox owner consents for themselves only, in step 7.

## 4. Add persistent storage in Vercel (Redis)

Vercel Functions keep no files between requests, so the encrypted connection is kept in a small Redis database from the
Vercel Marketplace. (Vercel's own "KV" product has been retired; Upstash is its replacement.)

1. Open [vercel.com/marketplace/upstash](https://vercel.com/marketplace/upstash) (or Vercel dashboard →
   **Integrations → Browse Marketplace → Upstash**) → **Install**, and choose **Upstash for Redis**.
2. Create a database on the **free** plan. Pick a primary region close to your Functions (for example Washington, D.C.,
   `iad1`, if you haven't changed the Functions region) and a name such as `crestline-website`.
3. **Connect Project**: choose this project and the **Production** environment. Add **Preview** only if you'll test
   there. Leave **Development** unticked; if the dialog offers **Sensitive** under the advanced options, turn it on.
4. This adds `KV_REST_API_URL`, `KV_REST_API_TOKEN` and a few related variables to the project automatically. The
   website uses only those two.

Production and Preview keep separate records (keys are prefixed with the environment), even when they share one
database. The free plan keeps data on disk and allows 500,000 commands a month, far more than a contact form uses.

## 5. Set the environment variables in Vercel

Vercel → project → **Settings → Environment Variables**. Add each variable for **Production** (and for **Preview** if you
use Preview deployments). Never prefix any of them with `NEXT_PUBLIC_`.

| Name | Value | Type |
|---|---|---|
| `MS_TENANT_ID` | Directory (tenant) ID from the app's Overview page | Config |
| `MS_CLIENT_ID` | Application (client) ID from the app's Overview page | Config |
| `MS_CLIENT_SECRET` | The new secret **Value** from step 1 | **Secret** |
| `OUTLOOK_SENDER` | `arun@crestlineft.com` | Config |
| `CONTACT_EMAIL` | `arun@crestlineft.com` | Config |
| `OUTLOOK_TOKEN_ENCRYPTION_KEY` | A new random value, at least 32 characters (see below) | **Secret** |
| `CRON_SECRET` | A new random value, at least 16 characters | **Secret** |

- **Type:** choose **Secret** for the three secret values (older dashboards call it **Sensitive**). A Secret can't be
  read back after saving, only replaced.
- **Random values:** use your password manager's generator (letters and digits, 40 or more characters). Use different
  values for Production and Preview. Don't reuse the value in your local `.env`.
- If you change `OUTLOOK_TOKEN_ENCRYPTION_KEY` later, the stored connection can't be read any more. Connect Outlook again
  (step 7).
- Delete any old `GMAIL_USER` / `GMAIL_APP_PASSWORD` variables. That Gmail app password was exposed, so also revoke it
  in the Google account: [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).

## 6. Redeploy

Variable changes apply only to **new** deployments: **Deployments → ⋯ (latest Production deployment) → Redeploy**, or
push a commit. The redeploy also activates the weekly token refresh (`vercel.json` → `/api/cron/outlook-refresh`,
Mondays around 05:00 UTC, Production only).

## 7. Connect Outlook (once)

1. Open **https://crest-kite-advisory-website.vercel.app/admin/outlook**: exactly this address, not a
   deployment-specific `…vercel.app` address, because Microsoft only returns to the registered address. The page isn't
   linked from the site and isn't indexed by search engines.
2. Select **Sign in with Microsoft & connect Outlook** and sign in as **arun@crestlineft.com**.
3. Microsoft shows the permissions (*Send mail as you*, *Maintain access to data you have given it access to*, *Sign you
   in and read your profile*). Select **Accept**. As a Global Administrator you may also see **Consent on behalf of your
   organization**; leave it **unticked**, because only this one account needs to consent.
4. You return to the admin page, which should say **Outlook is connected**.

If it says something else, the message explains why. For example, *That Microsoft account isn't the website's configured
sending mailbox* means you signed in with another account. If Microsoft shows **Need admin approval** instead of the
permission list, see "If your organisation blocks user consent" below.

## 8. Test

1. On the admin page, select **Send test email**. "Microsoft accepted the test email" means Graph answered 202.
2. Check the **arun@crestlineft.com** inbox for `[TEST] Website contact form email test`. Only the message arriving
   proves delivery.
3. Then submit one real test through the website's contact form. Use the name `TEST-<date>-<initials>` and entity
   `TEST - please ignore`, plus an address you can read. Check:
   - exactly one email arrives, from arun@crestlineft.com, showing every field;
   - **Reply** addresses the email you entered.

## Local development

1. Your local `.env` (git-ignored) needs the same five Microsoft values plus its own `OUTLOOK_TOKEN_ENCRYPTION_KEY`.
   Redis isn't needed: `npm run dev` stores the encrypted connection in `.data/dev-store.json`, which is git-ignored.
2. Make sure `http://localhost:3000/api/admin/outlook/callback` is registered (step 2).
3. Open http://localhost:3000/admin/outlook and connect Outlook. A local connection sends **real** email.

To make testing quicker, `npm run dev` drops the rate limits and the minimum fill time. When a send fails, the form adds
a *Developer note* explaining why. Vercel deployments and `next start` keep every protection and never show the note.

Mock tests (no network, no email): `npm test`.

## Preview deployments

Entra only accepts the exact redirect URIs you registered, and each Preview deployment has its own URL. So Connect
Outlook doesn't work on a Preview URL unless you register it too. On Preview the form shows its "try again" message until
Outlook is connected there. To test on Preview, add that deployment's
`https://<preview-host>/api/admin/outlook/callback` to step 2 temporarily, then remove it afterwards.

## Day-to-day

- **Status:** `/admin/outlook` shows the connected account, when it was connected and the last token refresh.
- **Reconnect required:** Microsoft's refresh tokens last 90 days and are replaced on every use (the website stores each
  new one), so regular use never runs out. Microsoft ends the connection early when:
  - an admin resets the password in the Microsoft 365 admin center;
  - someone selects **Revoke sessions** for the account in Entra;
  - the account's own password change may also end it;
  - consent is removed;
  - a Conditional Access policy demands a fresh sign-in.

  The form then shows its "try again" message, and the logs say `Outlook is unavailable (reconnect_required …)`. Open
  `/admin/outlook` and sign in again; it takes a minute.
- **Weekly refresh:** Vercel Cron calls `/api/cron/outlook-refresh` on Production every Monday (on the Hobby plan, at
  some point within that hour). This renews the 90-day token even when the form is quiet. Vercel sends `CRON_SECRET`
  with each call; requests without it are refused. If you add Vercel Firewall rules, exclude that path from rules that
  block or challenge traffic.
- **Disconnect:** the **Disconnect** button deletes the stored connection immediately. To also cut Microsoft's side, use
  either of these:
  - Entra → **Users** → the account → **Revoke sessions**. This also signs the account out of its other apps and
    devices.
  - Delete the app's client secret. The website then stops sending until a new secret is configured.
- **Changing `OUTLOOK_SENDER`:** the old connection stops being used straight away. Connect again as the new account.

## Troubleshooting

Look in Vercel → the deployment → **Logs** for lines starting `[contact]` or `[outlook]`.

| Log says | Meaning | Fix |
|---|---|---|
| `Email is not configured (X is missing)` | A variable isn't set for this environment, or there was no redeploy after setting it | Steps 5 and 6 |
| `persistent storage is not connected (KV_REST_API_URL …)` | Redis isn't connected to this environment | Step 4, then redeploy |
| `Outlook is unavailable (not_connected …)` | Nobody has connected Outlook yet in this environment | Step 7 |
| `Outlook is unavailable (reconnect_required … invalid_grant AADSTS…)` | Microsoft ended the connection (see "Reconnect required") | Step 7 again |
| `Outlook is unavailable (config … AADSTS7000215)` or `(… AADSTS7000222)` | Wrong or expired `MS_CLIENT_SECRET` | Step 1, then steps 5 and 6 |
| `Outlook is unavailable (wrong_account …)` | `OUTLOOK_SENDER` changed after connecting | Step 7 with the new account |
| `Sending failed (graph: status=403 …)` | Microsoft refused this mailbox (for example a mailbox without an Exchange Online licence) | Check the account has a mailbox; quote the `requestId` to Microsoft support |
| `Sending failed (graph: status=429 …)` | Microsoft throttling | Wait; it clears on its own |
| `Dropped a likely automated submission (…)` | The spam checks caught a bot | Nothing to do |
| `Submission came faster than a person can type (…)` | Sent within 3 seconds; the visitor was asked to send it again | Nothing to do |
| `Daily sending cap reached (200 enquiries in 24 hours)` | Unusually many enquiries today, probably a spam run. Visitors see "try again" until the 24-hour window ends | Check the mailbox for spam; the limit is `CONTACT_DAILY_RULE` in `src/lib/rate-limit.ts` |
| Admin page: *Microsoft rejected the app's settings* | Redirect URI not registered, wrong client ID or secret | Steps 1, 2 and 5 |
| Microsoft's page: `AADSTS50011` (redirect URI mismatch) | The admin page was opened on an address that isn't registered | Use the address in step 7, or register it (step 2) |
| Microsoft's page: **Need admin approval** | The organisation blocks user consent | See below |

## If your organisation blocks user consent

Usually not needed. Microsoft shows **Need admin approval** at step 7 only if the mailbox account isn't an administrator
**and** the organisation blocks user consent. Then a Global Administrator can approve the app for **this one account
only**. Don't use **Grant admin consent** or the organisation-wide checkbox, because those cover every user.

1. Open [Graph Explorer](https://developer.microsoft.com/graph/graph-explorer) and sign in as a Global Administrator.
   Whenever it asks for consent, leave **Consent on behalf of your organization** unticked.
2. Find three IDs by running these `GET` requests, one at a time, and copy the `id` from each response:
   - **App:** `https://graph.microsoft.com/v1.0/servicePrincipals(appId='<MS_CLIENT_ID>')?$select=id`
   - **Microsoft Graph:** `https://graph.microsoft.com/v1.0/servicePrincipals(appId='00000003-0000-0000-c000-000000000000')?$select=id`
   - **Mailbox user:** `https://graph.microsoft.com/v1.0/users/arun@crestlineft.com?$select=id`

   If Graph Explorer reports missing permissions, open its **Modify permissions** tab and consent to the permission it
   names (`Application.Read.All`, `User.Read.All`).
3. Switch to `POST` with the URL `https://graph.microsoft.com/v1.0/oauth2PermissionGrants`. Consent to
   `DelegatedPermissionGrant.ReadWrite.All` if asked. Send this request body:

   ```json
   {
     "clientId": "<App id>",
     "consentType": "Principal",
     "principalId": "<Mailbox user id>",
     "resourceId": "<Microsoft Graph id>",
     "scope": "openid profile offline_access User.Read Mail.Send"
   }
   ```

   `"consentType": "Principal"` limits the approval to that one user. Never use `AllPrincipals`.
4. Go back to step 7 and connect Outlook again.
