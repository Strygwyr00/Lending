# Haven Lending

A lending application and client review workspace built with React, TypeScript, Vite, and Supabase.

## Routes

- `/` — Public client application: contact information, a government ID and selfie, and loan request details.
- `/admin` — Staff sign-in and the protected application dashboard.

Applicants provide an email address for follow-up; the public form does not create applicant accounts or collect passwords.

## Local development

```powershell
npm.cmd install
npm.cmd run dev
```

Copy `.env.example` to `.env.local` and set your Supabase project URL and public anon key:

```dotenv
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-public-anon-key
```

Restart Vite after changing `.env.local`. Never put a Supabase service-role key in this frontend project.

## Supabase setup

For a new project, run `supabase/schema.sql` in the Supabase SQL Editor. For an existing installation, run `supabase/migrations/20261129000000_loan_repayment_schedules.sql` first; it adds the repayment fields, admin-managed default interest rate, and review function without deleting submitted applications. Apply the migration before deploying frontend changes that use the repayment schedule.

Applicants choose a term in months and a preferred cadence: weekly, monthly on a selected day (1–28), or twice monthly (the 15th and month-end). Staff enter the actual disbursement date and confirm a flat monthly rate when approving. Interest is calculated without compounding on the original principal: `principal × monthly rate × term in months`. Installments start after disbursement and divide the expected total as evenly as possible to the cent.

The admin overview separates disbursed principal from expected repayment and projected interest. These are portfolio projections, not collections or balances: the dashboard does not currently record payments or fees.

Create a staff account in Supabase Authentication. Then promote its profile using the account's user ID:

```sql
update public.profiles
set role = 'admin'
where id = '<staff-auth-user-id>';
```

The public application uses only the anon key. It submits applications through the narrowly scoped database function; applicant records are not publicly readable.

## Render deployment

- Build command: `npm install && npm run build`
- Publish directory: `dist`
- Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`

The included `render.yaml` rewrites client routes to `/index.html`.
