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

For a new project, run `supabase/schema.sql` in the Supabase SQL Editor. For an existing installation, run `supabase/migrations/20261129000000_loan_repayment_schedules.sql`, `supabase/migrations/20261129132000_application_terms_and_repayment_periods.sql`, `supabase/migrations/20261129140000_total_loan_interest_and_15_day_schedule.sql`, `supabase/migrations/20261129150000_archive_applicants_and_notes.sql`, `supabase/migrations/20261129151000_restore_archived_applicants.sql`, `supabase/migrations/20261129152000_philippine_contact_and_selfie_only.sql`, `supabase/migrations/20261129153000_loan_invoices_and_payment_proofs.sql`, `supabase/migrations/20261129171000_checkbox_terms_without_typed_signature.sql`, `supabase/migrations/20261201172000_payout_schedules_and_disbursement_proofs.sql`, `supabase/migrations/20261201185000_monthly_15_day_intervals_only.sql`, and `supabase/migrations/20261203154500_client_status_portal.sql` in order before deploying the matching frontend. These migrations preserve submitted applications while adding application-term acceptance, applicant history, private payout details, revised repayment schedules for new loans, private payment/disbursement proofs, and verified client status access.

To enable the borrower portal, enable email and phone OTP sign-in in Supabase Authentication. Set the email OTP template to include `{{ .Token }}`; configure an SMS provider and an SMS template that includes `{{ .Code }}` for phone verification. Phone sign-in uses Philippine numbers in `+63` format internally; applicants continue entering their number as `09XX XXX XXXX`.

The application accepts Philippine mobile numbers in `09XX XXX XXXX` format (11 digits beginning with `09`); email is optional. Applicants accept the application terms with a checkbox; no typed full-name signature is requested. Acceptance time and terms version are recorded by the server, and historical typed signatures remain available for older applications. Applicants upload one photo of themselves holding their government ID; new submissions do not upload or store a separate ID image. Returning customers may submit another application; each submission is stored separately and receives its own loan/payment reference.

Applicants choose a 1-week, 2-week, 1-month, or 2-month term and provide either a private GCash/Maya QR image or an e-wallet provider and Philippine mobile number; both are accepted together. New weekly loans have one payment at maturity, whether the term is one or two weeks. New monthly loans are paid every 15 days, producing two or four payments for one- or two-month terms. Existing loans retain their recorded schedule. Application terms record checkbox consent for review and do not state an interest rate or replace the final loan agreement. The terms version and server-side acceptance time are saved with the client record.

Staff enter the actual disbursement date and the total interest percentage for each application when approving it. For example, a 30% rate on ₱10,000 adds ₱3,000 interest for a total repayment of ₱13,000, regardless of whether the term is one week or two months. Interest is flat and non-compounding on the original principal; equal installments divide the total repayment as evenly as possible to the cent. Existing loans retain their original monthly-rate calculation.

Once a loan is approved, staff can download a PDF loan invoice with the borrower, approved interest rate, repayment terms, scheduled installments, payment status, terms and conditions, and signature lines for both parties. Each loan's existing `LN-` ID is shown as its loan/payment reference in the staff dashboard and invoice; borrowers should include it when paying. The PDF is an administrative template and should be reviewed for compliance with applicable Philippine laws before use.

Staff must attach a JPG, PNG, WEBP, or PDF proof (up to 10 MB) when approving a loan and recording funds disbursed. Disbursement proofs are stored in the private `loan-disbursement-proofs` bucket. Staff can also record full or partial collections against scheduled installments with a receipt proof stored in the private `loan-payment-proofs` bucket. Applicant payout QR images are stored separately in the private `loan-payout-details` bucket. Only authorized staff can view these records. The Overview dashboard and Client directory flag unpaid installments that are due within three days or overdue; reminders are calculated from each loan's schedule and recorded collections. The Client directory also displays each disbursed loan's next unpaid due date and remaining installment amount.

The Payments dashboard lists each collection with the borrower's name, loan/payment reference, amount, dates, and receipt reference; click its Attached proof status to open the proof in a new tab. Payment and disbursement proofs remain accessible from loan details as well. Payment totals are shown per installment; portfolio projections do not deduct collections or include fees.

Admins can archive applicants from their application details and restore them from History to the active application list. Archived records, submitted identity photos, and dated notes remain available in History until restored; archived records cannot be hard-deleted through the database. Notes are append-only and receive their timestamp and author from the database.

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
