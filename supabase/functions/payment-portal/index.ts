import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  calculateInterestCents,
  createPaymentSchedule,
  decimalToCents,
  formatCents,
  parseDateOnly,
} from 'https://raw.githubusercontent.com/Strygwyr00/Lending/main/supabase/functions/payment-reminder/repayment.ts'
import type {
  InterestBasis,
  PaymentFrequency,
  RepaymentTerm,
  ScheduleVersion,
} from 'https://raw.githubusercontent.com/Strygwyr00/Lending/main/supabase/functions/payment-reminder/repayment.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type TokenPayload = { loanId: string; email: string; exp: number }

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
  status: string
  clients: {
    first_name: string
    last_name: string
    email: string | null
    status: string
    archived_at: string | null
  }
}

type Payment = { amount: number | string; scheduled_due_date: string }

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const serviceRoleKey = Deno.env.get('SECRET_KEY')
const tokenSecret = Deno.env.get('PAYMENT_REMINDER_CRON_SECRET')

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function base64UrlToBytes(value: string) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')
  const binary = atob(base64)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

async function verifyToken(token: string): Promise<TokenPayload> {
  if (!tokenSecret) throw new Error('The secure payment link secret is not configured.')
  const parts = token.split('.')
  if (parts.length !== 2) throw new Error('The secure payment link is invalid.')
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(tokenSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    base64UrlToBytes(parts[1]),
    encoder.encode(parts[0]),
  )
  if (!valid) throw new Error('The secure payment link is invalid.')
  const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0]))) as unknown
  if (
    !isRecord(payload)
    || typeof payload.loanId !== 'string'
    || typeof payload.email !== 'string'
    || typeof payload.exp !== 'number'
  ) {
    throw new Error('The secure payment link is invalid.')
  }
  if (payload.exp < Math.floor(Date.now() / 1000)) throw new Error('The secure payment link has expired.')
  return payload as TokenPayload
}

