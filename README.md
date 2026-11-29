# Haven Lending

A responsive lending management web app with a public client application gateway and a separate admin dashboard.

## Routes

- `/` - Client application gateway
- `/admin` - Admin dashboard

## Local development

```powershell
npm.cmd install
npm.cmd run dev
```

Copy `.env.example` to `.env.local` and add your Supabase project URL and anon key:

```dotenv
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-public-anon-key
```

Restart Vite after changing `.env.local`. Never add the Supabase service-role key to this frontend project.

## Supabase setup

Run `supabase/schema.sql` in the Supabase SQL Editor. It creates profiles, client applications, loans, payments, row-level security policies, and a private `loan-documents` storage bucket.

Create the admin account under Supabase Authentication, copy its user ID, then run:

```sql
update public.profiles set role = 'admin' where id = '<admin-auth-user-id>';
```

## Render deployment

- Build command: `npm install && npm run build`
- Publish directory: `dist`
- Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`

Add a Render rewrite from `/*` to `/index.html` for React Router routes.
