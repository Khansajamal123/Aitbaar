# Aitbaar AI

A voice-first udhaar ledger built with Next.js, Supabase, and Gemini.

## Run locally

Use Node.js 22, then install dependencies:

```powershell
npm install
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
```

Add your real credentials to `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-or-publishable-key
GEMINI_API_KEY=your-gemini-api-key
GEMINI_MODEL=gemini-3.5-flash-lite
```

Get the Supabase URL and anon/publishable key from your project's API settings,
and create a Gemini API key in Google AI Studio. The Supabase URL must be a URL,
not a key. Never put a Supabase `service_role` key in a `NEXT_PUBLIC_` variable.
`.env.local` is ignored by Git; do not upload or share it.

Start the app and open http://localhost:3000:

```powershell
npm run dev
```

To check a production build locally:

```powershell
npm run build
npm run start
```

## Deploy on Vercel

Import the project from its Git repository. Do not upload `node_modules`,
`.next`, or `.env.local`. In Vercel **Settings → Environment Variables**, add
the four variables above for each environment you deploy. Select Node.js 22.x,
use the Next.js framework preset, and leave the build command and output
directory at their defaults. Redeploy after changing environment variables.

## Configure ledger access

Shopkeepers can create an account in the app with Google or email/password; no
SMS provider is required. Email sign-up asks for password confirmation. Each
Auth user owns a separate shop ledger. Keep the Email provider enabled and do
not enable anonymous sign-in.

To enable Google sign-in, create a **Web application** OAuth client in Google
Cloud. Add your app origin (for local development, `http://localhost:3000`) as
an authorized JavaScript origin. Add the callback URL shown on the Supabase
**Authentication → Providers → Google** page as an authorized redirect URI.
Enter the Google Client ID and Client Secret on that Supabase provider page,
then allow `http://localhost:3000` and your deployed app origin under
**Authentication → URL Configuration → Redirect URLs**. Do not expose the
Client Secret in app code or `NEXT_PUBLIC_` variables.

Email/password sign-up requires email confirmation by default on hosted
Supabase. Configure SMTP for reliable confirmation emails; Supabase's built-in
email service has sending restrictions. Google sign-in is the simpler option
when no SMTP service is configured.

Run the SQL scripts in the Supabase SQL Editor, in this order:

1. If not already applied, run
   [`supabase/shared-ledger-access.sql`](./supabase/shared-ledger-access.sql)
   and [`supabase/customer-credit-features.sql`](./supabase/customer-credit-features.sql).
   The first script is only the initial shared-ledger setup; do not re-run it
   after tenant isolation is enabled.
2. Run
   [`supabase/shop-payment-portal.sql`](./supabase/shop-payment-portal.sql).
   This adds per-shop data isolation, email/password shop login support, payment
   account settings, tokenized payment links, and a private proof-upload bucket.
   The migration assumes the existing `customers`, `transactions`, `reminders`,
   `customer_balances`, and `customer_trust` objects from the earlier setup.
3. If the migration detects old shared-ledger rows, importing them is optional.
   A shopkeeper starting a new shop can choose **Nayi shop shuru karein** in
   the app and does not need Supabase access or a claim code. Only the original
   owner importing the old shared records needs the one-time code. Retrieve it
   in the Supabase SQL Editor:

   ```sql
   select claim_code
   from public.legacy_ledger_claim_codes
   where claimed_at is null;
   ```

   In the app, choose **Purana shared ledger import karein** and enter the code.
   Treat it as a credential; it can only be used once. Do not paste it into chat
   or commit it.

If you already ran an earlier phone-login version of this migration, back up
the database and run the updated script again so its legacy-claim function
accepts email-based accounts.

The six-month history-retention rule blocks deletion while a balance is due and
for at least six months after settlement. Phone-matched repayment scores show
only aggregate, due-date-based on-time repayment data; shops cannot see another
shop's individual transactions.

The phone-matched on-time score uses dated credit entries: payments made by the
final due date count, with amounts applied to the oldest due credit first.
Entries without due dates are not included in the score. The app shows only an
aggregate score and profile count, not another shop's transaction details.

Shopkeepers can set their bank/Easypaisa receiving details in **Payment
settings**. A customer payment link reveals only that customer's outstanding
balance and the configured receiving details. The customer uploads a private
JPG, PNG, or PDF slip; it remains pending until the shopkeeper approves it.
Approval records the payment in the ledger. A payment link is a sensitive
bearer link: share it only with its intended customer. A displayed bank number
does not initiate or verify a transfer.

Never put a Supabase `service_role` key in the browser or a `NEXT_PUBLIC_`
variable. Review the SQL migration before running it in production and use
Supabase backups before changing existing customer data or access policies.
