# E-Loan (Emergency Loan)

A lending application and client review workspace built with React, TypeScript, Vite, and Supabase.

## Routes

- `/` — Public client application: contact information, a selfie holding a government ID, and loan request details.
- `/client` — Borrower status portal: verify the email or Philippine mobile number on an application to view its status, schedule, and recorded payments.
- `/admin` — Staff sign-in and the protected application dashboard.

Applicants must provide a Philippine mobile number; an email address is optional. Borrowers can use either registered contact to request a one-time verification code for the status portal. No password is required.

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

For a new project, run `supabase/schema.sql`, then every file in `supabase/migrations` in filename order in the Supabase SQL Editor. For an existing installation, apply any migrations that have not yet been run, in order. The migrations add private signed contracts, approval separate from disbursement, the post-transfer proof workflow, configurable staff commissions, private staff remittance QR codes, and automatic-reminder tracking.

To enable the borrower portal, enable email and phone OTP sign-in in Supabase Authentication. Set the email OTP template to include `{{ .Token }}`; configure an SMS provider and an SMS template that includes `{{ .Code }}` for phone verification. Phone sign-in uses Philippine numbers in `+63` format internally; applicants continue entering their number as `09XX XXX XXXX`.

The application accepts Philippine mobile numbers in `09XX XXX XXXX` format (11 digits beginning with `09`); email is optional. Applicants see a projected loan quote and PDF agreement, draw their signature on the form, and accept the terms before submitting. The signed PDF is previewed inside the staff review alongside the applicant's identity documents. Projected due dates are estimates; the loan term starts when funds are disbursed. Applicants upload one photo of themselves holding their government ID; new submissions do not upload or store a separate ID image. Returning customers may submit another application; each submission is stored separately and receives its own loan/payment reference.

Applicants choose a 1-week, 2-week, 1-month, or 2-month term and provide either a private GCash/Maya QR image or an e-wallet provider and Philippine mobile number; both are accepted together. Standard rates are 10% per week and 20% per month, calculated as flat, non-compounding interest on the original principal; a custom total rate can also be requested and is included in the signed quote. New weekly loans have one payment at maturity, whether the term is one or two weeks. New monthly loans are paid every 15 days, producing two or four payments for one- or two-month terms. Existing loans retain their recorded schedule.

The standard quote is 10% per week and 20% per month: a 2-week term totals 20%, and a 2-month term totals 40%. Interest is flat and non-compounding on the original principal. Applicants can request a custom total rate; the exact rate and projected repayments are included in the contract they sign. Staff see that signed rate and projection by default. If staff choose a custom rate during approval, it overrides the saved repayment rate and projection; the signed PDF remains unchanged and is clearly identified as such in the review. Existing loans retain their original calculation.

After disbursement, staff can download a PDF loan invoice with the borrower, approved interest rate, repayment terms, scheduled installments, payment status, terms and conditions, and signature lines. Each loan's existing `LN-` ID is shown as its loan/payment reference in the staff dashboard and invoice; borrowers should include it when paying. The agreement and e-signature process should be reviewed for compliance with applicable Philippine laws before use.

Staff approve or decline applications after reviewing the signed agreement. Applications submitted before this workflow was installed do not have a signed contract; ask those applicants to submit a new application before approval. Approval does not start the repayment term. After sending funds, staff record the actual disbursement date and attach a JPG, PNG, WEBP, or PDF proof (up to 10 MB); this activates the loan and starts its schedule. Signed contracts, disbursement proofs, payment proofs, and payout QR images are stored in private buckets and can only be viewed by authorized staff. Upload the owner's `maribank.jpg` and `gotyme.jpg` QR images to the private `staff-payment-qr` bucket's root so staff can open them from each installment's Record payment form. The form records the installment's remaining balance when staff attach proof and submit; the payment date is set automatically. Each installment keeps its full collection, commission, and owner-share figures visible after payment; paid-to-date, remaining balance, and proof indicate collection progress. Payment proofs are stored in the private `loan-payment-proofs` bucket. The Overview dashboard and Client directory flag unpaid installments that are due within three days or overdue; reminders are calculated from each loan's schedule and recorded collections. The Client directory also displays each disbursed loan's next unpaid due date and remaining installment amount.

The Payments dashboard lists each collection with the borrower's name, loan/payment reference, amount, dates, and receipt reference; click its Attached proof status to open the proof in a new tab. Payment and disbursement proofs remain accessible from loan details as well. Payment totals are shown per installment; portfolio projections do not deduct collections or include fees.

Staff can send a payment reminder from a disbursed loan's details. The email attaches the original signed contract and includes a current installment-by-installment summary of amounts paid, unpaid balances, and payment status. An hourly Supabase scheduled job sends the same email two calendar days before each unpaid due date in Philippines time; successful reminders are recorded once per loan and due date, and failed deliveries are retried while the installment is still in that two-day window.

To enable reminder email:

1. Deploy the Edge Function with `supabase functions deploy payment-reminder`.
2. In Supabase Dashboard > Edge Functions > Secrets, set `BREVO_API_KEY`, `PAYMENT_REMINDER_FROM_EMAIL` (a verified Brevo sender), and `PAYMENT_REMINDER_CRON_SECRET` (a unique random secret). Supabase supplies the function's URL, anon key, and service-role key automatically. Never put the Brevo API key, cron secret, or service-role key in frontend variables.
3. Brevo SMTP settings configured under Supabase Auth are for authentication messages such as OTP codes. The Edge Function cannot reuse those SMTP settings; add a Brevo API key as a function secret for transactional reminders and contract attachments.
4. Enable the `pg_cron`, `pg_net`, and Vault extensions in Supabase. Add these three secrets in Vault: `payment_reminder_project_url` (your `https://<project-ref>.supabase.co` URL), `payment_reminder_anon_key` (the project's anon key), and `payment_reminder_cron_secret` (the same value as the Edge Function secret).
5. Run this once in the Supabase SQL Editor to schedule an hourly check. The Edge Function uses the Philippines time zone when deciding which installment is two days away.

```sql
select cron.schedule(
  'payment-reminder-hourly',
  '0 * * * *',
  $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'payment_reminder_project_url')
      || '/functions/v1/payment-reminder',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'payment_reminder_anon_key'),
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'payment_reminder_anon_key'),
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'payment_reminder_cron_secret')
    ),
    body := '{"mode":"scheduled"}'::jsonb
  );
  $job$
);
```

Admins can archive applicants from their application details and restore them from History to the active application list. Archived records, submitted identity photos, and dated notes remain available in History until restored; archived records cannot be hard-deleted through the database. Notes are append-only and receive their timestamp and author from the database.

The staff Commission view sets the default commission for new loans (30% initially). Each loan's commission is calculated from its interest, and the owner share is the remainder. Changing the default does not change existing loans.

Create a staff account in Supabase Authentication. Then promote its profile using the account's user ID:

```sql
update public.profiles
set role = 'admin'
where id = '<staff-auth-user-id>';
```

The public application uses only the anon key. It submits applications through the narrowly scoped database function; applicant records are not publicly readable. The client status portal verifies possession of the email address or mobile number through Supabase OTP before calling a restricted database function. That function returns only the verified contact's loan summary and payment records; it does not expose identity documents, addresses, payout details, or proof files.

## Render deployment

- Build command: `npm install && npm run build`
- Publish directory: `dist`
- Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`

The included `render.yaml` rewrites client routes to `/index.html`.
