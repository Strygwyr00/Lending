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

For a new project, run `supabase/schema.sql` in the Supabase SQL Editor. For an existing installation, run `supabase/migrations/20261129000000_loan_repayment_schedules.sql` and then `supabase/migrations/20261129132000_application_terms_and_repayment_periods.sql` before deploying the matching frontend. The latest migration adds signed application-term records and the new term/schedule options without deleting submitted applications.

Applicants choose a 1-week, 2-week, 1-month, or 2-month term. Weekly terms use weekly payments; monthly terms let the applicant choose payments every 15th or monthly from the disbursement date. Applicants must accept the application terms and sign by typing their full name. This acknowledgement records consent for application review and does not state an interest rate or replace the final loan agreement. The signer, terms version, and server-side acceptance time are saved with the client record.

Staff enter the actual disbursement date and confirm the monthly interest rate when approving. The default rate is 10% per month and can be changed in the admin dashboard; it is not shown in the public application terms. Interest is flat and non-compounding on the original principal. Week terms prorate the monthly rate using a 30-day month (`principal × monthly rate × 7 or 14 ÷ 30`); month terms use the corresponding whole-month rate. Installments start after disbursement and divide the expected total as evenly as possible to the cent.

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
