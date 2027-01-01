import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')
const serviceRoleKey = Deno.env.get('SECRET_KEY')
const brevoApiKey = Deno.env.get('BREVO_API_KEY')
const fromEmail = Deno.env.get('PAYMENT_REMINDER_FROM_EMAIL')

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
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

function formatMoney(value: number | string) {
  const amount = Number(value)
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
  }).format(Number.isFinite(amount) ? amount : 0)
}

async function isAdminRequest(request: Request) {
  if (!supabaseUrl || !supabaseAnonKey) throw new Error('Supabase configuration is missing.')
  const authorization = request.headers.get('authorization')
  if (!authorization?.startsWith('Bearer ')) return false
  const client = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: authorization } },
  })
  const { data: userData, error: userError } = await client.auth.getUser(
    authorization.slice('Bearer '.length),
  )
  if (userError || !userData.user) return false
  const { data: profile, error: profileError } = await client
    .from('profiles')
    .select('role')
    .eq('id', userData.user.id)
    .maybeSingle()
  if (profileError) throw profileError
  return profile?.role === 'admin'
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)

  try {
    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey || !brevoApiKey || !fromEmail) {
      throw new Error('Receipt email configuration is incomplete.')
    }
    if (!await isAdminRequest(request)) return jsonResponse({ error: 'Only authorized staff can send receipts.' }, 403)

    const body: unknown = await request.json()
    if (!isRecord(body) || typeof body.paymentId !== 'string') {
      return jsonResponse({ error: 'A valid payment reference is required.' }, 400)
    }

    const service = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const { data: payment, error: paymentError } = await service
      .from('payments')
      .select('id, loan_id, amount, payment_date, scheduled_due_date, reference, loans!inner(id, clients!inner(first_name, last_name, email, archived_at, status))')
      .eq('id', body.paymentId)
      .maybeSingle()
    if (paymentError) throw paymentError
    if (!payment) return jsonResponse({ error: 'The payment record could not be found.' }, 404)

    const loan = isRecord(payment.loans) ? payment.loans : null
    const client = loan && isRecord(loan.clients) ? loan.clients : null
    const recipient = typeof client?.email === 'string' ? client.email.trim() : ''
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      throw new Error('The client does not have a valid email address on file.')
    }
    if (client?.archived_at || client?.status !== 'approved') {
      throw new Error('This payment is not available for email receipts.')
    }

    const paymentDate = new Date(String(payment.payment_date))
    const issuedAt = new Intl.DateTimeFormat('en-PH', {
      dateStyle: 'medium',
      timeStyle: 'medium',
      timeZone: 'Asia/Manila',
    }).format(paymentDate)
    const dueDate = payment.scheduled_due_date
      ? new Intl.DateTimeFormat('en-PH', {
          dateStyle: 'medium',
          timeZone: 'UTC',
        }).format(new Date(`${String(payment.scheduled_due_date)}T00:00:00Z`))
      : 'Unscheduled'
    const borrowerName = `${String(client.first_name)} ${String(client.last_name)}`.trim()
    const receiptReference = `RCPT-${String(payment.id).replaceAll('-', '').slice(0, 12).toUpperCase()}`

    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoApiKey,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'E-Loan', email: fromEmail },
        to: [{ email: recipient, name: borrowerName }],
        subject: `Payment receipt ${receiptReference} for ${String(payment.loan_id)}`,
        htmlContent: `
          <div style="font-family:Arial,sans-serif;color:#34483a;max-width:620px">
            <h1 style="margin-bottom:4px">E-Loan payment receipt</h1>
            <p style="color:#6d786f">Receipt reference: <strong>${escapeHtml(receiptReference)}</strong></p>
            <p>Hi ${escapeHtml(borrowerName)},</p>
            <p>We received and recorded your payment.</p>
            <table cellpadding="8" cellspacing="0" border="1" style="border-collapse:collapse;width:100%">
              <tr><td>Loan reference</td><td><strong>${escapeHtml(String(payment.loan_id))}</strong></td></tr>
              <tr><td>Amount received</td><td><strong>${escapeHtml(formatMoney(payment.amount))}</strong></td></tr>
              <tr><td>Payment date/time</td><td>${escapeHtml(issuedAt)} (Philippines)</td></tr>
              <tr><td>Applied due date</td><td>${escapeHtml(dueDate)}</td></tr>
              ${payment.reference ? `<tr><td>Payment reference</td><td>${escapeHtml(String(payment.reference))}</td></tr>` : ''}
            </table>
            <p>Keep this email as proof of payment. Please contact E-Loan if you believe any payment detail is incorrect.</p>
            <p>Thank you,<br>E-Loan</p>
          </div>`,
        textContent: [
          'E-Loan payment receipt',
          '',
          `Receipt reference: ${receiptReference}`,
          `Borrower: ${borrowerName}`,
          `Loan reference: ${String(payment.loan_id)}`,
          `Amount received: ${formatMoney(payment.amount)}`,
          `Payment date/time: ${issuedAt} (Philippines)`,
          `Applied due date: ${dueDate}`,
          payment.reference ? `Payment reference: ${String(payment.reference)}` : '',
          '',
          'Keep this email as proof of payment. Please contact E-Loan if any detail is incorrect.',
          '',
          'Thank you,',
          'E-Loan',
        ].filter(Boolean).join('\n'),
      }),
    })

    const result: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const message = isRecord(result) && typeof result.message === 'string'
        ? result.message
        : `Brevo returned HTTP ${response.status}.`
      throw new Error(message)
    }
    return jsonResponse({ sent: true, recipient })
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Unable to send the payment receipt.'
    return jsonResponse({ error: message }, 500)
  }
})
