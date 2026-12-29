import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  calculateInterestCents,
  createPaymentSchedule,
  dateOnlyValue,
  decimalToCents,
  formatCents,
  parseDateOnly,
} from './repayment.ts'
import type {
  InterestBasis,
  PaymentFrequency,
  RepaymentTerm,
  ScheduleVersion,
  ScheduledPayment,
} from './repayment.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type Client = {
  first_name: string
  last_name: string
  email: string | null
  archived_at: string | null
  status: string
}

type Loan = {
  id: string
  client_id: string
  principal_amount: number | string
  interest_rate: number | string
  interest_basis: InterestBasis
  term_months: number
  term_code: RepaymentTerm | null
  payment_frequency: PaymentFrequency
  payment_day: number | null
  schedule_version: ScheduleVersion
  disbursed_at: string
  contract_path: string | null
  status: string
  clients: Client
}

type Payment = {
  loan_id: string
  amount: number | string
  scheduled_due_date: string
}

type InstallmentBalance = ScheduledPayment & {
  paidCents: bigint
  remainingCents: bigint
  status: 'Paid' | 'Partially paid' | 'Unpaid'
}

type ReminderCandidate = {
  loan: Loan
  schedule: ScheduledPayment[]
}

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')
const serviceRoleKey = Deno.env.get('SECRET_KEY')
const brevoApiKey = Deno.env.get('BREVO_API_KEY')
const fromEmail = Deno.env.get('PAYMENT_REMINDER_FROM_EMAIL')
const cronSecret = Deno.env.get('PAYMENT_REMINDER_CRON_SECRET')

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function requireConfiguredEnvironment() {
  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    throw new Error('The Supabase function is missing required server configuration. Set SECRET_KEY.')
  }
  if (!brevoApiKey || !fromEmail) {
    throw new Error('Payment email is not configured. Set BREVO_API_KEY and PAYMENT_REMINDER_FROM_EMAIL.')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] ?? character)
}

function manilaDate() {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = new Map(parts.map(({ type, value }) => [type, value]))
  const year = values.get('year')
  const month = values.get('month')
  const day = values.get('day')
  if (!year || !month || !day) throw new Error('Could not determine the Philippines local date.')
  return `${year}-${month}-${day}`
}

function addDays(dateValue: string, days: number) {
  const date = parseDateOnly(dateValue)
  if (!date) throw new Error('The Philippines local date was invalid.')
  return dateOnlyValue(new Date(date.getTime() + days * 86400000))
}

function formatDueDate(dateValue: string) {
  const date = parseDateOnly(dateValue)
  if (!date) throw new Error(`Invalid repayment date: ${dateValue}`)
  return date.toLocaleDateString('en-PH', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function createServiceClient() {
  requireConfiguredEnvironment()
  return createClient(supabaseUrl!, serviceRoleKey!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

async function isAdminRequest(request: Request) {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('The Supabase function is missing required server configuration.')
  }
  const authorization = request.headers.get('authorization')
  if (!authorization?.startsWith('Bearer ')) return false
  const token = authorization.slice('Bearer '.length)
  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: authorization } },
  })
  const { data: userData, error: userError } = await userClient.auth.getUser(token)
  if (userError || !userData.user) return false
  const { data: profile, error: profileError } = await userClient
    .from('profiles')
    .select('role')
    .eq('id', userData.user.id)
    .maybeSingle()
  if (profileError) throw profileError
  return profile?.role === 'admin'
}

async function readLoans(service: ReturnType<typeof createServiceClient>, loanId?: string) {
  const allLoans: Loan[] = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    let query = service
      .from('loans')
      .select('id, client_id, principal_amount, interest_rate, interest_basis, term_months, term_code, payment_frequency, payment_day, schedule_version, disbursed_at, contract_path, status, clients!inner(first_name, last_name, email, archived_at, status)')
      .in('status', ['active', 'overdue'])
      .not('disbursed_at', 'is', null)
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (loanId) query = query.eq('id', loanId)
    const { data, error } = await query
    if (error) throw error
    const page = (data ?? []) as unknown as Loan[]
    allLoans.push(...page)
    if (page.length < pageSize || loanId) break
  }
  return allLoans
}

function scheduleForLoan(loan: Loan) {
  const interestCents = calculateInterestCents(
    loan.principal_amount,
    loan.interest_rate,
    loan.term_months,
    loan.term_code,
    loan.interest_basis,
  )
  const totalCents = decimalToCents(loan.principal_amount) + interestCents
  return createPaymentSchedule(
    loan.disbursed_at,
    loan.payment_frequency,
    loan.payment_day,
    loan.term_months,
    loan.term_code,
    totalCents,
    loan.schedule_version,
  )
}

