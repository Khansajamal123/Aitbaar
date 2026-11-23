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
GEMINI_MODEL=gemini-2.5-flash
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

Enable anonymous sign-ins in Supabase Authentication if the app should sign in
users anonymously.