function serviceClient() {
  if (!supabaseUrl || !serviceRoleKey) throw new Error('The payment portal is not configured.')
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

async function readLoan(service: ReturnType<typeof serviceClient>, payload: TokenPayload) {
  const { data, error } = await service
    .from('loans')
    .select('id, client_id, principal_amount, interest_rate, interest_basis, term_months, term_code, payment_frequency, payment_day, schedule_version, disbursed_at, status, clients!inner(first_name, last_name, email, status, archived_at)')
    .eq('id', payload.loanId)
    .in('status', ['active', 'overdue'])
    .not('disbursed_at', 'is', null)
    .maybeSingle()
  if (error) throw error
  const loan = data as unknown as Loan | null
  if (
    !loan
    || loan.clients.archived_at
    || loan.clients.status !== 'approved'
    || loan.clients.email?.trim().toLowerCase() !== payload.email.toLowerCase()
  ) {
    throw new Error('This secure payment link is not available for this loan.')
  }
  return loan
}

async function readPayments(service: ReturnType<typeof serviceClient>, loanId: string) {
  const { data, error } = await service
    .from('payments')
    .select('amount, scheduled_due_date')
    .eq('loan_id', loanId)
    .not('scheduled_due_date', 'is', null)
    .order('scheduled_due_date')
  if (error) throw error
  return (data ?? []) as Payment[]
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

function unpaidInstallments(loan: Loan, payments: Payment[]) {
  const paidByDate = new Map<string, bigint>()
  for (const payment of payments) {
    paidByDate.set(
      payment.scheduled_due_date,
      (paidByDate.get(payment.scheduled_due_date) ?? 0n) + decimalToCents(payment.amount),
    )
  }
  return scheduleForLoan(loan).map((installment) => {
    const paidCents = paidByDate.get(installment.dueDate) ?? 0n
    const remainingCents = paidCents >= installment.amountCents ? 0n : installment.amountCents - paidCents
    return {
      dueDate: installment.dueDate,
      scheduledCents: installment.amountCents,
      paidCents,
      remainingCents,
    }
  }).filter((item) => item.remainingCents > 0n)
}

async function details(token: string) {
  const payload = await verifyToken(token)
  const service = serviceClient()
  const loan = await readLoan(service, payload)
  const payments = await readPayments(service, loan.id)
  const installments = unpaidInstallments(loan, payments)
  const [maribank, gotyme] = await Promise.all([
    service.storage.from('staff-payment-qr').createSignedUrl('maribank.jpg', 600),
    service.storage.from('staff-payment-qr').createSignedUrl('gotyme.jpg', 600),
  ])
  if (maribank.error || gotyme.error || !maribank.data?.signedUrl || !gotyme.data?.signedUrl) {
    throw new Error('The payment QR codes could not be loaded.')
  }
  return {
    loanId: loan.id,
    borrowerName: `${loan.clients.first_name} ${loan.clients.last_name}`.trim(),
    installments: installments.map((item) => ({
      dueDate: item.dueDate,
      scheduled: formatCents(item.scheduledCents),
      paid: formatCents(item.paidCents),
      remaining: formatCents(item.remainingCents),
      remainingCents: item.remainingCents.toString(),
    })),
    qr: { maribank: maribank.data.signedUrl, gotyme: gotyme.data.signedUrl },
  }
}

async function submit(form: FormData) {
  const token = form.get('token')
  const amountText = form.get('amount')
  const dueDate = form.get('scheduled_due_date')
  const proof = form.get('proof')
  if (typeof token !== 'string' || typeof amountText !== 'string' || typeof dueDate !== 'string' || !(proof instanceof File)) {
    throw new Error('Enter an amount, choose an installment, and attach proof of payment.')
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(amountText.trim())) {
    throw new Error('Enter a valid payment amount with no more than two decimal places.')
  }
  const amountCents = decimalToCents(amountText.trim())
  if (amountCents <= 0n) throw new Error('The payment amount must be greater than zero.')
  if (!parseDateOnly(dueDate)) throw new Error('Choose a valid installment due date.')
  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(proof.type)) {
    throw new Error('Proof must be a JPG, PNG, WEBP, or PDF file.')
  }
  if (proof.size > 10 * 1024 * 1024) throw new Error('Proof must be 10 MB or smaller.')

  const payload = await verifyToken(token)
  const service = serviceClient()
  const loan = await readLoan(service, payload)
  const payments = await readPayments(service, loan.id)
  const installment = unpaidInstallments(loan, payments).find((item) => item.dueDate === dueDate)
  if (!installment) throw new Error('That installment is not unpaid.')
  if (amountCents > installment.remainingCents) {
    throw new Error(`The payment amount cannot exceed ${formatCents(installment.remainingCents)}.`)
  }

  const extension = proof.type === 'application/pdf' ? 'pdf'
    : proof.type === 'image/png' ? 'png'
      : proof.type === 'image/webp' ? 'webp' : 'jpg'
  const proofPath = `pending-submissions/${loan.id}/${crypto.randomUUID()}.${extension}`
  const upload = await service.storage.from('loan-payment-proofs').upload(proofPath, proof, {
    contentType: proof.type,
    upsert: false,
  })
  if (upload.error) throw new Error(`Could not upload proof of payment: ${upload.error.message}`)
  const { error } = await service.from('payment_submissions').insert({
    loan_id: loan.id,
    client_id: loan.client_id,
    amount: (amountCents / 100n).toString() + '.' + String(amountCents % 100n).padStart(2, '0'),
    scheduled_due_date: dueDate,
    proof_path: proofPath,
  })
  if (error) {
    await service.storage.from('loan-payment-proofs').remove([proofPath])
    throw error
  }
  return { submitted: true }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)
  try {
    const contentType = request.headers.get('content-type') ?? ''
    if (contentType.includes('multipart/form-data')) {
      return jsonResponse(await submit(await request.formData()))
    }
    const body: unknown = await request.json()
    if (!isRecord(body) || body.action !== 'details' || typeof body.token !== 'string') {
      return jsonResponse({ error: 'A valid secure payment link is required.' }, 400)
    }
    return jsonResponse(await details(body.token))
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'The payment portal request failed.'
    console.error('Payment portal request failed:', cause)
    return jsonResponse({ error: message }, 500)
  }
})