async function readPayments(
  service: ReturnType<typeof createServiceClient>,
  loanIds: string[],
) {
  const payments: Payment[] = []
  const batchSize = 100
  const pageSize = 1000
  for (let batchOffset = 0; batchOffset < loanIds.length; batchOffset += batchSize) {
    const ids = loanIds.slice(batchOffset, batchOffset + batchSize)
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await service
        .from('payments')
        .select('loan_id, amount, scheduled_due_date')
        .in('loan_id', ids)
        .not('scheduled_due_date', 'is', null)
        .order('loan_id')
        .order('scheduled_due_date')
        .order('id')
        .range(offset, offset + pageSize - 1)
      if (error) throw error
      const page = (data ?? []) as Payment[]
      payments.push(...page)
      if (page.length < pageSize) break
    }
  }
  return payments
}

function buildInstallmentBalances(loan: Loan, schedule: ScheduledPayment[], payments: Payment[]) {
  const paidByDate = new Map<string, bigint>()
  for (const payment of payments) {
    if (payment.loan_id !== loan.id) continue
    paidByDate.set(
      payment.scheduled_due_date,
      (paidByDate.get(payment.scheduled_due_date) ?? 0n) + decimalToCents(payment.amount),
    )
  }
  return schedule.map((installment): InstallmentBalance => {
    const paidCents = paidByDate.get(installment.dueDate) ?? 0n
    const remainingCents = paidCents >= installment.amountCents ? 0n : installment.amountCents - paidCents
    return {
      ...installment,
      paidCents,
      remainingCents,
      status: remainingCents === 0n ? 'Paid' : paidCents > 0n ? 'Partially paid' : 'Unpaid',
    }
  })
}

function validateEmail(loan: Loan) {
  const email = loan.clients.email?.trim()
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('The client does not have a valid email address on file.')
  }
  return email
}

function validateContractPath(loan: Loan) {
  const path = loan.contract_path
  if (!path || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/i.test(path)) {
    throw new Error('A signed loan contract is not available for this loan.')
  }
  return path
}

