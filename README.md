# Aitbaar AI (اعتبار)

**A voice-first digital *udhaar* (credit) ledger for Pakistani shopkeepers.**
Bol kar entry karein: just speak in Urdu, Roman Urdu or Punjabi, and Aitbaar writes it in the khata.

> "Ali ne do sau pachaas ka udhaar liya" → **Ali · Udhaar · Rs. 250** saved in the ledger.

---

## Features

- **Voice entry** – record a voice note; Gemini transcribes it and extracts every ledger entry (customer, udhaar/payment, amount, items, confidence). One voice note can contain several entries.
- **Understands Pakistani speech** – Urdu, Roman Urdu, Punjabi or a mix, including spoken numbers like *dhai sau*, *derh sau*, *sawa sau*.
- **Customer khata** – every customer's balance (*baaqi raqam*), credit limit, due dates, full transaction history and partial payments (*qist*).
- **Separate ledger per shop** – each shopkeeper signs in with Google or email/password and only sees their own data (Supabase Row Level Security).
- **Customer payment portal** – shopkeeper shares a private link (valid 30 days); the customer sees only their own balance and the shop's Bank/Easypaisa details, and uploads a payment slip (JPG/PNG/PDF, max 5 MB).
- **Approve before it counts** – a payment is added to the ledger only after the shopkeeper approves the slip.
- **Repayment score** – aggregate on-time repayment score for a phone number, without exposing other shops' transactions.
- **History retention** – records cannot be deleted while a balance is due, and are kept for at least 6 months after settlement.
- **Reminders** and shareable payment links.

## Tech stack

| Layer | Technology |
|---|---|
| Framework | Next.js (App Router), React, TypeScript |
| Styling | Tailwind CSS |
| Database, Auth, Storage | Supabase (PostgreSQL + RLS) |
| AI | Google Gemini via `@google/genai` |
| Validation | Zod |
| Hosting | Vercel |

## External APIs, libraries and tools (disclosure)

**External APIs / services**
- **Google Gemini API** (`gemini-3.5-flash-lite`) – transcribes voice notes and extracts ledger entries.
- **Supabase** – PostgreSQL database, authentication (Google + email/password) and private file storage.
- **Google OAuth** – "Sign in with Google" through Supabase Auth.
- **Vercel** – hosting and deployment.

**Open-source libraries** (see `package.json`)
- `next`, `react`, `react-dom` – application framework
- `@google/genai` – Gemini SDK
- `@supabase/supabase-js` – Supabase client
- `zod` – input/output validation
- `tailwindcss`, `@tailwindcss/turbopack` – styling
- `typescript`, `eslint`, `eslint-config-next` – tooling

**AI coding assistants** were used during development as permitted by the competition rules. The application logic, Supabase schema/RLS policies and payment-portal workflow were built during the competition window (Nov 16 - Nov 28, 2026); see the commit history (first commit: Nov 23, 2026).

## Project structure

```
app/
  page.tsx              Main app (login, ledger, customers, payments)
  api/voice/route.ts    Voice -> structured ledger entries (Gemini)
  pay/[token]/page.tsx  Public customer payment portal
lib/
  prompt.ts             Gemini prompt for parsing voice notes
  supabase.ts           Supabase client
  helpers.ts            Shared helpers
supabase/
  shared-ledger-access.sql
  customer-credit-features.sql
  shop-payment-portal.sql
```

## Getting started

**Requirements:** Node.js 22, a [Supabase](https://supabase.com) project, and a [Gemini API key](https://aistudio.google.com).

```bash
git clone https://github.com/Khansajamal123/aitbaar.git
cd aitbaar
npm install
cp .env.example .env.local      # Windows PowerShell: Copy-Item .env.example .env.local
```

Fill in `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-or-publishable-key
GEMINI_API_KEY=your-gemini-api-key
GEMINI_MODEL=gemini-3.5-flash-lite
```

Run it:

```bash
npm run dev      # http://localhost:3000
```

Production check: `npm run build && npm run start`

## Database setup (Supabase)

In the Supabase **SQL Editor**, run in this order:

1. `supabase/shared-ledger-access.sql` (initial setup, only once)
2. `supabase/customer-credit-features.sql`
3. `supabase/shop-payment-portal.sql` (per-shop isolation, payment portal, proof-upload bucket)

Back up your database before running migrations on existing data.

## Authentication setup

- Keep the **Email** provider enabled; do **not** enable anonymous sign-in.
- **Google sign-in:** create a *Web application* OAuth client in Google Cloud, add `http://localhost:3000` as an authorized JavaScript origin, add the callback URL from Supabase *Authentication -> Providers -> Google* as an authorized redirect URI, and paste the Client ID and Secret into Supabase.
- Add `http://localhost:3000` and your deployed URL under *Authentication -> URL Configuration -> Redirect URLs*.
- Email sign-up needs email confirmation; configure SMTP for reliable delivery, or use Google sign-in.

## Deploy on Vercel

1. Push this repo to GitHub.
2. On Vercel: **Add New -> Project**, import the repo.
3. Framework preset **Next.js**, Node.js **22.x**, default build settings.
4. Add the four environment variables above under **Settings -> Environment Variables**.
5. Deploy, then add the Vercel URL to Supabase Redirect URLs and Google OAuth origins.

## Security notes

- **Never commit `.env.local`** (it is already in `.gitignore`).
- Never put a Supabase `service_role` key in the browser or in any `NEXT_PUBLIC_` variable.
- The Supabase anon key is designed to be public, but only because Row Level Security is enabled. Do not disable RLS.
- A payment link is a sensitive bearer link; share it only with its intended customer.
- A displayed bank number does not initiate or verify a transfer.

## Roadmap

- [ ] Urdu (Nastaliq) UI
- [ ] WhatsApp reminders
- [ ] Export ledger to PDF/Excel

## License

Add a license of your choice (e.g. MIT) or keep the code private.