async function contractAttachment(service: ReturnType<typeof createServiceClient>, loan: Loan) {
  const path = validateContractPath(loan)
  const { data, error } = await service.storage.from('loan-contracts').download(path)
  if (error) throw new Error(`Could not retrieve the signed loan contract: ${error.message}`)
  if (!data) throw new Error('Could not retrieve the signed loan contract.')
  const bytes = new Uint8Array(await data.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return {
    filename: `E-Loan-${loan.id}-signed-contract.pdf`,
    content: btoa(binary),
  }
}

function emailMarkup(
  loan: Loan,
  installments: InstallmentBalance[],
  target: InstallmentBalance,
  paymentUrl: string,
) {
  const borrowerName = `${loan.clients.first_name} ${loan.clients.last_name}`.trim()
  const rows = installments.map((installment, index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${escapeHtml(formatDueDate(installment.dueDate))}</td>
      <td>${escapeHtml(formatCents(installment.amountCents))}</td>
      <td>${escapeHtml(formatCents(installment.paidCents))}</td>
      <td>${escapeHtml(formatCents(installment.remainingCents))}</td>
      <td>${escapeHtml(installment.status)}</td>
    </tr>`).join('')
  const outstandingCents = installments.reduce((total, item) => total + item.remainingCents, 0n)
  const dueDescription = target.dueDate < manilaDate()
    ? `was due on ${formatDueDate(target.dueDate)}`
    : `is due on ${formatDueDate(target.dueDate)}`

  return {
    subject: `Payment reminder for ${loan.id} — ${formatDueDate(target.dueDate)}`,
    html: `
      <p>Hi ${escapeHtml(borrowerName)},</p>
      <p>This is a friendly reminder that the remaining balance of <strong>${escapeHtml(formatCents(target.remainingCents))}</strong> for installment ${installments.indexOf(target) + 1} ${dueDescription}.</p>
      <p>Your total unpaid scheduled balance is <strong>${escapeHtml(formatCents(outstandingCents))}</strong>.</p>
      <p>Loan reference: <strong>${escapeHtml(loan.id)}</strong></p>
      <h2>Repayment summary</h2>
      <table border="1" cellpadding="6" cellspacing="0">
        <thead><tr><th>#</th><th>Due date</th><th>Scheduled</th><th>Paid to date</th><th>Unpaid balance</th><th>Status</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p><a href="${escapeHtml(paymentUrl)}" style="display:inline-block;padding:12px 18px;background:#2b654a;color:#fff;text-decoration:none;border-radius:6px;font-weight:700;">Pay this loan online</a></p>
      <p>The secure payment link opens MariBank and GoTyme QR codes, lets you enter the amount you want to pay, and requires proof of payment. Your submission will be reviewed by E-Loan staff before it is recorded.</p>
      <p>Your original signed loan contract is attached. For your loan status or questions, please contact the lending team and include your loan reference.</p>
      <p>Thank you,<br />E-Loan</p>`,
    text: [
      `Hi ${borrowerName},`,
      '',
      `This is a friendly reminder that the remaining balance of ${formatCents(target.remainingCents)} for installment ${installments.indexOf(target) + 1} ${dueDescription}.`,
      `Your total unpaid scheduled balance is ${formatCents(outstandingCents)}.`,
      `Loan reference: ${loan.id}`,
      '',
      'Repayment summary:',
      ...installments.map((installment, index) =>
        `${index + 1}. Due ${formatDueDate(installment.dueDate)} — scheduled ${formatCents(installment.amountCents)}, paid ${formatCents(installment.paidCents)}, balance ${formatCents(installment.remainingCents)} (${installment.status})`,
      ),
      '',
      `Pay online: ${paymentUrl}`,
      'The secure link opens MariBank and GoTyme QR codes, lets you enter the amount you want to pay, and requires proof of payment. Staff will review the submission before it is recorded.',
      '',
      'Your original signed loan contract is attached. For questions, contact the lending team and include your loan reference.',
      '',
      'Thank you,',
      'E-Loan',
    ].join('\n'),
  }
}

async function paymentUrl(loan: Loan) {
  if (!cronSecret) throw new Error('The secure payment link secret is not configured.')
  const payload = {
    loanId: loan.id,
    email: validateEmail(loan).toLowerCase(),
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
  }
  const encoder = new TextEncoder()
  const payloadBytes = encoder.encode(JSON.stringify(payload))
  const payloadBase64 = btoa(String.fromCharCode(...payloadBytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(cronSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadBase64))
  const signatureBase64 = btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
  return `https://emergencyloan.onrender.com/pay?token=${payloadBase64}.${signatureBase64}`
}

async function sendEmail(
  loan: Loan,
  installments: InstallmentBalance[],
  target: InstallmentBalance,
  service: ReturnType<typeof createServiceClient>,
) {
  if (!brevoApiKey || !fromEmail) {
    throw new Error('Payment email is not configured. Set BREVO_API_KEY and PAYMENT_REMINDER_FROM_EMAIL.')
  }
  const recipient = validateEmail(loan)
  const attachment = await contractAttachment(service, loan)
  const content = emailMarkup(loan, installments, target, await paymentUrl(loan))
  const headers = new Headers({
    'api-key': brevoApiKey,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  })
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sender: { name: 'E-Loan', email: fromEmail },
      to: [{ email: recipient, name: `${loan.clients.first_name} ${loan.clients.last_name}`.trim() }],
      subject: content.subject,
      htmlContent: content.html,
      textContent: content.text,
      attachment: [{ name: attachment.filename, content: attachment.content }],
    }),
  })
  const result: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = isRecord(result) && typeof result.message === 'string'
      ? result.message
      : `Brevo returned HTTP ${response.status}.`
    throw new Error(message)
  }
  const messageId = isRecord(result)
    ? typeof result.messageId === 'string'
      ? result.messageId
      : Array.isArray(result.messageIds) && typeof result.messageIds[0] === 'string'
        ? result.messageIds[0]
        : undefined
    : undefined
  return { id: messageId, recipient }
}

async function sendManualReminder(loanId: string) {
  const service = createServiceClient()
  const loans = await readLoans(service, loanId)
  const loan = loans[0]
  if (!loan || loan.clients.archived_at || loan.clients.status !== 'approved') {
    throw new Error('This loan is not available for payment reminders.')
  }
  if (!loan.contract_path) throw new Error('A signed loan contract is not available for this loan.')
  const schedule = scheduleForLoan(loan)
  if (schedule.length === 0) throw new Error('This loan does not have a valid repayment schedule.')
  const payments = await readPayments(service, [loan.id])
  const installments = buildInstallmentBalances(loan, schedule, payments)
  const target = installments.find(({ remainingCents }) => remainingCents > 0n)
  if (!target) throw new Error('There are no unpaid installment balances to remind the client about.')
  const { recipient } = await sendEmail(loan, installments, target, service)
  return { sent: true, recipient }
}

async function claimAutomaticReminder(
  service: ReturnType<typeof createServiceClient>,
  loan: Loan,
  dueDate: string,
) {
  const { data, error } = await service.rpc('claim_automatic_payment_reminder', {
    p_loan_id: loan.id,
    p_scheduled_due_date: dueDate,
  })
  if (error) throw error
  return data === true
}

async function markAutomaticReminder(
  service: ReturnType<typeof createServiceClient>,
  loanId: string,
  dueDate: string,
  values: { status: 'sent' | 'failed'; providerMessageId?: string; errorMessage?: string },
) {
  const { error } = await service
    .from('automatic_payment_reminders')
    .update({
      status: values.status,
      provider_message_id: values.providerMessageId ?? null,
      error_message: values.errorMessage ?? null,
      sent_at: values.status === 'sent' ? new Date().toISOString() : null,
      attempted_at: new Date().toISOString(),
    })
    .eq('loan_id', loanId)
    .eq('scheduled_due_date', dueDate)
  if (error) throw error
}

async function sendScheduledReminders() {
  const service = createServiceClient()
  const dueDate = addDays(manilaDate(), 2)
  const loans = await readLoans(service)
  const candidates: ReminderCandidate[] = []
  let skipped = 0
  for (const loan of loans) {
    if (loan.clients.archived_at || loan.clients.status !== 'approved') continue
    const schedule = scheduleForLoan(loan)
    const dueInstallment = schedule.find((installment) => installment.dueDate === dueDate)
    if (!dueInstallment) continue
    if (!loan.contract_path || !loan.clients.email?.trim()) {
      skipped += 1
      continue
    }
    candidates.push({ loan, schedule })
  }

  const payments = await readPayments(service, candidates.map(({ loan }) => loan.id))
  const paymentsByLoan = new Map<string, Payment[]>()
  for (const payment of payments) {
    const loanPayments = paymentsByLoan.get(payment.loan_id) ?? []
    loanPayments.push(payment)
    paymentsByLoan.set(payment.loan_id, loanPayments)
  }

  let sent = 0
  const failed: string[] = []
  for (const candidate of candidates) {
    const { loan } = candidate
    const installments = buildInstallmentBalances(
      loan,
      candidate.schedule,
      paymentsByLoan.get(loan.id) ?? [],
    )
    const dueInstallment = installments.find((item) => item.dueDate === dueDate)
    if (!dueInstallment || dueInstallment.remainingCents === 0n) {
      skipped += 1
      continue
    }
    if (!await claimAutomaticReminder(service, loan, dueDate)) {
      skipped += 1
      continue
    }
    try {
      const result = await sendEmail(loan, installments, dueInstallment, service)
      await markAutomaticReminder(service, loan.id, dueDate, {
        status: 'sent',
        providerMessageId: result.id,
      })
      sent += 1
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Unknown email delivery error.'
      try {
        await markAutomaticReminder(service, loan.id, dueDate, {
          status: 'failed',
          errorMessage: message.slice(0, 1000),
        })
      } catch (logError) {
        console.error(`Could not update reminder log for ${loan.id} due ${dueDate}:`, logError)
      }
      console.error(`Payment reminder failed for ${loan.id} due ${dueDate}:`, cause)
      failed.push(loan.id)
    }
  }

  return { sent, skipped, failed }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)

  try {
    requireConfiguredEnvironment()
    const body: unknown = await request.json()
    if (!isRecord(body)) return jsonResponse({ error: 'Invalid request body.' }, 400)

    const suppliedCronSecret = request.headers.get('x-cron-secret')
    if (suppliedCronSecret) {
      if (!cronSecret || suppliedCronSecret !== cronSecret || body.mode !== 'scheduled') {
        return jsonResponse({ error: 'Unauthorized scheduled request.' }, 401)
      }
      const result = await sendScheduledReminders()
      if (result.failed.length > 0) return jsonResponse({ ...result, error: 'Some scheduled payment reminders could not be sent.' }, 502)
      return jsonResponse(result)
    }

    if (!await isAdminRequest(request)) return jsonResponse({ error: 'Only authorized staff can send payment reminders.' }, 403)
    if (typeof body.loanId !== 'string' || !/^LN-[A-Z0-9-]+$/i.test(body.loanId)) {
      return jsonResponse({ error: 'A valid loan reference is required.' }, 400)
    }
    return jsonResponse(await sendManualReminder(body.loanId))
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'The payment reminder could not be sent.'
    console.error('Payment reminder request failed:', cause)
    return jsonResponse({ error: message }, 500)
  }
})
