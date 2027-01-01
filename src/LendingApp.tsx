import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, Route, Routes } from 'react-router-dom'
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Archive,
  Banknote,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  FileCheck2,
  FileImage,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Mail,
  MapPin,
  Percent,
  Phone,
  QrCode,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import type { PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { clientPortalSupabase, supabase } from './lib/supabase'

type ClientStatus = 'pending' | 'approved' | 'rejected'
type RepaymentTerm = `${number}_week` | `${number}_weeks` | `${number}_month` | `${number}_months`
type InterestBasis = 'monthly' | 'total'
type PaymentFrequency = 'weekly' | 'every_15_days' | 'fifteenth' | 'monthly' | 'monthly_day' | 'twice_monthly'
type PayoutProvider = 'GCash' | 'Maya' | 'Bank QR Code'
type ScheduleVersion = 'legacy' | 'fixed-interval-v1' | 'fixed-interval-v2'
type LoanStatus = 'pending' | 'active' | 'overdue' | 'paid' | 'defaulted'
type AdminView = 'Overview' | 'Applications' | 'Clients' | 'Payments' | 'Commission' | 'Settings' | 'History'

type ClientRecord = {
  id: string
  first_name: string
  last_name: string
  full_name: string
  contact_number: string
  email: string | null
  address: string
  valid_id_url: string | null
  selfie_with_id_url: string | null
  payout_provider: PayoutProvider | null
  payout_account_number: string | null
  payout_qr_path: string | null
  terms_signer_name: string | null
  terms_version: string | null
  terms_accepted_at: string | null
  archived_at: string | null
  status: ClientStatus
  created_at: string
}

type ClientNote = {
  id: string
  client_id: string
  note: string
  created_at: string
}

type LoanRecord = {
  id: string
  client_id: string
  principal_amount: number | string
  interest_rate: number | string
  interest_basis: InterestBasis
  staff_commission_rate: number | string
  term_months: number
  term_code: RepaymentTerm | null
  payment_frequency: PaymentFrequency
  payment_day: number | null
  schedule_version: ScheduleVersion
  disbursed_at: string | null
  disbursement_proof_path: string | null
  contract_path: string | null
  contract_signed_name: string | null
  contract_signed_at: string | null
  purpose: string | null
  status: LoanStatus
  created_at: string
  clients: ClientRecord
}

type FormValues = {
  firstName: string
  lastName: string
  phone: string
  email: string
  address: string
  amount: string
  term: RepaymentTerm | ''
  termCount: string
  termUnit: 'weeks' | 'months'
  paymentFrequency: PaymentFrequency
  purpose: string
  payoutProvider: PayoutProvider | ''
}

type ScheduledPayment = {
  dueDate: string
  amountCents: bigint
}

type PaymentRecord = {
  id: string
  loan_id: string
  amount: number | string
  payment_date: string
  scheduled_due_date: string | null
  reference: string | null
  proof_path: string | null
  recorded_by: string | null
  created_at: string
}

type PaymentSubmission = {
  id: string
  loan_id: string
  client_id: string
  amount: string
  scheduled_due_date: string
  proof_path: string
  status: 'pending' | 'approved' | 'rejected'
  submitted_at: string
}

type DuePaymentRecord = Pick<PaymentRecord, 'loan_id' | 'amount' | 'scheduled_due_date'>

type DueReminder = {
  application: LoanRecord
  dueDate: string
  remainingCents: bigint
  daysUntilDue: number
}

type ApplicationSortOption =
  | 'newest'
  | 'oldest'
  | 'nearest-due'
  | 'overdue'
  | 'most-paid'
  | 'least-paid'
  | 'largest-loan'
  | 'smallest-loan'
  | 'status'

type PaymentSortOption =
  | 'paid-newest'
  | 'paid-oldest'
  | 'amount-largest'
  | 'amount-smallest'
  | 'due-nearest'
  | 'borrower'

type ClientPortalPayment = {
  amount: string
  payment_date: string
  scheduled_due_date: string | null
  reference: string | null
}

type ClientPortalLoan = {
  loan_id: string
  client_name: string
  application_status: ClientStatus
  loan_status: LoanStatus
  principal_amount: string
  interest_rate: string
  interest_basis: InterestBasis
  term_months: number
  term_code: RepaymentTerm | null
  payment_frequency: PaymentFrequency
  payment_day: number | null
  schedule_version: ScheduleVersion
  disbursed_at: string | null
  created_at: string
  payments: ClientPortalPayment[]
}

type NewScheduledPayment = {
  dueDate: string
  amount: string
  paymentDate: string
  scheduledAmountCents: bigint
  scheduledPayments: ScheduledPayment[]
  proof: File
}

type DocumentLinks = {
  applicationId: string
  validId?: string
  selfie?: string
  payoutQr?: string
  disbursementProof?: string
  contract?: string
}

const initialForm: FormValues = {
  firstName: '',
  lastName: '',
  phone: '',
  email: '',
  address: '',
  amount: '',
  term: '1_week',
  termCount: '1',
  termUnit: 'weeks',
  paymentFrequency: 'weekly',
  purpose: '',
  payoutProvider: '',
}

const allowedSelfieTypes = ['image/jpeg', 'image/png', 'image/webp']
const allowedPaymentProofTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
const maxFileSize = 10 * 1024 * 1024
const dueSoonDays = 3

function formatPhilippineContactNumber(value: string) {
  const digits = value.replace(/\D/g, '').slice(0, 11)
  if (digits.length <= 4) return digits
  if (digits.length <= 7) return `${digits.slice(0, 4)} ${digits.slice(4)}`
  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`
}

function isValidPhilippineContactNumber(value: string) {
  return /^09\d{9}$/.test(value.replace(/\D/g, ''))
}

function displayContactNumber(value: string) {
  return isValidPhilippineContactNumber(value) ? formatPhilippineContactNumber(value) : value
}

function parseClientPortalLoans(value: unknown): ClientPortalLoan[] {
  if (!Array.isArray(value)) throw new Error('The loan status response was invalid. Please try again.')
  return value.map((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new Error('The loan status response was invalid. Please try again.')
    }
    const loan = entry as Record<string, unknown>
    const loanId = loan.loan_id
    const clientName = loan.client_name
    const applicationStatus = loan.application_status
    const loanStatus = loan.loan_status
    const principalAmount = loan.principal_amount
    const interestRate = loan.interest_rate
    const interestBasis = loan.interest_basis
    const termMonths = loan.term_months
    const termCode = loan.term_code
    const paymentFrequency = loan.payment_frequency
    const paymentDay = loan.payment_day
    const scheduleVersion = loan.schedule_version
    const disbursedAt = loan.disbursed_at
    const createdAt = loan.created_at
    const paymentRecords = loan.payments
    const isClientStatus = (status: unknown): status is ClientStatus =>
      status === 'pending' || status === 'approved' || status === 'rejected'
    const isLoanStatus = (status: unknown): status is LoanStatus =>
      status === 'pending' || status === 'active' || status === 'overdue' || status === 'paid' || status === 'defaulted'
    const isInterestBasis = (basis: unknown): basis is InterestBasis => basis === 'monthly' || basis === 'total'
    const isPaymentFrequency = (frequency: unknown): frequency is PaymentFrequency =>
      frequency === 'weekly'
      || frequency === 'every_15_days'
      || frequency === 'fifteenth'
      || frequency === 'monthly'
      || frequency === 'monthly_day'
      || frequency === 'twice_monthly'
    const isScheduleVersion = (version: unknown): version is ScheduleVersion =>
      version === 'legacy' || version === 'fixed-interval-v1' || version === 'fixed-interval-v2'
    const validatedTermCode = termCode === null
      ? null
      : typeof termCode === 'string' && isRepaymentTerm(termCode)
        ? termCode
        : undefined
    const validatedPaymentDay = paymentDay === null
      ? null
      : typeof paymentDay === 'number'
        ? paymentDay
        : undefined
    const validatedDisbursedAt = typeof disbursedAt === 'string'
      ? disbursedAt
      : disbursedAt === null
        ? null
        : undefined
    const validatedPaymentFrequency = isPaymentFrequency(paymentFrequency) ? paymentFrequency : undefined
    const validatedScheduleVersion = isScheduleVersion(scheduleVersion) ? scheduleVersion : undefined
    if (
      typeof loanId !== 'string'
      || typeof clientName !== 'string'
      || !isClientStatus(applicationStatus)
      || !isLoanStatus(loanStatus)
      || typeof principalAmount !== 'string'
      || typeof interestRate !== 'string'
      || !isInterestBasis(interestBasis)
      || typeof termMonths !== 'number'
      || validatedTermCode === undefined
      || validatedPaymentFrequency === undefined
      || validatedPaymentDay === undefined
      || validatedScheduleVersion === undefined
      || validatedDisbursedAt === undefined
      || typeof createdAt !== 'string'
      || !Array.isArray(paymentRecords)
    ) {
      throw new Error('The loan status response was invalid. Please try again.')
    }
    const payments = paymentRecords.map((payment): ClientPortalPayment => {
      if (typeof payment !== 'object' || payment === null) {
        throw new Error('The loan status response was invalid. Please try again.')
      }
      const record = payment as Record<string, unknown>
      const amount = typeof record.amount === 'string' ? record.amount : undefined
      const paymentDate = typeof record.payment_date === 'string' ? record.payment_date : undefined
      const scheduledDueDate = typeof record.scheduled_due_date === 'string'
        ? record.scheduled_due_date
        : record.scheduled_due_date === null
          ? null
          : undefined
      const reference = typeof record.reference === 'string'
        ? record.reference
        : record.reference === null
          ? null
          : undefined
      if (
        amount === undefined
        || paymentDate === undefined
        || scheduledDueDate === undefined
        || reference === undefined
      ) {
        throw new Error('The loan status response was invalid. Please try again.')
      }
      return {
        amount,
        payment_date: paymentDate,
        scheduled_due_date: scheduledDueDate,
        reference,
      }
    })
    return {
      loan_id: loanId,
      client_name: clientName,
      application_status: applicationStatus,
      loan_status: loanStatus,
      principal_amount: principalAmount,
      interest_rate: interestRate,
      interest_basis: interestBasis,
      term_months: termMonths,
      term_code: validatedTermCode,
      payment_frequency: validatedPaymentFrequency,
      payment_day: validatedPaymentDay,
      schedule_version: validatedScheduleVersion,
      disbursed_at: validatedDisbursedAt,
      created_at: createdAt,
      payments,
    }
  })
}

function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message
  if (
    typeof error === 'object'
    && error !== null
    && 'message' in error
    && typeof error.message === 'string'
  ) {
    return error.message
  }
  return fallback
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

async function getFunctionErrorMessage(error: Error) {
  if (!('context' in error) || !(error.context instanceof Response)) return error.message
  try {
    const body: unknown = await error.context.clone().json()
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
      return body.error
    }
  } catch {
    return error.message
  }
  return error.message
}

function moneyToDecimal(value: string) {
  const normalized = value.trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error('Enter an amount with no more than two decimal places.')
  }
  const [whole, fraction = ''] = normalized.split('.')
  return `${BigInt(whole).toString()}.${fraction.padEnd(2, '0')}`
}

function decimalToCents(value: number | string) {
  const normalized = String(value).trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error('A monetary value must have no more than two decimal places.')
  }
  const [whole, fraction = ''] = normalized.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

function formatCents(cents: bigint) {
  const absolute = cents < 0n ? -cents : cents
  const whole = (absolute / 100n).toLocaleString('en-PH')
  const fraction = String(absolute % 100n).padStart(2, '0')
  return `${cents < 0n ? '-' : ''}₱${whole}.${fraction}`
}

function centsToInput(cents: bigint) {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}

function pesos(value: number | string) {
  return formatCents(decimalToCents(value))
}

function rateLabel(value: number | string) {
  const rateCents = decimalToCents(value)
  return `${rateCents / 100n}.${String(rateCents % 100n).padStart(2, '0')}%`
}

function isValidCommissionRate(value: string) {
  return /^\d{1,3}(?:\.\d{1,2})?$/.test(value) && decimalToCents(value) <= 10000n
}

function isValidStandardRate(value: string) {
  return /^\d{1,3}(?:\.\d{1,2})?$/.test(value) && decimalToCents(value) <= 99999n
}

function calculateInterestCents(
  principal: number | string,
  interestRate: number | string,
  termMonths: number,
  termCode?: RepaymentTerm | null,
  interestBasis: InterestBasis = 'monthly',
) {
  const termDays = interestBasis === 'monthly'
    ? isWeeklyTerm(termCode) ? termCountValue(termCode as RepaymentTerm) * 7 : null
    : null
  const numerator = decimalToCents(principal) * decimalToCents(interestRate) * BigInt(
    interestBasis === 'total' ? 1 : termDays ?? termMonths,
  )
  const denominator = interestBasis === 'total' || termDays === null ? 10000n : 300000n
  return (numerator + denominator / 2n) / denominator
}

function calculateCommissionCents(interestCents: bigint, commissionRate: number | string) {
  const rateBasisPoints = decimalToCents(commissionRate)
  return (interestCents * rateBasisPoints + 5000n) / 10000n
}

function allocateCommissionAcrossPayments(totalCommissionCents: bigint, scheduledPayments: ScheduledPayment[]) {
  const totalScheduledCents = scheduledPayments.reduce((total, payment) => total + payment.amountCents, 0n)
  if (totalScheduledCents <= 0n) return new Map<string, bigint>()

  let cumulativeScheduledCents = 0n
  let allocatedCommissionCents = 0n
  return new Map(scheduledPayments.map((payment) => {
    cumulativeScheduledCents += payment.amountCents
    const cumulativeCommissionCents = (
      totalCommissionCents * cumulativeScheduledCents + totalScheduledCents / 2n
    ) / totalScheduledCents
    const paymentCommissionCents = cumulativeCommissionCents - allocatedCommissionCents
    allocatedCommissionCents = cumulativeCommissionCents
    return [payment.dueDate, paymentCommissionCents]
  }))
}

function parseDateOnly(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [, yearText, monthText, dayText] = match
  const year = Number(yearText)
  const month = Number(monthText) - 1
  const day = Number(dayText)
  const date = new Date(Date.UTC(year, month, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null
  return date
}

function dateOnlyValue(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

function formatDateOnly(value: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const date = parseDateOnly(value)
  return date ? date.toLocaleDateString('en-PH', { ...options, timeZone: 'UTC' }) : value
}

function localDateInputValue() {
  const today = new Date()
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
}

function localPaymentTimestamp(dateValue: string) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue)
  if (!parts) throw new Error('Unable to determine the payment date.')
  const now = new Date()
  const date = new Date(
    Number(parts[1]),
    Number(parts[2]) - 1,
    Number(parts[3]),
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
    now.getMilliseconds(),
  )
  return date.toISOString()
}

function addMonthsClamped(date: Date, months: number) {
  const monthIndex = date.getUTCFullYear() * 12 + date.getUTCMonth() + months
  const year = Math.floor(monthIndex / 12)
  const month = monthIndex % 12
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)))
}

function termMonthsValue(termCode: RepaymentTerm) {
  const match = /^(\d+)_(weeks?|months?)$/.exec(termCode)
  if (!match) return 1
  return match[2].startsWith('month') ? Number(match[1]) : 1
}

function isRepaymentTerm(value: string): value is RepaymentTerm {
  const match = /^(\d+)_(weeks?|months?)$/.exec(value)
  if (!match) return false
  const count = Number(match[1])
  const unit = match[2]
  return unit.startsWith('week') ? count >= 1 && count <= 520 : count >= 1 && count <= 120
}

function termCountValue(termCode: RepaymentTerm) {
  const match = /^(\d+)_(weeks?|months?)$/.exec(termCode)
  return match ? Number(match[1]) : 1
}

function isWeeklyTerm(termCode: RepaymentTerm | null) {
  return Boolean(termCode && /_weeks?$/.test(termCode))
}

function termLabel(termCode: RepaymentTerm | null, termMonths: number) {
  if (termCode) {
    const match = /^(\d+)_(weeks?|months?)$/.exec(termCode)
    if (match) {
      const count = Number(match[1])
      const unit = match[2].startsWith('week') ? 'week' : 'month'
      return `${count} ${unit}${count === 1 ? '' : 's'}`
    }
  }
  return `${termMonths} ${termMonths === 1 ? 'month' : 'months'}`
}

function createPaymentSchedule(
  disbursedAt: string,
  frequency: PaymentFrequency,
  paymentDay: number | null,
  termMonths: number,
  termCode: RepaymentTerm | null,
  totalCents: bigint,
  scheduleVersion: ScheduleVersion = 'legacy',
): ScheduledPayment[] {
  const start = parseDateOnly(disbursedAt)
  if (!start) return []
  if (scheduleVersion === 'fixed-interval-v2') {
    const isWeekly = isWeeklyTerm(termCode)
    const intervalDays = isWeekly ? 7 : 15
    const installmentCount = isWeekly ? termCountValue(termCode as RepaymentTerm) : termMonths * 2
    if (installmentCount < 1) return []
    const count = BigInt(installmentCount)
    const baseCents = totalCents / count
    const extraCents = totalCents % count
    return Array.from({ length: installmentCount }, (_, index) => ({
      dueDate: dateOnlyValue(new Date(start.getTime() + intervalDays * (index + 1) * 86400000)),
      amountCents: baseCents + (BigInt(index) < extraCents ? 1n : 0n),
    }))
  }
  if (scheduleVersion === 'fixed-interval-v1') {
    const isWeekly = isWeeklyTerm(termCode)
    const intervalDays = isWeekly ? 7 : frequency === 'every_15_days' ? 15 : 30
    const installmentCount = isWeekly
      ? termCountValue(termCode as RepaymentTerm)
      : termMonths * (frequency === 'every_15_days' ? 2 : 1)
    if (installmentCount < 1) return []
    const count = BigInt(installmentCount)
    const baseCents = totalCents / count
    const extraCents = totalCents % count
    return Array.from({ length: installmentCount }, (_, index) => ({
      dueDate: dateOnlyValue(new Date(start.getTime() + intervalDays * (index + 1) * 86400000)),
      amountCents: baseCents + (BigInt(index) < extraCents ? 1n : 0n),
    }))
  }
  const termDays = isWeeklyTerm(termCode)
    ? termCountValue(termCode as RepaymentTerm) * 7
    : frequency === 'every_15_days'
      ? termMonths * 30
      : null
  const maturity = termDays === null
    ? addMonthsClamped(start, termMonths)
    : new Date(start.getTime() + termDays * 86400000)
  const dates: Date[] = []

  if (frequency === 'weekly') {
    for (let date = new Date(start.getTime() + 7 * 86400000); date <= maturity; date = new Date(date.getTime() + 7 * 86400000)) {
      dates.push(date)
    }
  } else if (frequency === 'every_15_days') {
    for (let date = new Date(start.getTime() + 15 * 86400000); date <= maturity; date = new Date(date.getTime() + 15 * 86400000)) {
      dates.push(date)
    }
  } else if (frequency === 'fifteenth') {
    for (let offset = 0; offset <= termMonths; offset += 1) {
      const monthIndex = start.getUTCFullYear() * 12 + start.getUTCMonth() + offset
      const date = new Date(Date.UTC(Math.floor(monthIndex / 12), monthIndex % 12, 15))
      if (date > start && date <= maturity) dates.push(date)
    }
  } else if (frequency === 'monthly') {
    for (let offset = 1; offset <= termMonths; offset += 1) {
      const date = addMonthsClamped(start, offset)
      if (date <= maturity) dates.push(date)
    }
  } else if (frequency === 'monthly_day' && paymentDay !== null && paymentDay >= 1 && paymentDay <= 28) {
    for (let offset = 0; offset <= termMonths; offset += 1) {
      const monthIndex = start.getUTCFullYear() * 12 + start.getUTCMonth() + offset
      const date = new Date(Date.UTC(Math.floor(monthIndex / 12), monthIndex % 12, paymentDay))
      if (date > start && date <= maturity) dates.push(date)
    }
  } else if (frequency === 'twice_monthly') {
    for (let offset = 0; offset <= termMonths; offset += 1) {
      const monthIndex = start.getUTCFullYear() * 12 + start.getUTCMonth() + offset
      const year = Math.floor(monthIndex / 12)
      const month = monthIndex % 12
      const monthEnd = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
      for (const day of [15, monthEnd]) {
        const date = new Date(Date.UTC(year, month, day))
        if (date > start && date <= maturity) dates.push(date)
      }
    }
  }

  dates.sort((left, right) => left.getTime() - right.getTime())
  const uniqueDates = dates.filter((date, index) => index === 0 || date.getTime() !== dates[index - 1].getTime())
  if (uniqueDates.length === 0) return []

  const installmentCount = BigInt(uniqueDates.length)
  const baseCents = totalCents / installmentCount
  const extraCents = totalCents % installmentCount
  return uniqueDates.map((date, index) => ({
    dueDate: dateOnlyValue(date),
    amountCents: baseCents + (BigInt(index) < extraCents ? 1n : 0n),
  }))
}

function paymentFrequencyLabel(frequency: PaymentFrequency, paymentDay: number | null, scheduleVersion: ScheduleVersion = 'legacy') {
  if (frequency === 'weekly') return scheduleVersion === 'legacy' ? 'Weekly' : 'One payment at term end'
  if (frequency === 'every_15_days') return 'Every 15 days'
  if (frequency === 'fifteenth') return 'Every 15th of the month'
  if (frequency === 'monthly' && scheduleVersion === 'fixed-interval-v1') return 'Every 30 days'
  if (frequency === 'monthly' && scheduleVersion === 'fixed-interval-v2') return 'Every 15 days'
  if (frequency === 'monthly') return 'Monthly from disbursement date'
  if (frequency === 'twice_monthly') return 'Twice monthly (15th & month-end)'
  if (paymentDay === null) return 'Monthly'
  const lastTwoDigits = paymentDay % 100
  const suffix = lastTwoDigits >= 11 && lastTwoDigits <= 13
    ? 'th'
    : paymentDay % 10 === 1
      ? 'st'
      : paymentDay % 10 === 2
        ? 'nd'
        : paymentDay % 10 === 3
          ? 'rd'
          : 'th'
  return `Monthly on the ${paymentDay}${suffix}`
}

function initials(firstName: string, lastName: string) {
  return `${firstName.trim().charAt(0)}${lastName.trim().charAt(0)}`.toUpperCase()
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link className="brand" to="/" aria-label="E-Loan home">
      <span className="brand-mark"><CircleDollarSign size={19} strokeWidth={1.8} /></span>
      {!compact && <span>E-Loan<span className="brand-light"> Emergency Loan</span></span>}
    </Link>
  )
}

function StepIndicator({ step }: { step: number }) {
  const items = ['Your details', 'Verify identity', 'Your loan']
  return (
    <ol className="step-indicator" aria-label="Application progress">
      {items.map((item, index) => {
        const number = index + 1
        const complete = step > number
        return (
          <li className={step === number ? 'current' : complete ? 'complete' : ''} key={item}>
            <span className="step-number">{complete ? <Check size={14} /> : number}</span>
            <span className="step-label">{item}</span>
          </li>
        )
      })}
    </ol>
  )
}

type ContractPdfInput = {
  borrowerName: string
  principalCents: bigint
  term: RepaymentTerm
  rateDescription: string
  interestCents: bigint
  totalCents: bigint
  schedule: ScheduledPayment[]
  signatureDataUrl?: string
}

async function createLoanContractPdf(input: ContractPdfInput) {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  const margin = 17
  const contentWidth = pageWidth - margin * 2
  const php = (cents: bigint) => formatCents(cents).replace('₱', 'PHP ')
  let y = 42

  pdf.setFillColor(36, 80, 57)
  pdf.rect(0, 0, pageWidth, 34, 'F')
  pdf.setTextColor(255, 255, 255)
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(16)
  pdf.text('Conditional Loan Agreement', pageWidth / 2, 15, { align: 'center' })
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8.5)
  pdf.text('Projected terms for applicant review', pageWidth / 2, 23, { align: 'center' })

  const drawSectionHeading = (title: string, top: number) => {
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(8)
    pdf.setTextColor(43, 101, 74)
    pdf.text(title.toUpperCase(), margin, top + 3)
    pdf.setDrawColor(225, 232, 223)
    pdf.setLineWidth(0.3)
    pdf.line(margin, top + 5, margin + contentWidth, top + 5)
    return top + 9
  }

  pdf.setTextColor(112, 126, 115)
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(6.5)
  pdf.text('PREPARED FOR', margin, y)
  pdf.text('PREPARED ON', pageWidth - margin, y, { align: 'right' })
  const borrowerLines = pdf.splitTextToSize(input.borrowerName, contentWidth - 50)
  pdf.setTextColor(41, 58, 46)
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(10)
  pdf.text(borrowerLines, margin, y + 7)
  pdf.setTextColor(52, 69, 57)
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8)
  pdf.text(new Date().toLocaleDateString('en-PH', { day: 'numeric', month: 'long', year: 'numeric' }), pageWidth - margin, y + 7, { align: 'right' })
  y += 12 + Math.max(0, borrowerLines.length - 1) * 4

  y = drawSectionHeading('Loan summary', y)
  const metricGap = 4
  const metricWidth = (contentWidth - metricGap * 2) / 3
  const metricHeight = 22
  const metrics: Array<[string, string, boolean]> = [
    ['REQUESTED PRINCIPAL', php(input.principalCents), false],
    ['PROJECTED INTEREST', php(input.interestCents), false],
    ['TOTAL PROJECTED REPAYMENT', php(input.totalCents), true],
  ]
  metrics.forEach(([label, value, highlighted], index) => {
    const x = margin + index * (metricWidth + metricGap)
    pdf.setDrawColor(225, 232, 223)
    pdf.setFillColor(...(highlighted ? [237, 244, 235] as [number, number, number] : [248, 250, 247] as [number, number, number]))
    pdf.roundedRect(x, y, metricWidth, metricHeight, 2, 2, 'FD')
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(6.3)
    pdf.setTextColor(112, 126, 115)
    pdf.text(label, x + 3, y + 6)
    pdf.setFontSize(10.5)
    pdf.setTextColor(...(highlighted ? [36, 80, 57] as [number, number, number] : [41, 58, 46] as [number, number, number]))
    pdf.text(value, x + 3, y + 15)
  })
  y += metricHeight + 5

  const detailGap = 4
  const termWidth = 42
  const rateWidth = contentWidth - termWidth - detailGap
  const detailHeight = 17
  const termX = margin
  const rateX = termX + termWidth + detailGap
  ;[termX, rateX].forEach((x) => {
    pdf.setDrawColor(225, 232, 223)
    pdf.setFillColor(255, 255, 255)
    pdf.roundedRect(x, y, x === termX ? termWidth : rateWidth, detailHeight, 2, 2, 'FD')
  })
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(6.5)
  pdf.setTextColor(112, 126, 115)
  pdf.text('TERM', termX + 3, y + 6)
  pdf.text('INTEREST RATE', rateX + 3, y + 6)
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8.5)
  pdf.setTextColor(41, 58, 46)
  pdf.text(termLabel(input.term, termMonthsValue(input.term)), termX + 3, y + 12)
  pdf.text(pdf.splitTextToSize(input.rateDescription, rateWidth - 6), rateX + 3, y + 12)
  y += detailHeight + 5

  y = drawSectionHeading('Projected repayment schedule', y)
  const tableHeaderHeight = 7
  pdf.setFillColor(239, 244, 237)
  pdf.roundedRect(margin, y, contentWidth, tableHeaderHeight, 1.5, 1.5, 'F')
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(6.5)
  pdf.setTextColor(78, 96, 82)
  pdf.text('PAYMENT', margin + 4, y + 4.7)
  pdf.text('DUE DATE', margin + 26, y + 4.7)
  pdf.text('AMOUNT DUE', pageWidth - margin - 4, y + 4.7, { align: 'right' })
  y += tableHeaderHeight
  const footerHeight = 16
  const tableRowHeight = 8
  const startSchedulePage = () => {
    drawPageFooter()
    pdf.addPage()
    y = 22
    pdf.setFillColor(239, 244, 237)
    pdf.roundedRect(margin, y, contentWidth, tableHeaderHeight, 1.5, 1.5, 'F')
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(6.5)
    pdf.setTextColor(78, 96, 82)
    pdf.text('PAYMENT', margin + 4, y + 4.7)
    pdf.text('DUE DATE', margin + 26, y + 4.7)
    pdf.text('AMOUNT DUE', pageWidth - margin - 4, y + 4.7, { align: 'right' })
    y += tableHeaderHeight
  }
  const drawPageFooter = () => {
    pdf.setDrawColor(225, 232, 223)
    pdf.line(margin, pageHeight - 11, margin + contentWidth, pageHeight - 11)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(6)
    pdf.setTextColor(125, 137, 127)
    pdf.text('Projected terms remain subject to lender approval and actual disbursement.', margin, pageHeight - 6)
  }
  input.schedule.forEach((payment, index) => {
    if (index > 0 && index % 20 === 0) startSchedulePage()
    const rowHeight = tableRowHeight
    if (index % 2 === 1) {
      pdf.setFillColor(250, 251, 249)
      pdf.rect(margin, y, contentWidth, rowHeight, 'F')
    }
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(8)
    pdf.setTextColor(52, 69, 57)
    pdf.text(String(index + 1).padStart(2, '0'), margin + 4, y + 5.2)
    pdf.text(formatDateOnly(payment.dueDate, { day: 'numeric', month: 'long', year: 'numeric' }), margin + 26, y + 5.2)
    pdf.setFont('helvetica', 'bold')
    pdf.text(php(payment.amountCents), pageWidth - margin - 4, y + 5.2, { align: 'right' })
    pdf.setDrawColor(232, 237, 230)
    pdf.line(margin, y + rowHeight, margin + contentWidth, y + rowHeight)
    y += rowHeight
  })
  y += 5

  if (y + 80 > pageHeight - footerHeight) {
    pdf.addPage()
    y = 22
  }
  y = drawSectionHeading('Important terms', y)
  const clauses = [
    ['Approval', 'This is a projected agreement, not a loan approval. The lender must review and approve your application before any funds are sent.'],
    ['Interest', 'The projected interest is calculated as a flat amount on the original principal. It does not compound.'],
    ['Start date and payment dates', 'The dates above are estimates. Your loan term begins when funds are actually disbursed. If disbursement is delayed, due dates shift accordingly; the rate and repayment amounts stay the same unless you and the lender agree in writing to updated terms.'],
    ['Your confirmation', 'You confirm that the information in your application is accurate and that you have reviewed the loan amount, interest, total repayment, and payment schedule.'],
  ]
  clauses.forEach(([title, body], index) => {
    const clauseTop = y
    pdf.setFillColor(43, 101, 74)
    pdf.circle(margin + 2.5, clauseTop + 2, 2.1, 'F')
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(6.5)
    pdf.setTextColor(255, 255, 255)
    pdf.text(String(index + 1), margin + 2.5, clauseTop + 3.1, { align: 'center' })
    pdf.setTextColor(45, 59, 48)
    pdf.setFontSize(7.8)
    pdf.text(title, margin + 8, clauseTop + 2.5)
    pdf.setFont('helvetica', 'normal')
    pdf.setTextColor(78, 91, 80)
    pdf.setFontSize(8)
    const bodyLines = pdf.splitTextToSize(body, contentWidth - 8)
    pdf.text(bodyLines, margin + 8, clauseTop + 6.8)
    y += 6.3 + bodyLines.length * 4 + 2
  })
  y += 1

  const signatureHeight = 37
  if (y + signatureHeight > pageHeight - footerHeight) {
    pdf.addPage()
    y = 22
  }
  pdf.setDrawColor(216, 226, 215)
  pdf.setFillColor(248, 250, 247)
  pdf.roundedRect(margin, y, contentWidth, signatureHeight, 2, 2, 'FD')
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(6.5)
  pdf.setTextColor(66, 88, 74)
  pdf.text(input.signatureDataUrl ? 'BORROWER ELECTRONIC SIGNATURE' : 'BORROWER SIGNATURE', margin + 4, y + 6)
  if (input.signatureDataUrl) {
    pdf.addImage(input.signatureDataUrl, 'PNG', margin + 4, y + 9, 61, 18)
  } else {
    pdf.setDrawColor(180, 193, 181)
    pdf.line(margin + 4, y + 26, margin + 65, y + 26)
  }
  pdf.setDrawColor(216, 226, 215)
  pdf.line(margin + 72, y + 4, margin + 72, y + signatureHeight - 4)
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(6.5)
  pdf.setTextColor(112, 126, 115)
  pdf.text(input.signatureDataUrl ? 'SIGNED BY' : 'APPLICANT', margin + 78, y + 8)
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8.5)
  pdf.setTextColor(41, 58, 46)
  pdf.text(pdf.splitTextToSize(input.borrowerName, contentWidth - 86), margin + 78, y + 14)
  pdf.setFontSize(7)
  pdf.setTextColor(92, 108, 95)
  const signatureNote = input.signatureDataUrl
    ? 'Submission date and time are recorded by the application system.'
    : 'Your signature and submission date/time are recorded when you submit.'
  pdf.text(pdf.splitTextToSize(signatureNote, contentWidth - 86), margin + 78, y + 22)

  drawPageFooter()

  return pdf.output('blob')
}

function ContractPdfPreview({ url }: { url: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [pageNumber, setPageNumber] = useState(1)
  const [pageCount, setPageCount] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    let renderTask: RenderTask | undefined
    let loadingTask: PDFDocumentLoadingTask | undefined

    async function renderPage() {
      setLoading(true)
      setError('')
      try {
        const pdfjs = await import('pdfjs-dist')
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
        loadingTask = pdfjs.getDocument(url)
        const document = await loadingTask.promise
        if (cancelled) return
        setPageCount(document.numPages)
        const page = await document.getPage(Math.min(pageNumber, document.numPages))
        const canvas = canvasRef.current
        const context = canvas?.getContext('2d')
        if (!canvas || !context) throw new Error('Canvas rendering is unavailable.')

        const baseViewport = page.getViewport({ scale: 1 })
        const scale = Math.min((canvas.parentElement?.clientWidth ?? 640) / baseViewport.width, 1.25)
        const viewport = page.getViewport({ scale })
        const outputScale = window.devicePixelRatio || 1
        canvas.width = Math.ceil(viewport.width * outputScale)
        canvas.height = Math.ceil(viewport.height * outputScale)
        canvas.style.width = `${Math.floor(viewport.width)}px`
        canvas.style.height = `${Math.floor(viewport.height)}px`
        renderTask = page.render({
          canvasContext: context,
          viewport,
          transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
        })
        await renderTask.promise
      } catch (cause) {
        if (!cancelled) setError(getErrorMessage(cause, 'Unable to display the contract preview.'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void renderPage()
    return () => {
      cancelled = true
      renderTask?.cancel()
      if (loadingTask) void loadingTask.destroy().catch(() => {})
    }
  }, [pageNumber, url])

  return (
    <div className="contract-preview-frame">
      <div className="contract-preview-pages">
        <button type="button" className="text-button" disabled={pageNumber <= 1} onClick={() => setPageNumber((current) => current - 1)}>Previous page</button>
        <span>Page {pageNumber} of {pageCount}</span>
        <button type="button" className="text-button" disabled={pageNumber >= pageCount} onClick={() => setPageNumber((current) => current + 1)}>Next page</button>
      </div>
      {loading && <p className="contract-preview-status" role="status">Rendering contract preview…</p>}
      {error ? <p className="contract-preview-error" role="alert">{error} <a href={url} target="_blank" rel="noreferrer">Open the PDF in a new tab.</a></p> : <canvas ref={canvasRef} className="contract-preview-canvas" aria-label={`Loan contract page ${pageNumber}`} />}
    </div>
  )
}

function ClientGateway() {
  const [step, setStep] = useState(1)
  const [form, setForm] = useState<FormValues>(initialForm)
  const [standardWeeklyRate, setStandardWeeklyRate] = useState('10')
  const [standardMonthlyRate, setStandardMonthlyRate] = useState('20')
  const [selfie, setSelfie] = useState<File | null>(null)
  const [payoutQr, setPayoutQr] = useState<File | null>(null)
  const [consent, setConsent] = useState(false)
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [signatureDataUrl, setSignatureDataUrl] = useState('')
  const [signatureRevision, setSignatureRevision] = useState(0)
  const [customRate, setCustomRate] = useState(false)
  const [customInterestRate, setCustomInterestRate] = useState('')
  const [contractPreviewUrl, setContractPreviewUrl] = useState('')
  const [contractPreviewFingerprint, setContractPreviewFingerprint] = useState('')
  const [saving, setSaving] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')
  const signatureCanvas = useRef<HTMLCanvasElement>(null)
  const isDrawingSignature = useRef(false)
  const signatureHasInk = useRef(false)

  useEffect(() => {
    if (!supabase) return
    let active = true
    async function loadStandardRates() {
      try {
        const { data, error } = await supabase.rpc('get_lending_standard_rates')
        if (!active) return
        if (error) throw error
        const rates = Array.isArray(data) ? data[0] : data
        if (rates) {
          setStandardWeeklyRate(String(rates.default_weekly_interest_rate))
          setStandardMonthlyRate(String(rates.default_monthly_interest_rate))
        }
      } catch {
        setStandardWeeklyRate('10')
        setStandardMonthlyRate('20')
      }
    }
    void loadStandardRates()
    return () => { active = false }
  }, [])

  const quote = useMemo(() => {
    if (!form.term || !form.amount) return null
    try {
      const principalCents = decimalToCents(moneyToDecimal(form.amount))
      if (principalCents < 100000n) return null
      const isWeekly = isWeeklyTerm(form.term)
      const periodicRate = isWeekly
        ? Number(moneyToDecimal(standardWeeklyRate))
        : Number(moneyToDecimal(standardMonthlyRate))
      const periods = termCountValue(form.term)
      const totalRate = customRate
        ? moneyToDecimal(customInterestRate)
        : moneyToDecimal(String(periodicRate * periods))
      if (decimalToCents(totalRate) > 99999n) return null
      const interestCents = calculateInterestCents(moneyToDecimal(form.amount), totalRate, termMonthsValue(form.term), form.term, 'total')
      const totalCents = principalCents + interestCents
      const schedule = createPaymentSchedule(
        localDateInputValue(),
        form.paymentFrequency,
        null,
        termMonthsValue(form.term),
        form.term,
        totalCents,
        'fixed-interval-v2',
      )
      const rateDescription = customRate
        ? `${totalRate}% total for this term`
        : `${periodicRate}% per ${isWeekly ? 'week' : 'month'} (${totalRate}% total for this term)`
      return { principalCents, periodicRate, totalRate, rateDescription, interestCents, totalCents, schedule }
    } catch {
      return null
    }
  }, [customInterestRate, customRate, form.amount, form.paymentFrequency, form.term, standardWeeklyRate, standardMonthlyRate])

  const contractFingerprint = JSON.stringify([
    form.firstName.trim(),
    form.lastName.trim(),
    form.amount,
    form.term,
    form.paymentFrequency,
    customRate,
    customInterestRate,
    quote?.totalRate ?? '',
    signatureRevision,
  ])
  const hasCurrentContractPreview = Boolean(contractPreviewUrl) && contractPreviewFingerprint === contractFingerprint

  useEffect(() => () => {
    if (contractPreviewUrl) URL.revokeObjectURL(contractPreviewUrl)
  }, [contractPreviewUrl])

  function resetContractSignature() {
    const canvas = signatureCanvas.current
    const context = canvas?.getContext('2d')
    if (canvas && context) context.clearRect(0, 0, canvas.width, canvas.height)
    signatureHasInk.current = false
    setSignatureDataUrl('')
    setSignatureRevision((current) => current + 1)
    setTermsAccepted(false)
    if (contractPreviewUrl) URL.revokeObjectURL(contractPreviewUrl)
    setContractPreviewUrl('')
    setContractPreviewFingerprint('')
  }

  function signaturePoint(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = event.currentTarget
    const rect = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left) * canvas.width / rect.width,
      y: (event.clientY - rect.top) * canvas.height / rect.height,
    }
  }

  function startSignature(event: React.PointerEvent<HTMLCanvasElement>) {
    event.preventDefault()
    const canvas = event.currentTarget
    const context = canvas.getContext('2d')
    if (!context) {
      setError('Signature drawing is unavailable in this browser.')
      return
    }
    const point = signaturePoint(event)
    context.strokeStyle = '#244f39'
    context.lineWidth = 3
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.beginPath()
    context.moveTo(point.x, point.y)
    canvas.setPointerCapture(event.pointerId)
    signatureHasInk.current = false
    isDrawingSignature.current = true
  }

  function drawSignature(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawingSignature.current) return
    const context = event.currentTarget.getContext('2d')
    if (!context) return
    const point = signaturePoint(event)
    context.lineTo(point.x, point.y)
    context.stroke()
    signatureHasInk.current = true
  }

  function finishSignature(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawingSignature.current) return
    isDrawingSignature.current = false
    if (!signatureHasInk.current) {
      setError('Draw your signature using a finger or mouse.')
      return
    }
    const canvas = event.currentTarget
    setSignatureDataUrl(canvas.toDataURL('image/png'))
    setSignatureRevision((current) => current + 1)
    setTermsAccepted(false)
  }

  const update = (key: keyof FormValues, value: string) => {
    setForm((current) => ({ ...current, [key]: value }))
    if (key === 'firstName' || key === 'lastName' || key === 'amount') resetContractSignature()
  }

  function updateRepaymentTerm(countText: string, unit: 'weeks' | 'months') {
    resetContractSignature()
    const count = Number(countText)
    const max = unit === 'weeks' ? 520 : 120
    const validCount = Number.isInteger(count) && count >= 1 && count <= max
    const termCode = validCount
      ? (count === 1 ? `${count}_${unit === 'weeks' ? 'week' : 'month'}` : `${count}_${unit}`)
      : ''
    setForm((current) => ({
      ...current,
      termCount: countText,
      termUnit: unit,
      term: validCount
        ? termCode as RepaymentTerm
        : '',
      paymentFrequency: unit === 'weeks' ? 'weekly' : 'every_15_days',
    }))
  }

  function chooseSelfie(file: File | undefined) {
    setError('')
    if (!file) {
      setSelfie(null)
      return
    }

    if (!allowedSelfieTypes.includes(file.type)) {
      setError('Choose a JPG, PNG, or WEBP selfie.')
      setSelfie(null)
      return
    }
    if (file.size > maxFileSize) {
      setError('The selfie must be smaller than 10 MB.')
      setSelfie(null)
      return
    }
    setSelfie(file)
  }

  function choosePayoutQr(file: File | undefined) {
    setError('')
    if (!file) {
      setPayoutQr(null)
      return
    }
    if (!allowedSelfieTypes.includes(file.type)) {
      setPayoutQr(null)
      setError('Choose a JPG, PNG, or WEBP GCash/Maya QR image.')
      return
    }
    if (file.size > maxFileSize) {
      setPayoutQr(null)
      setError('The payment QR image must be smaller than 10 MB.')
      return
    }
    setPayoutQr(file)
  }

  function payoutDetailsError() {
    if (!form.payoutProvider) {
      return 'Choose GCash, Maya, or Bank QR Code as the payout method.'
    }
    if (!payoutQr) {
      return `Upload a ${form.payoutProvider === 'GCash' ? 'GCash' : form.payoutProvider === 'Maya' ? 'Maya' : 'bank'} QR code.`
    }
    return ''
  }

  async function submitApplication() {
    if (!supabase) {
      setError('Applications are temporarily unavailable. Please try again later.')
      return
    }
    if (!isValidPhilippineContactNumber(form.phone)) {
      setError('Enter an 11-digit Philippine contact number starting with 09.')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) || form.email.trim().length > 254) {
      setError('Enter a valid email address.')
      return
    }
    const payoutError = payoutDetailsError()
    if (payoutError) {
      setError(payoutError)
      return
    }
    if (!selfie || !consent || !form.term || !termsAccepted || !signatureDataUrl) {
      setError('Upload your selfie with ID, confirm identity consent, and review and sign the loan contract.')
      return
    }
    if (!quote || !hasCurrentContractPreview) {
      setError('Generate and review the current loan contract preview before submitting.')
      return
    }

    setSaving(true)
    setError('')
    const clientId = crypto.randomUUID()
    const extensionForType: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
    }
    const selfiePath = `${clientId}/selfie.${extensionForType[selfie.type]}`
    const payoutQrPath = payoutQr
      ? `${clientId}/${crypto.randomUUID()}.${extensionForType[payoutQr.type]}`
      : null
    const uploadedPaths: Array<{ bucket: string; path: string }> = []
    let contractUploaded = false

    try {
      if (!quote || !hasCurrentContractPreview) {
        throw new Error('Review the current loan contract preview before submitting.')
      }
      const signedContract = await createLoanContractPdf({
        borrowerName: `${form.firstName.trim()} ${form.lastName.trim()}`,
        principalCents: quote.principalCents,
        term: form.term,
        rateDescription: quote.rateDescription,
        interestCents: quote.interestCents,
        totalCents: quote.totalCents,
        schedule: quote.schedule,
        signatureDataUrl,
      })
      const contractPath = `${clientId}/${crypto.randomUUID()}.pdf`
      const contractUpload = await supabase.storage.from('loan-contracts').upload(contractPath, signedContract, { contentType: 'application/pdf', upsert: false })
      if (contractUpload.error) throw contractUpload.error
      contractUploaded = true

      const selfieUpload = await supabase.storage.from('loan-documents').upload(selfiePath, selfie, { upsert: false })
      if (selfieUpload.error) throw selfieUpload.error
      uploadedPaths.push({ bucket: 'loan-documents', path: selfiePath })

      if (payoutQr && payoutQrPath) {
        const qrUpload = await supabase.storage.from('loan-payout-details').upload(payoutQrPath, payoutQr, { upsert: false })
        if (qrUpload.error) throw qrUpload.error
        uploadedPaths.push({ bucket: 'loan-payout-details', path: payoutQrPath })
      }

      const application = await supabase.rpc('submit_loan_application_with_contract', {
        p_client_id: clientId,
        p_first_name: form.firstName.trim(),
        p_last_name: form.lastName.trim(),
        p_contact_number: form.phone.replace(/\D/g, ''),
        p_email: form.email.trim(),
        p_address: form.address.trim(),
        p_valid_id_path: null,
        p_selfie_path: selfiePath,
        p_principal_amount: moneyToDecimal(form.amount),
        p_term_months: termMonthsValue(form.term),
        p_term_code: form.term,
        p_payment_frequency: form.paymentFrequency,
        p_payment_day: null,
        p_purpose: form.purpose.trim(),
        p_terms_signer_name: null,
        p_terms_version: 'application-v2',
        p_payout_provider: form.payoutProvider || null,
        p_payout_account_number: null,
        p_payout_qr_path: payoutQrPath,
        p_total_interest_rate: quote.totalRate,
        p_contract_path: contractPath,
      })
      if (application.error) throw application.error
      setSubmitted(true)
    } catch (cause) {
      let message = getErrorMessage(cause, 'Unable to submit your application. Please try again.')
      if (contractUploaded) message += ' A private draft contract may remain for staff cleanup.'
      if (uploadedPaths.length > 0) {
        const cleanupResults = await Promise.all(uploadedPaths.map(({ bucket, path }) => supabase.storage.from(bucket).remove([path])))
        const cleanupError = cleanupResults.find((result) => result.error)?.error
        if (cleanupError) message += ` Uploaded documents could not be fully removed: ${cleanupError.message}`
      }
      setError(message)
    } finally {
      setSaving(false)
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (step === 1 && !isValidPhilippineContactNumber(form.phone)) {
      setError('Enter an 11-digit Philippine contact number starting with 09.')
      return
    }
    if (step === 2 && (!selfie || !consent)) {
      setError('Upload a selfie with your ID and confirm the identity consent statement before continuing.')
      return
    }
    if (step === 3) {
      const payoutError = payoutDetailsError()
      if (payoutError) {
        setError(payoutError)
        return
      }
    }
    if (step === 3 && (!termsAccepted || !signatureDataUrl || !hasCurrentContractPreview)) {
      setError('Preview the contract, draw your signature, and accept the loan terms before submitting.')
      return
    }
    if (step < 3) {
      setError('')
      setStep((current) => current + 1)
      return
    }
    void submitApplication()
  }

  function startAgain() {
    setStep(1)
    setForm(initialForm)
    setSelfie(null)
    setPayoutQr(null)
    setConsent(false)
    setTermsAccepted(false)
    setSignatureDataUrl('')
    setSignatureRevision(0)
    setCustomRate(false)
    setCustomInterestRate('')
    setContractPreviewFingerprint('')
    setContractPreviewUrl('')
    setSubmitted(false)
    setError('')
  }

  async function previewContract() {
    setError('')
    if (!signatureDataUrl) {
      setError('Draw and capture your signature before viewing the contract.')
      return
    }
    if (!quote || !form.term) {
      setError('Enter a valid amount and repayment period to preview the contract.')
      return
    }
    try {
      const preview = await createLoanContractPdf({
        borrowerName: `${form.firstName.trim()} ${form.lastName.trim()}`.trim() || 'Applicant',
        principalCents: quote.principalCents,
        term: form.term,
        rateDescription: quote.rateDescription,
        interestCents: quote.interestCents,
        totalCents: quote.totalCents,
        schedule: quote.schedule,
        signatureDataUrl: signatureDataUrl || undefined,
      })
      setContractPreviewUrl(URL.createObjectURL(preview))
      setContractPreviewFingerprint(contractFingerprint)
      setTermsAccepted(false)
    } catch (cause) {
      setError(getErrorMessage(cause, 'Unable to prepare the contract preview.'))
    }
  }

  if (submitted) {
    return (
      <main className="client-shell">
        <header className="client-header"><Brand /><div className="client-header-actions"><Link className="client-header-link" to="/client"><Search size={15} />Check loan status</Link><span className="secure-label"><LockKeyhole size={14} /> Secure application</span></div></header>
        <section className="confirmation">
          <span className="confirmation-icon"><CheckCircle2 size={32} /></span>
          <p className="eyebrow">Application received</p>
          <h1>Thank you, {form.firstName}.</h1>
          <p>Your application is with our lending team. We’ll contact you at <strong>{form.phone}</strong> or <strong>{form.email}</strong> after review. You can also check your status online after verifying your email.</p>
          <Link className="button-primary" to="/client">Check loan status <ArrowRight size={16} /></Link>
          <div className="confirmation-note"><Clock3 size={17} /><span>Most applications receive an update within one business day.</span></div>
          <button className="text-button" onClick={startAgain}>Start a new application <ChevronRight size={15} /></button>
        </section>
        <footer className="client-footer"><span>E-Loan</span><span>Your information is handled securely and privately.</span></footer>
      </main>
    )
  }

  return (
    <main className="client-shell">
      <header className="client-header"><Brand /><div className="client-header-actions"><Link className="client-header-link" to="/client"><Search size={15} />Check loan status</Link><span className="secure-label"><LockKeyhole size={14} /> Secure application</span></div></header>
      <section className="application-wrap">
        <aside className="application-intro">
          <div className="intro-content">
            <p className="eyebrow">A more thoughtful way to borrow</p>
            <h1>Make room for what really matters.</h1>
            <p>Tell us a little about yourself and what you need. Our team will review your request and get back to you personally.</p>
            <div className="trust-list">
              <span><ShieldCheck size={17} /> Your documents stay private</span>
              <span><Clock3 size={17} /> A short, guided application</span>
              <span><Users size={17} /> A real person reviews every request</span>
            </div>
          </div>
          <div className="intro-caption"><span className="caption-dot" /> Here for your next chapter</div>
        </aside>

        <section className="application-form-wrap">
          <div className="application-heading">
            <div><p className="eyebrow">Personal loan application</p><h2>{step === 1 ? 'Let’s get to know you.' : step === 2 ? 'Verify your identity.' : 'Tell us about your loan.'}</h2></div>
            <span className="step-count">0{step} <i>/</i> 03</span>
          </div>
          <StepIndicator step={step} />

          <form className="application-form" onSubmit={handleSubmit}>
            {step === 1 && (
              <div className="form-grid personal-details-grid">
                <label className="field">First name<input required autoComplete="given-name" value={form.firstName} onChange={(event) => update('firstName', event.target.value)} placeholder="e.g. Alex" maxLength={80} /></label>
                <label className="field">Surname<input required autoComplete="family-name" value={form.lastName} onChange={(event) => update('lastName', event.target.value)} placeholder="e.g. Santos" maxLength={80} /></label>
                <label className="field">Contact number<input required autoComplete="tel-national" inputMode="numeric" type="tel" value={form.phone} onChange={(event) => { update('phone', formatPhilippineContactNumber(event.target.value)); setError('') }} placeholder="09XX XXX XXXX" maxLength={13} aria-invalid={form.phone.length > 0 && !isValidPhilippineContactNumber(form.phone)} />{form.phone.length > 0 && !isValidPhilippineContactNumber(form.phone) && <small className="field-error" role="alert">Enter 11 digits in 09XX XXX XXXX format.</small>}</label>
                <label className="field">Email address<input required autoComplete="email" type="email" value={form.email} onChange={(event) => update('email', event.target.value)} placeholder="alexsantos@gmail.com" maxLength={254} /><small className="field-hint">Required for loan status checks and payment reminders.</small></label>
                <label className="field field-wide">Home address<textarea required autoComplete="street-address" rows={3} value={form.address} onChange={(event) => update('address', event.target.value)} placeholder="House number, street, city, province" maxLength={500} /></label>
              </div>
            )}

            {step === 2 && (
              <div className="verification-content">
                <p className="form-intro">Upload one clear photo of yourself holding your government ID. The image is used only to verify your identity and must be smaller than 10 MB.</p>
                <div className="upload-grid">
                  <label className="upload-card">
                    <span className="upload-icon"><FileImage size={20} /></span>
                    <span className="upload-title">Selfie holding your government ID <i>Required</i></span>
                    <span className="upload-description">{selfie ? selfie.name : 'JPG, PNG, or WEBP'}</span>
                    <input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseSelfie(event.target.files?.[0])} />
                    <span className="upload-action">{selfie ? 'Choose a different file' : 'Choose file'}</span>
                  </label>
                </div>
                <label className="consent"><input required type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /><span>I confirm this photo shows me holding my government ID and consent to its use for identity verification.</span></label>
                <p className="privacy-note"><LockKeyhole size={14} /> The photo is stored privately and can only be viewed by authorized lending staff.</p>
              </div>
            )}

            {step === 3 && (
              <div className="form-grid">
                <label className="field">How much do you need?<div className="amount-input"><span>₱</span><input required inputMode="decimal" type="number" min="1000" step="0.01" value={form.amount} onWheel={(event) => { event.preventDefault(); event.currentTarget.blur() }} onChange={(event) => update('amount', event.target.value)} placeholder="25,000.00" /></div></label>
                <div className="field repayment-field">
                  <div className="repayment-term-control">
                    <label>
                      <span>{form.termUnit === 'weeks' ? 'How many weeks?' : 'How many months?'}</span>
                      <input required type="number" min="1" max={form.termUnit === 'weeks' ? 520 : 120} step="1" value={form.termCount} onWheel={(event) => { event.preventDefault(); event.currentTarget.blur() }} onChange={(event) => updateRepaymentTerm(event.target.value, form.termUnit)} />
                    </label>
                    <label>
                      <span>Repayment time</span>
                      <select value={form.termUnit} onChange={(event) => updateRepaymentTerm(form.termCount, event.target.value === 'months' ? 'months' : 'weeks')}>
                        <option value="weeks">In weeks</option>
                        <option value="months">In months</option>
                      </select>
                    </label>
                  </div>
                </div>
                {form.term && <div className="review-note field-wide"><ShieldCheck size={18} /><span>{isWeeklyTerm(form.term) ? `You will repay this loan every week for ${termCountValue(form.term)} week${termCountValue(form.term) === 1 ? '' : 's'}.` : `You will repay this loan every 15 days for ${termCountValue(form.term)} month${termCountValue(form.term) === 1 ? '' : 's'}.`}</span></div>}
                <label className="field field-wide">What will you use this loan for?<textarea required rows={4} value={form.purpose} onChange={(event) => update('purpose', event.target.value)} placeholder="Tell us briefly how you plan to use the loan" maxLength={500} /></label>
                <section className="payout-details field-wide" aria-labelledby="payout-details-title">
                  <h3 id="payout-details-title">How would you like to receive the loan?</h3>
                  <p>Choose GCash, Maya, or Bank QR Code, then upload the matching QR image.</p>
                  <div className="form-grid payout-details-grid">
                    <label className="field field-wide">Payout method<select value={form.payoutProvider} onChange={(event) => update('payoutProvider', event.target.value)}><option value="" disabled>Select payout method</option><option value="GCash">GCash</option><option value="Maya">Maya</option><option value="Bank QR Code">Bank QR Code</option></select></label>
                    <label className="upload-card payout-qr-upload field-wide">
                      <span className="upload-icon"><FileImage size={20} /></span>
                      <span className="upload-title">
                        {form.payoutProvider === 'GCash'
                          ? 'GCash QR Code'
                          : form.payoutProvider === 'Maya'
                            ? 'Maya QR Code'
                            : form.payoutProvider === 'Bank QR Code'
                              ? 'Bank QR Code'
                              : 'Upload QR Code'}
                        <i>Required</i>
                      </span>
                      <span className="upload-description">{payoutQr ? payoutQr.name : 'JPG, PNG, or WEBP · up to 10 MB'}</span>
                      <input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => choosePayoutQr(event.target.files?.[0])} />
                      <span className="upload-action">{payoutQr
                        ? 'Choose a different image'
                        : form.payoutProvider === 'GCash'
                          ? 'Choose GCash QR code'
                          : form.payoutProvider === 'Maya'
                            ? 'Choose Maya QR code'
                            : 'Choose bank QR code'}</span>
                    </label>
                  </div>
                  <p className="privacy-note"><LockKeyhole size={14} /> Your payout details and QR image are stored privately and visible only to authorized staff.</p>
                </section>
                <section className="loan-quote field-wide" aria-labelledby="quote-title">
                  <h3 id="quote-title">Projected loan cost</h3>
                  <p>{customRate
                    ? 'Your custom rate applies to the full loan term.'
                    : form.term
                      ? `Standard rate: ${quote?.periodicRate ?? (isWeeklyTerm(form.term) ? 10 : 20)}% per ${isWeeklyTerm(form.term) ? 'week' : 'month'}, calculated as flat, non-compounding interest.`
                      : 'Choose a repayment period to see the standard interest rate.'}</p>
                  {customRate && <label className="field">Custom total interest rate for this loan (%)<input required type="number" min="0" max="999.99" step="0.01" value={customInterestRate} onWheel={(event) => { event.preventDefault(); event.currentTarget.blur() }} onChange={(event) => { setCustomInterestRate(event.target.value); resetContractSignature() }} placeholder="e.g. 18" /></label>}
                  <label className="field">Rate option<select value={customRate ? 'custom' : 'standard'} onChange={(event) => { setCustomRate(event.target.value === 'custom'); resetContractSignature() }}><option value="standard">Standard</option><option value="custom">Custom total rate</option></select></label>
                  {quote ? (
                    <>
                      <div className="quote-values">
                        <div><small>Interest for full term</small><strong>{formatCents(quote.interestCents)} ({quote.totalRate}%)</strong></div>
                        <div><small>Total projected repayment</small><strong>{formatCents(quote.totalCents)}</strong></div>
                      </div>
                      <p className="field-hint">Projected installments (estimated from today; actual due dates begin after disbursement):</p>
                      <ol className="quote-schedule">{quote.schedule.map((payment, index) => <li key={payment.dueDate}>Payment {index + 1}: {formatDateOnly(payment.dueDate)} — {formatCents(payment.amountCents)}</li>)}</ol>
                    </>
                  ) : <p className="field-hint">Enter a valid loan amount and interest rate to see the projected repayment.</p>}
                </section>
                <section className="application-terms field-wide" aria-labelledby="application-terms-title">
                  <h3 id="application-terms-title">Review and sign the projected loan agreement</h3>
                  <p className="terms-disclosure">First draw your signature, then generate and review the agreement. This is a projected agreement, not loan approval. Your loan term starts when funds are actually sent; if disbursement is delayed, the due dates shift accordingly.</p>
                  <label className="field signature-pad-field">Draw your signature with a finger or mouse<canvas
                    ref={signatureCanvas}
                    className="signature-canvas"
                    width={900}
                    height={200}
                    aria-label="Draw your signature"
                    onPointerDown={startSignature}
                    onPointerMove={drawSignature}
                    onPointerUp={finishSignature}
                    onPointerCancel={finishSignature}
                  /></label>
                  <div className="signature-actions"><span>{signatureDataUrl ? 'Signature captured' : 'Signature required'}</span><button className="text-button" type="button" disabled={!signatureDataUrl} onClick={resetContractSignature}>Clear signature</button></div>
                  <button className="button-secondary contract-preview-button" type="button" onClick={() => { void previewContract() }} disabled={!quote || !signatureDataUrl}>
                    {hasCurrentContractPreview ? 'Refresh contract preview' : 'Generate contract PDF preview'}
                  </button>
                  {hasCurrentContractPreview && <ContractPdfPreview key={contractPreviewUrl} url={contractPreviewUrl} />}
                  <label className="consent terms-acceptance"><input required type="checkbox" checked={termsAccepted} disabled={!signatureDataUrl || !hasCurrentContractPreview} onChange={(event) => setTermsAccepted(event.target.checked)} /><span>I confirm my application details are accurate, have reviewed the projected terms, and electronically sign this agreement, subject to approval.</span></label>
                  <button className="text-button cancel-loan-button" type="button" onClick={startAgain}>I do not want to proceed with this loan</button>
                  <p className="privacy-note"><LockKeyhole size={14} /> Your signed agreement is stored privately and can be reviewed by authorized lending staff.</p>
                </section>
              </div>
            )}

            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="form-actions">
              {step > 1 ? <button className="button-secondary" type="button" onClick={() => { setError(''); setStep((current) => current - 1) }}><ArrowLeft size={16} /> Back</button> : <span className="form-assurance"><LockKeyhole size={14} /> Your details are protected</span>}
              <button className="button-primary" type="submit" disabled={saving}>{saving ? 'Submitting…' : step === 3 ? 'Submit application' : 'Continue'}{!saving && <ArrowRight size={16} />}</button>
            </div>
          </form>
        </section>
      </section>
      <footer className="client-footer"><span>© {new Date().getFullYear()} E-Loan</span><Link to="/admin">Staff sign in <ChevronRight size={14} /></Link></footer>
    </main>
  )
}

function ClientLoanStatusCard({ loan }: { loan: ClientPortalLoan }) {
  const principalCents = decimalToCents(loan.principal_amount)
  const interestCents = calculateInterestCents(
    loan.principal_amount,
    loan.interest_rate,
    loan.term_months,
    loan.term_code,
    loan.interest_basis,
  )
  const totalCents = principalCents + interestCents
  const schedule = loan.disbursed_at
    ? createPaymentSchedule(
      loan.disbursed_at,
      loan.payment_frequency,
      loan.payment_day,
      loan.term_months,
      loan.term_code,
      totalCents,
      loan.schedule_version,
    )
    : []
  const paidByDueDate = new Map<string, bigint>()
  for (const payment of loan.payments) {
    if (!payment.scheduled_due_date) continue
    paidByDueDate.set(
      payment.scheduled_due_date,
      (paidByDueDate.get(payment.scheduled_due_date) ?? 0n) + decimalToCents(payment.amount),
    )
  }
  const remainingTotal = schedule.reduce((sum, installment) => {
    const paid = paidByDueDate.get(installment.dueDate) ?? 0n
    return sum + (paid >= installment.amountCents ? 0n : installment.amountCents - paid)
  }, 0n)
  const today = localDateInputValue()
  const statusLabel = loan.application_status === 'approved' && !loan.disbursed_at
    ? 'approved — awaiting disbursement'
    : loan.application_status === 'approved' ? loan.loan_status : loan.application_status

  return (
    <article className="client-loan-card">
      <header className="client-loan-heading">
        <div><p className="eyebrow">Loan reference</p><h2>{loan.loan_id}</h2></div>
        <span className={`status-pill ${loan.application_status}`}>{statusLabel}</span>
      </header>
      <p className="client-loan-greeting">Hello, {loan.client_name}</p>
      <div className="client-loan-summary">
        <div><small>Application status</small><strong>{loan.application_status}</strong></div>
        <div><small>Amount requested</small><strong>{formatCents(principalCents)}</strong></div>
        {loan.application_status === 'approved' && (
          <>
            <div><small>Approved interest</small><strong>{rateLabel(loan.interest_rate)}</strong></div>
            <div><small>Payment schedule</small><strong>{paymentFrequencyLabel(loan.payment_frequency, loan.payment_day, loan.schedule_version)}</strong></div>
            <div><small>{loan.disbursed_at ? 'Total repayment' : 'Projected total repayment'}</small><strong>{formatCents(totalCents)}</strong></div>
            {loan.disbursed_at && <div><small>Remaining scheduled balance</small><strong>{formatCents(remainingTotal)}</strong></div>}
          </>
        )}
      </div>
      {loan.application_status === 'pending' && <p className="client-loan-note">Your application is being reviewed. We will contact you using the details you provided.</p>}
      {loan.application_status === 'rejected' && <p className="client-loan-note">Your application was not approved. Contact our lending team if you have questions.</p>}
      {loan.application_status === 'approved' && !loan.disbursed_at && <p className="client-loan-note">Your loan is approved. The repayment schedule will appear here after disbursement is recorded.</p>}
      {schedule.length > 0 && (
        <section className="client-schedule">
          <h3>Scheduled payments</h3>
          <ol>
            {schedule.map((installment) => {
              const recorded = paidByDueDate.get(installment.dueDate) ?? 0n
              const paid = recorded >= installment.amountCents ? installment.amountCents : recorded
              const remaining = installment.amountCents - paid
              const status = remaining === 0n
                ? 'Paid'
                : installment.dueDate < today
                  ? 'Overdue'
                  : recorded > 0n
                    ? 'Partially paid'
                    : 'Unpaid'
              const statusClass = status.toLowerCase().replace(' ', '-')
              return (
                <li key={installment.dueDate}>
                  <div><b>{formatDateOnly(installment.dueDate)}</b><span className={`client-installment-status ${statusClass}`}>{status}</span></div>
                  <strong>{formatCents(installment.amountCents)}</strong>
                  <small>{remaining === 0n ? 'Payment recorded' : `${formatCents(remaining)} remaining`}</small>
                </li>
              )
            })}
          </ol>
        </section>
      )}
      {loan.payments.length > 0 && (
        <details className="client-payment-history">
          <summary>Payment history ({loan.payments.length})</summary>
          <ul>
            {loan.payments.map((payment, index) => (
              <li key={`${payment.payment_date}-${index}`}>
                <span>{formatDateOnly(payment.scheduled_due_date ?? payment.payment_date.slice(0, 10))}</span>
                <strong>{formatCents(decimalToCents(payment.amount))}</strong>
                {payment.reference && <small>Ref: {payment.reference}</small>}
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="client-loan-submitted">Submitted {new Date(loan.created_at).toLocaleDateString('en-PH', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
    </article>
  )
}

function ClientStatusPortal() {
  const [contact, setContact] = useState('')
  const [recipient, setRecipient] = useState('')
  const [channel, setChannel] = useState<'email' | null>(null)
  const [code, setCode] = useState('')
  const [loans, setLoans] = useState<ClientPortalLoan[]>([])
  const [lookupComplete, setLookupComplete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(Date.now())
  const resendSeconds = Math.max(0, Math.ceil((resendAt - now) / 1000))

  useEffect(() => {
    if (resendSeconds === 0) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [resendSeconds])

  async function sendCode() {
    if (!clientPortalSupabase) {
      setError('Loan status is unavailable because this site is not connected to Supabase.')
      return
    }

    const normalized = contact.trim()
    const email = normalized.toLowerCase()
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    if (!isEmail || email.length > 254) {
      setError('Enter the email address used in your application.')
      return
    }

    setBusy(true)
    setError('')
    setNotice('')
    try {
      const request = await clientPortalSupabase.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true },
      })
      if (request.error) throw request.error
      setChannel('email')
      setRecipient(email)
      setCode('')
      setResendAt(Date.now() + 30000)
      setNow(Date.now())
      setNotice('If this contact matches an application, a verification code has been sent.')
    } catch (cause) {
      setError(getErrorMessage(cause, 'Could not send a verification code. Check your contact details and try again.'))
    } finally {
      setBusy(false)
    }
  }

  async function verifyCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!clientPortalSupabase || !channel || !recipient) return
    const token = code.replace(/\s/g, '')
    if (!/^\d{6}$/.test(token)) {
      setError('Enter the 6-digit verification code.')
      return
    }

    setBusy(true)
    setError('')
    setNotice('')
    try {
      const verification = await clientPortalSupabase.auth.verifyOtp({ email: recipient, token, type: 'email' })
      if (verification.error) throw verification.error

      const result = await clientPortalSupabase.rpc('get_client_loan_status')
      const signOut = await clientPortalSupabase.auth.signOut({ scope: 'local' })
      if (result.error) throw result.error
      if (signOut.error) throw signOut.error

      setLoans(parseClientPortalLoans(result.data))
      setLookupComplete(true)
    } catch (cause) {
      setError(getErrorMessage(cause, 'Could not verify your contact or load your loan status. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  function startOver() {
    setChannel(null)
    setRecipient('')
    setCode('')
    setContact('')
    setLoans([])
    setLookupComplete(false)
    setNotice('')
    setError('')
    setResendAt(0)
  }

  const maskedRecipient = channel === 'email'
    ? `${recipient.slice(0, 2)}***@${recipient.split('@')[1] ?? ''}`
    : `ending in ${recipient.slice(-4)}`

  return (
    <main className="client-shell status-portal-shell">
      <header className="client-header">
        <Brand />
        <Link className="client-header-link" to="/"><ArrowLeft size={15} />Back to application</Link>
      </header>
      <section className="client-portal-content">
        <section className="client-portal-card">
          <span className="auth-icon"><ShieldCheck size={20} /></span>
          <p className="eyebrow">Borrower portal</p>
          <h1>Check your loan status.</h1>
          {!lookupComplete && !channel && (
            <>
              <p className="auth-description">Enter the email address on your application. We will send a one-time verification code before showing your loan details.</p>
              <form className="client-portal-form" onSubmit={(event) => { event.preventDefault(); void sendCode() }}>
                <label className="field">Email address
                  <input required type="email" autoComplete="email" inputMode="email" value={contact} onChange={(event) => { setContact(event.target.value); setError('') }} placeholder="alexsantos@gmail.com" maxLength={254} />
                </label>
                {error && <p className="form-error" role="alert">{error}</p>}
                <button className="button-primary auth-submit" type="submit" disabled={busy}>{busy ? 'Sending code…' : 'Send verification code'}<ArrowRight size={16} /></button>
              </form>
            </>
          )}
          {!lookupComplete && channel && (
            <>
              <p className="auth-description">Enter the 6-digit code sent to {maskedRecipient}.</p>
              <form className="client-portal-form" onSubmit={(event) => { void verifyCode(event) }}>
                <label className="field">Verification code
                  <input required type="text" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); setError('') }} placeholder="000000" maxLength={6} pattern="[0-9]{6}" />
                </label>
                {notice && <p className="client-portal-notice" role="status">{notice}</p>}
                {error && <p className="form-error" role="alert">{error}</p>}
                <button className="button-primary auth-submit" type="submit" disabled={busy}>{busy ? 'Checking…' : 'View loan status'}<ArrowRight size={16} /></button>
              </form>
              <div className="client-portal-actions">
                <button className="text-button" type="button" disabled={busy || resendSeconds > 0} onClick={() => { void sendCode() }}>
                  {resendSeconds > 0 ? `Resend code in ${resendSeconds}s` : 'Resend code'}
                </button>
                <button className="text-button" type="button" disabled={busy} onClick={startOver}>Use a different contact</button>
              </div>
            </>
          )}
          {lookupComplete && (
            <section className="client-portal-results" aria-live="polite">
              <div className="client-portal-results-heading">
                <p className="auth-description">{loans.length > 0 ? `Showing ${loans.length} loan record${loans.length === 1 ? '' : 's'} associated with your verified contact.` : 'No loan applications were found for this verified contact.'}</p>
                <button className="text-button" type="button" onClick={startOver}>Check another contact</button>
              </div>
              {loans.map((loan) => <ClientLoanStatusCard key={loan.loan_id} loan={loan} />)}
            </section>
          )}
          {!clientPortalSupabase && <p className="form-error" role="alert">This site is not connected to Supabase.</p>}
          <p className="auth-secure"><LockKeyhole size={14} /> Your loan details are shown only after contact verification.</p>
        </section>
      </section>
      <footer className="client-footer"><span>© {new Date().getFullYear()} E-Loan</span><Link to="/admin">Staff sign in <ChevronRight size={14} /></Link></footer>
    </main>
  )
}

function PaymentPortal() {
  const token = new URLSearchParams(window.location.search).get('token') ?? ''
  const [details, setDetails] = useState<{
    loanId: string
    borrowerName: string
    installments: Array<{ dueDate: string; scheduled: string; paid: string; remaining: string; remainingCents: string }>
    qr: { maribank: string; gotyme: string }
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [amount, setAmount] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [proof, setProof] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    let active = true
    async function load() {
      if (!clientPortalSupabase || !token) {
        if (active) {
          setError('This secure payment link is invalid.')
          setLoading(false)
        }
        return
      }
      const { data, error: invokeError } = await clientPortalSupabase.functions.invoke('payment-portal', {
        body: { action: 'details', token },
      })
      if (!active) return
      if (invokeError) setError(getErrorMessage(invokeError, 'Could not load this payment link.'))
      else setDetails(data as typeof details)
      setLoading(false)
    }
    void load()
    return () => { active = false }
  }, [token])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!proof || !dueDate || !amount) {
      setError('Enter an amount, choose an installment, and attach proof of payment.')
      return
    }
    setSubmitting(true)
    setError('')
    const form = new FormData()
    form.set('token', token)
    form.set('amount', amount)
    form.set('scheduled_due_date', dueDate)
    form.set('proof', proof)
    try {
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/payment-portal`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
        },
        body: form,
      })
      const result: unknown = await response.json()
      if (!response.ok || !isRecord(result) || result.submitted !== true) {
        throw new Error(isRecord(result) && typeof result.error === 'string' ? result.error : 'Could not submit payment proof.')
      }
      setSubmitted(true)
    } catch (cause) {
      setError(getErrorMessage(cause, 'Could not submit payment proof.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="client-shell payment-portal-shell">
      <header className="client-header"><Brand /><Link className="client-header-link" to="/"><ArrowLeft size={15} />Back to application</Link></header>
      <section className="client-portal-content">
        <section className="client-portal-card payment-portal-card">
          <span className="auth-icon"><Banknote size={20} /></span>
          <p className="eyebrow">Secure payment link</p>
          <h1>{submitted ? 'Payment proof submitted.' : 'Pay your loan.'}</h1>
          {loading && <p className="auth-description">Loading your secure payment details…</p>}
          {!loading && error && <p className="form-error" role="alert">{error}</p>}
          {submitted && <p className="auth-description">Your proof has been submitted for E-Loan staff review. It will appear as a recorded payment only after approval.</p>}
          {!loading && details && !submitted && (
            <>
              <p className="auth-description">Hello, {details.borrowerName}. Loan reference: <strong>{details.loanId}</strong></p>
              <div className="payment-qr-grid">
                <a href={details.qr.maribank} target="_blank" rel="noreferrer"><img src={details.qr.maribank} alt="MariBank payment QR" /><span>Open MariBank QR</span></a>
                <a href={details.qr.gotyme} target="_blank" rel="noreferrer"><img src={details.qr.gotyme} alt="GoTyme payment QR" /><span>Open GoTyme QR</span></a>
              </div>
              <form className="client-portal-form" onSubmit={submit}>
                <label className="field">Installment due date
                  <select required value={dueDate} onChange={(event) => setDueDate(event.target.value)}>
                    <option value="">Choose an unpaid installment</option>
                    {details.installments.map((item) => <option key={item.dueDate} value={item.dueDate}>{formatDateOnly(item.dueDate)} — {item.remaining} remaining</option>)}
                  </select>
                </label>
                <label className="field">Amount to pay
                  <input required inputMode="decimal" type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />
                </label>
                <label className="field">Proof of payment (JPG, PNG, WEBP, PDF)
                  <input required type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => setProof(event.target.files?.[0] ?? null)} />
                </label>
                {error && <p className="form-error" role="alert">{error}</p>}
                <button className="button-primary auth-submit" type="submit" disabled={submitting}>{submitting ? 'Submitting…' : 'Submit payment proof'}<ArrowRight size={16} /></button>
              </form>
            </>
          )}
        </section>
      </section>
      <footer className="client-footer"><span>© {new Date().getFullYear()} E-Loan</span></footer>
    </main>
  )
}

function AdminSignIn({ onSignedIn, initialError = '' }: { onSignedIn: (session: Session) => void; initialError?: string }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(initialError)

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setSubmitting(true)
    setError('')
    const result = await supabase.auth.signInWithPassword({ email, password })
    if (result.error) {
      setError(result.error.message)
      setSubmitting(false)
      return
    }
    onSignedIn(result.data.session)
    setSubmitting(false)
  }

  return (
    <main className="admin-auth-shell">
      <header className="client-header"><Brand /><Link to="/">Back to application <ChevronRight size={14} /></Link></header>
      <section className="auth-card">
        <span className="auth-icon"><LockKeyhole size={20} /></span>
        <p className="eyebrow">E-Loan team</p>
        <h1>Welcome back.</h1>
        <p className="auth-description">Sign in with your staff account to review applications and client documents.</p>
        <form onSubmit={signIn}>
          <label className="field">Work email<input required autoComplete="username" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" /></label>
          <label className="field">Password<input required autoComplete="current-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" /></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button-primary auth-submit" type="submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'}<ArrowRight size={16} /></button>
        </form>
        <p className="auth-secure"><ShieldCheck size={14} /> Protected staff access</p>
      </section>
    </main>
  )
}

function AdminDashboard({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const [view, setView] = useState<AdminView>('Overview')
  const [todayDate, setTodayDate] = useState(localDateInputValue())
  const [applications, setApplications] = useState<LoanRecord[]>([])
  const [defaultCommissionRate, setDefaultCommissionRate] = useState('30')
  const [standardWeeklyRate, setStandardWeeklyRate] = useState('10')
  const [standardMonthlyRate, setStandardMonthlyRate] = useState('20')
  const [commissionSettingsLoading, setCommissionSettingsLoading] = useState(true)
  const [commissionSettingsSaving, setCommissionSettingsSaving] = useState(false)
  const [commissionSettingsError, setCommissionSettingsError] = useState('')
  const [commissionSettingsSaved, setCommissionSettingsSaved] = useState(false)
  const [standardRateSettingsSaving, setStandardRateSettingsSaving] = useState(false)
  const [standardRateSettingsError, setStandardRateSettingsError] = useState('')
  const [standardRateSettingsSaved, setStandardRateSettingsSaved] = useState(false)
  const [duePaymentRecords, setDuePaymentRecords] = useState<DuePaymentRecord[]>([])
  const [duePaymentsLoading, setDuePaymentsLoading] = useState(false)
  const [duePaymentsError, setDuePaymentsError] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [selected, setSelected] = useState<LoanRecord | null>(null)
  const [reminderSendingId, setReminderSendingId] = useState<string | null>(null)
  const [reminderFeedback, setReminderFeedback] = useState<{
    loanId: string
    status: 'success' | 'error'
    message: string
  } | null>(null)
  const [receiptSendingId, setReceiptSendingId] = useState<string | null>(null)
  const [receiptFeedback, setReceiptFeedback] = useState<{
    paymentId: string
    status: 'success' | 'error'
    message: string
  } | null>(null)
  const [documentLinks, setDocumentLinks] = useState<DocumentLinks | null>(null)
  const [documentError, setDocumentError] = useState('')
  const [notes, setNotes] = useState<ClientNote[]>([])
  const [notesLoading, setNotesLoading] = useState(false)
  const [noteError, setNoteError] = useState('')
  const [payments, setPayments] = useState<PaymentRecord[]>([])
  const [paymentProofLinks, setPaymentProofLinks] = useState<Record<string, string>>({})
  const [paymentsLoading, setPaymentsLoading] = useState(false)
  const [paymentError, setPaymentError] = useState('')
  const [paymentLoadError, setPaymentLoadError] = useState('')
  const [paymentHistory, setPaymentHistory] = useState<PaymentRecord[]>([])
  const [paymentHistoryLoading, setPaymentHistoryLoading] = useState(false)
  const [paymentHistoryError, setPaymentHistoryError] = useState('')
  const [pendingSubmissions, setPendingSubmissions] = useState<PaymentSubmission[]>([])
  const [pendingSubmissionsLoading, setPendingSubmissionsLoading] = useState(false)
  const [pendingSubmissionsError, setPendingSubmissionsError] = useState('')
  const [viewedSubmissionIds, setViewedSubmissionIds] = useState<Set<string>>(new Set())
  const [paymentSearch, setPaymentSearch] = useState('')
  const [addingNote, setAddingNote] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [actionError, setActionError] = useState('')
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null)
  const detailsRequest = useRef(0)

  useEffect(() => {
    const timer = window.setInterval(() => setTodayDate(localDateInputValue()), 60000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let active = true
    async function checkRole() {
      if (!supabase) return
      const { data, error } = await supabase.from('profiles').select('role').eq('id', session.user.id).maybeSingle()
      if (!active) return
      if (error) {
        setLoadError(error.message)
        setIsAdmin(false)
        return
      }
      setIsAdmin(data?.role === 'admin')
    }
    void checkRole()
    return () => { active = false }
  }, [session.user.id])

  const loadApplications = useCallback(async () => {
    if (!supabase) return
    setLoading(true)
    setLoadError('')
    const pageSize = 500
    const allApplications: LoanRecord[] = []
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from('loans')
        .select('id, client_id, principal_amount, interest_rate, interest_basis, staff_commission_rate, term_months, term_code, payment_frequency, payment_day, schedule_version, disbursed_at, disbursement_proof_path, contract_path, contract_signed_name, contract_signed_at, purpose, status, created_at, clients!inner(id, first_name, last_name, full_name, contact_number, email, address, valid_id_url, selfie_with_id_url, payout_provider, payout_account_number, payout_qr_path, terms_signer_name, terms_version, terms_accepted_at, archived_at, status, created_at)')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + pageSize - 1)
      if (error) {
        setLoadError(error.message)
        setApplications([])
        setLoading(false)
        return
      }
      const page = (data ?? []) as unknown as LoanRecord[]
      allApplications.push(...page)
      if (page.length < pageSize) break
    }
    setApplications(allApplications)
    setLoading(false)
  }, [])

  const loadDuePaymentRecords = useCallback(async () => {
    if (!supabase) return
    setDuePaymentsLoading(true)
    setDuePaymentsError('')
    const pageSize = 500
    const allRecords: DuePaymentRecord[] = []
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from('payments')
        .select('loan_id, amount, scheduled_due_date')
        .not('scheduled_due_date', 'is', null)
        .order('scheduled_due_date', { ascending: true })
        .range(offset, offset + pageSize - 1)
      if (error) {
        setDuePaymentsError(error.message)
        setDuePaymentRecords([])
        setDuePaymentsLoading(false)
        return
      }
      const page = (data ?? []) as DuePaymentRecord[]
      allRecords.push(...page)
      if (page.length < pageSize) break
    }
    setDuePaymentRecords(allRecords)
    setDuePaymentsLoading(false)
  }, [])

  const loadPaymentHistory = useCallback(async () => {
    if (!supabase) return
    setPaymentHistoryLoading(true)
    setPaymentHistoryError('')
    const pageSize = 500
    const allPayments: PaymentRecord[] = []
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from('payments')
        .select('id, loan_id, amount, payment_date, scheduled_due_date, reference, proof_path, recorded_by, created_at')
        .order('payment_date', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + pageSize - 1)
      if (error) {
        setPaymentHistoryError(error.message)
        setPaymentHistory([])
        setPaymentHistoryLoading(false)
        return
      }
      const page = (data ?? []) as PaymentRecord[]
      allPayments.push(...page)
      if (page.length < pageSize) break
    }
    setPaymentHistory(allPayments)
    setPaymentHistoryLoading(false)
  }, [])

  const loadPendingSubmissions = useCallback(async () => {
    if (!supabase) return
    setPendingSubmissionsLoading(true)
    setPendingSubmissionsError('')
    const { data, error } = await supabase
      .from('payment_submissions')
      .select('id, loan_id, client_id, amount, scheduled_due_date, proof_path, status, submitted_at')
      .eq('status', 'pending')
      .order('submitted_at', { ascending: false })
    if (error) setPendingSubmissionsError(error.message)
    setPendingSubmissions((data ?? []) as PaymentSubmission[])
    setPendingSubmissionsLoading(false)
  }, [])

  async function viewPaymentProof(payment: PaymentRecord) {
    if (!supabase || !payment.proof_path) return
    const proofWindow = window.open('about:blank', '_blank')
    if (!proofWindow) {
      setPaymentHistoryError('Allow pop-ups to open the payment proof in a new tab.')
      return
    }
    proofWindow.opener = null
    const { data, error } = await supabase.storage
      .from('loan-payment-proofs')
      .createSignedUrl(payment.proof_path, 600)
    if (error || !data?.signedUrl) {
      proofWindow.close()
      setPaymentHistoryError(error?.message ?? 'Could not create a secure link to the payment proof.')
      return
    }
    proofWindow.location.href = data.signedUrl
  }

  async function viewSubmissionProof(submission: PaymentSubmission) {
    if (!supabase) return
    const proofWindow = window.open('about:blank', '_blank')
    if (!proofWindow) {
      setPendingSubmissionsError('Allow pop-ups to open the payment proof.')
      return
    }
    const { data, error } = await supabase.storage
      .from('loan-payment-proofs')
      .createSignedUrl(submission.proof_path, 600)
    if (error || !data?.signedUrl) {
      proofWindow.close()
      setPendingSubmissionsError(error?.message ?? 'Could not open the payment proof.')
      return
    }
    proofWindow.opener = null
    proofWindow.location.href = data.signedUrl
    setViewedSubmissionIds((current) => new Set(current).add(submission.id))
  }

  async function approveSubmission(submission: PaymentSubmission) {
    if (!supabase) return
    const confirmed = window.confirm(
      `Approve and record ${pesos(submission.amount)} for loan ${submission.loan_id} on due date ${formatDateOnly(submission.scheduled_due_date)}?`,
    )
    if (!confirmed) return
    const { error } = await supabase.rpc('approve_payment_submission', { p_submission_id: submission.id })
    if (error) {
      setPendingSubmissionsError(error.message)
      return
    }
    await Promise.all([loadPendingSubmissions(), loadPaymentHistory()])
  }

  async function rejectSubmission(submissionId: string) {
    if (!supabase) return
    const reason = window.prompt('Reason for rejecting this payment submission (optional):') ?? ''
    const { error } = await supabase.rpc('reject_payment_submission', {
      p_submission_id: submissionId,
      p_reason: reason,
    })
    if (error) {
      setPendingSubmissionsError(error.message)
      return
    }
    await loadPendingSubmissions()
  }

  useEffect(() => {
    if (isAdmin !== true || !supabase) return
    void loadApplications()
    void loadDuePaymentRecords()
    const channel = supabase
      .channel('admin-applications')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loans' }, () => { void loadApplications() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clients' }, () => { void loadApplications() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, () => { void loadDuePaymentRecords() })
      .subscribe()
    return () => { void supabase?.removeChannel(channel) }
  }, [isAdmin, loadApplications, loadDuePaymentRecords])

  useEffect(() => {
    if (isAdmin !== true || !supabase) return
    let active = true
    async function loadCommissionSettings() {
      setCommissionSettingsLoading(true)
      setCommissionSettingsError('')
      try {
        const { data, error } = await supabase
          .from('lending_settings')
          .select('default_staff_commission_rate, default_monthly_interest_rate, default_weekly_interest_rate')
          .eq('id', 1)
          .single()
        if (!active) return
        if (error) throw error
        setDefaultCommissionRate(String(data.default_staff_commission_rate))
        setStandardWeeklyRate(String(data.default_weekly_interest_rate ?? 10))
        setStandardMonthlyRate(String(data.default_monthly_interest_rate))
      } catch (cause) {
        if (active) setCommissionSettingsError(getErrorMessage(cause, 'Unable to load the default commission rate.'))
      } finally {
        if (active) setCommissionSettingsLoading(false)
      }
    }
    void loadCommissionSettings()
    return () => { active = false }
  }, [isAdmin])

  useEffect(() => {
    if (isAdmin !== true || view !== 'Payments' || !supabase) return
    void loadPaymentHistory()
    const channel = supabase
      .channel('admin-payment-history')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, () => { void loadPaymentHistory() })
      .subscribe()
    return () => { void supabase?.removeChannel(channel) }
  }, [isAdmin, loadPaymentHistory, view])

  useEffect(() => {
    if (isAdmin !== true || view !== 'Payments' || !supabase) return
    void loadPendingSubmissions()
    const channel = supabase
      .channel('admin-payment-submissions')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payment_submissions' }, () => {
        void loadPendingSubmissions()
      })
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [isAdmin, loadPendingSubmissions, view])

  const activeApplications = useMemo(
    () => applications.filter(({ clients }) => clients.archived_at === null),
    [applications],
  )

  const visibleApplications = useMemo(() => {
    const query = search.trim().toLowerCase()
    const records = view === 'History'
      ? applications.filter(({ clients }) => clients.archived_at !== null)
      : view === 'Applications'
        ? activeApplications.filter(({ clients }) => clients.status !== 'approved')
        : activeApplications
    return records.filter(({ clients: client, id }) =>
      `${client.first_name} ${client.last_name} ${client.email ?? ''} ${client.contact_number} ${id}`.toLowerCase().includes(query),
    )
  }, [activeApplications, applications, search, view])

  const applicationsById = useMemo(
    () => new Map(applications.map((application) => [application.id, application])),
    [applications],
  )

  const visiblePaymentHistory = useMemo(() => {
    const query = paymentSearch.trim().toLowerCase()
    if (!query) return paymentHistory
    return paymentHistory.filter((payment) => {
      const client = applicationsById.get(payment.loan_id)?.clients
      const searchable = [
        payment.loan_id,
        payment.reference ?? '',
        payment.amount,
        client?.first_name ?? '',
        client?.last_name ?? '',
      ].join(' ').toLowerCase()
      return searchable.includes(query)
    })
  }, [applicationsById, paymentHistory, paymentSearch])

  async function openDetails(application: LoanRecord) {
    const requestId = ++detailsRequest.current
    setSelected(application)
    setReminderFeedback(null)
    setDocumentLinks(null)
    setDocumentError('')
    setNotes([])
    setNotesLoading(true)
    setNoteError('')
    setPayments([])
    setPaymentProofLinks({})
    setPaymentsLoading(true)
    setPaymentError('')
    setPaymentLoadError('')
    setActionError('')
    if (!supabase) {
      setNotesLoading(false)
      setPaymentsLoading(false)
      return
    }
    const payoutQrPath = application.clients.payout_qr_path
    const payoutQrBelongsToApplicant = Boolean(payoutQrPath?.startsWith(`${application.client_id}/`))
    const [idResult, selfieResult, payoutQrResult, disbursementProofResult, contractResult, notesResult, paymentsResult] = await Promise.all([
      application.clients.valid_id_url
        ? supabase.storage.from('loan-documents').createSignedUrl(application.clients.valid_id_url, 60)
        : Promise.resolve(null),
      application.clients.selfie_with_id_url
        ? supabase.storage.from('loan-documents').createSignedUrl(application.clients.selfie_with_id_url, 60)
        : Promise.resolve(null),
      payoutQrBelongsToApplicant && payoutQrPath
        ? supabase.storage.from('loan-payout-details').createSignedUrl(payoutQrPath, 600)
        : Promise.resolve(null),
      application.disbursement_proof_path
        ? supabase.storage.from('loan-disbursement-proofs').createSignedUrl(application.disbursement_proof_path, 600)
        : Promise.resolve(null),
      application.contract_path
        ? supabase.storage.from('loan-contracts').createSignedUrl(application.contract_path, 600)
        : Promise.resolve(null),
      supabase
        .from('client_notes')
        .select('id, client_id, note, created_at')
        .eq('client_id', application.client_id)
        .order('created_at', { ascending: false }),
      supabase
        .from('payments')
        .select('id, loan_id, amount, payment_date, scheduled_due_date, reference, proof_path, recorded_by, created_at')
        .eq('loan_id', application.id)
        .order('payment_date', { ascending: false }),
    ])
    if (requestId !== detailsRequest.current) return
    const failedResult = idResult?.error ?? selfieResult?.error ?? payoutQrResult?.error ?? disbursementProofResult?.error ?? contractResult?.error
    if (failedResult) setDocumentError(failedResult.message)
    else {
      setDocumentLinks({
        applicationId: application.id,
        validId: idResult?.data.signedUrl,
        selfie: selfieResult?.data.signedUrl,
        payoutQr: payoutQrResult?.data.signedUrl,
        disbursementProof: disbursementProofResult?.data.signedUrl,
        contract: contractResult?.data.signedUrl,
      })
    }
    if (notesResult.error) setNoteError(notesResult.error.message)
    else setNotes((notesResult.data ?? []) as ClientNote[])
    setNotesLoading(false)
    if (paymentsResult.error) {
      setPaymentError(paymentsResult.error.message)
      setPaymentLoadError(paymentsResult.error.message)
    } else {
      setPaymentLoadError('')
      const loadedPayments = (paymentsResult.data ?? []) as PaymentRecord[]
      setPayments(loadedPayments)
      const proofResults = await Promise.all(loadedPayments
        .filter((payment): payment is PaymentRecord & { proof_path: string } => payment.proof_path !== null)
        .map(async (payment) => {
          const result = await supabase.storage.from('loan-payment-proofs').createSignedUrl(payment.proof_path, 600)
          return { id: payment.id, url: result.data?.signedUrl, error: result.error }
        }))
      if (requestId !== detailsRequest.current) return
      const proofLinks: Record<string, string> = {}
      const failedProof = proofResults.find((result) => Boolean(result.error))
      if (failedProof?.error) {
        setPaymentError(failedProof.error.message)
      } else {
        proofResults.forEach(({ id, url }) => {
          if (url) proofLinks[id] = url
        })
        setPaymentProofLinks(proofLinks)
      }
    }
    setPaymentsLoading(false)
  }

  async function sendPaymentReminder(loanId: string): Promise<boolean> {
    if (!supabase) return false
    setReminderSendingId(loanId)
    setReminderFeedback(null)
    try {
      const { data, error } = await supabase.functions.invoke<{ sent: boolean; recipient: string }>(
        'payment-reminder',
        { body: { loanId } },
      )
      if (error) throw new Error(await getFunctionErrorMessage(error))
      if (!data?.sent || !data.recipient) {
        throw new Error('The email service did not confirm that the reminder was sent.')
      }

      setReminderFeedback({
        loanId,
        status: 'success',
        message: `Payment reminder sent to ${data.recipient}.`,
      })
      return true
    } catch (cause) {
      setReminderFeedback({
        loanId,
        status: 'error',
        message: getErrorMessage(cause, 'Unable to send the payment reminder.'),
      })
      return false
    } finally {
      setReminderSendingId(null)
    }
  }

  async function sendPaymentReceipt(paymentId: string): Promise<boolean> {
    if (!supabase) return false
    setReceiptSendingId(paymentId)
    setReceiptFeedback(null)
    try {
      const { data, error } = await supabase.functions.invoke<{ sent: boolean; recipient: string }>(
        'payment-receipt',
        { body: { paymentId } },
      )
      if (error) throw new Error(await getFunctionErrorMessage(error))
      if (!data?.sent || !data.recipient) {
        throw new Error('The email service did not confirm that the receipt was sent.')
      }
      setReceiptFeedback({
        paymentId,
        status: 'success',
        message: `Payment receipt sent to ${data.recipient}.`,
      })
      return true
    } catch (cause) {
      setReceiptFeedback({
        paymentId,
        status: 'error',
        message: getErrorMessage(cause, 'Unable to send the payment receipt.'),
      })
      return false
    } finally {
      setReceiptSendingId(null)
    }
  }

  async function updateStatus(status: Exclude<ClientStatus, 'pending'>, interestRate: string | null = null): Promise<boolean> {
    if (!supabase || !selected) return false
    if (
      interestRate !== null
      && (!/^\d{1,3}(?:\.\d{1,2})?$/.test(interestRate) || decimalToCents(interestRate) > 99999n)
    ) {
      setActionError('Enter a custom total interest rate between 0 and 999.99%.')
      return false
    }
    const targetLoanId = selected.id
    const targetClientId = selected.client_id
    const requestId = detailsRequest.current
    setUpdating(true)
    setActionError('')
    try {
      const review = await supabase.rpc('review_loan_application', {
        p_loan_id: targetLoanId,
        p_client_status: status,
        p_interest_rate: status === 'approved' ? interestRate : null,
        p_disbursed_at: null,
      })
      if (review.error) throw review.error

      setApplications((current) => current.map((item) => ({
        ...item,
        ...(status === 'approved' && interestRate !== null && item.id === targetLoanId
          ? { interest_rate: interestRate, interest_basis: 'total' as const }
          : {}),
        ...(item.client_id === targetClientId ? { clients: { ...item.clients, status } } : {}),
      })))
      setSelected((current) => current?.id === targetLoanId
        ? {
          ...current,
          ...(status === 'approved' && interestRate !== null
            ? { interest_rate: interestRate, interest_basis: 'total' as const }
            : {}),
          clients: { ...current.clients, status },
        }
        : current)
      return true
    } catch (cause) {
      if (requestId === detailsRequest.current) setActionError(getErrorMessage(cause, 'Unable to update the application status.'))
      return false
    } finally {
      setUpdating(false)
    }
  }

  async function saveDefaultCommissionRate() {
    if (!supabase) return
    setCommissionSettingsSaved(false)
    if (!isValidCommissionRate(defaultCommissionRate)) {
      setCommissionSettingsError('Enter a default commission between 0 and 100%.')
      return
    }

    setCommissionSettingsSaving(true)
    setCommissionSettingsError('')
    try {
      const { data, error } = await supabase
        .from('lending_settings')
        .update({ default_staff_commission_rate: defaultCommissionRate })
        .eq('id', 1)
        .select('default_staff_commission_rate')
        .single()
      if (error) throw error
      setDefaultCommissionRate(String(data.default_staff_commission_rate))
      setCommissionSettingsSaved(true)
    } catch (cause) {
      setCommissionSettingsError(getErrorMessage(cause, 'Unable to save the default commission rate.'))
    } finally {
      setCommissionSettingsSaving(false)
    }
  }

  async function saveStandardRates() {
    if (!supabase) return
    setStandardRateSettingsSaved(false)
    if (!isValidStandardRate(standardWeeklyRate) || !isValidStandardRate(standardMonthlyRate)) {
      setStandardRateSettingsError('Enter a standard rate from 0 to 999.99% for each schedule.')
      return
    }
    setStandardRateSettingsSaving(true)
    setStandardRateSettingsError('')
    try {
      const { data, error } = await supabase
        .from('lending_settings')
        .update({
          default_weekly_interest_rate: standardWeeklyRate,
          default_monthly_interest_rate: standardMonthlyRate,
        })
        .eq('id', 1)
        .select('default_weekly_interest_rate, default_monthly_interest_rate')
        .single()
      if (error) throw error
      setStandardWeeklyRate(String(data.default_weekly_interest_rate))
      setStandardMonthlyRate(String(data.default_monthly_interest_rate))
      setStandardRateSettingsSaved(true)
    } catch (cause) {
      setStandardRateSettingsError(getErrorMessage(cause, 'Unable to save the standard interest rates.'))
    } finally {
      setStandardRateSettingsSaving(false)
    }
  }

  async function recordDisbursement(disbursedAt: string, proof: File): Promise<boolean> {
    if (!supabase || !selected) return false
    if (!parseDateOnly(disbursedAt) || !allowedPaymentProofTypes.includes(proof.type) || proof.size > maxFileSize) {
      setActionError('Enter a valid disbursement date and choose a JPG, PNG, WEBP, or PDF proof smaller than 10 MB.')
      return false
    }

    const targetLoanId = selected.id
    const requestId = detailsRequest.current
    const extensionByType: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'application/pdf': 'pdf',
    }
    const proofPath = `${targetLoanId}/${crypto.randomUUID()}.${extensionByType[proof.type]}`
    setUpdating(true)
    setActionError('')
    let uploaded = false
    try {
      const upload = await supabase.storage.from('loan-disbursement-proofs').upload(proofPath, proof, { upsert: false })
      if (upload.error) throw upload.error
      uploaded = true
      const result = await supabase.rpc('record_loan_disbursement', {
        p_loan_id: targetLoanId,
        p_disbursed_at: disbursedAt,
        p_disbursement_proof_path: proofPath,
      })
      if (result.error) throw result.error
      setApplications((current) => current.map((item) => item.id === targetLoanId
        ? { ...item, disbursed_at: disbursedAt, disbursement_proof_path: proofPath, status: 'active' }
        : item))
      setSelected((current) => current?.id === targetLoanId
        ? { ...current, disbursed_at: disbursedAt, disbursement_proof_path: proofPath, status: 'active' }
        : current)
      const signedProof = await supabase.storage.from('loan-disbursement-proofs').createSignedUrl(proofPath, 600)
      if (signedProof.error) setDocumentError(`Disbursement recorded, but the proof link could not be opened: ${signedProof.error.message}`)
      else if (signedProof.data?.signedUrl && requestId === detailsRequest.current) {
        setDocumentLinks((current) => current?.applicationId === targetLoanId
          ? { ...current, disbursementProof: signedProof.data.signedUrl }
          : current)
      }
      return true
    } catch (cause) {
      let message = getErrorMessage(cause, 'Unable to record the disbursement.')
      if (uploaded) {
        const cleanup = await supabase.storage.from('loan-disbursement-proofs').remove([proofPath])
        if (cleanup.error) message += ` The uploaded proof could not be removed: ${cleanup.error.message}`
      }
      if (requestId === detailsRequest.current) setActionError(message)
      return false
    } finally {
      setUpdating(false)
    }
  }

  async function addClientNote(note: string): Promise<boolean> {
    if (!supabase || !selected) return false
    const clientId = selected.client_id
    const requestId = detailsRequest.current
    setAddingNote(true)
    setNoteError('')
    const { data, error } = await supabase
      .from('client_notes')
      .insert({ client_id: clientId, created_by: session.user.id, note })
      .select('id, client_id, note, created_at')
      .single()
    if (requestId === detailsRequest.current && error) {
      setNoteError(error.message)
    } else if (requestId === detailsRequest.current) {
      setNotes((current) => [data as ClientNote, ...current])
    }
    setAddingNote(false)
    return !error && requestId === detailsRequest.current
  }

  async function addScheduledPayment(input: NewScheduledPayment): Promise<boolean> {
    if (!supabase || !selected) return false
    let paymentAmount: string
    try {
      paymentAmount = moneyToDecimal(input.amount)
    } catch (cause) {
      setPaymentError(getErrorMessage(cause, 'Enter a valid payment amount.'))
      return false
    }
    if (decimalToCents(paymentAmount) <= 0n) {
      setPaymentError('The remaining installment amount must be greater than zero.')
      return false
    }
    const selectedSchedule = input.scheduledPayments.find((scheduled) => scheduled.dueDate === input.dueDate)
    if (selectedSchedule) {
      const selectedPaidCents = payments
        .filter((payment) => payment.scheduled_due_date === selectedSchedule.dueDate)
        .reduce((total, payment) => total + decimalToCents(payment.amount), 0n)
      const selectedRemainingCents = selectedPaidCents >= selectedSchedule.amountCents
        ? 0n
        : selectedSchedule.amountCents - selectedPaidCents
      if (selectedRemainingCents > 0n && decimalToCents(paymentAmount) < selectedRemainingCents) {
        setPaymentError(`The minimum payment for this installment is ${formatCents(selectedRemainingCents)}.`)
        return false
      }
    }
    if (!parseDateOnly(input.paymentDate)) {
      setPaymentError('Enter a valid payment date.')
      return false
    }
    const paidByDueDate = new Map<string, bigint>()
    payments.forEach((payment) => {
      if (!payment.scheduled_due_date) return
      paidByDueDate.set(
        payment.scheduled_due_date,
        (paidByDueDate.get(payment.scheduled_due_date) ?? 0n) + decimalToCents(payment.amount),
      )
    })
    const remainingLoanCents = input.scheduledPayments.reduce((total, scheduled) => {
      const paidCents = paidByDueDate.get(scheduled.dueDate) ?? 0n
      return total + (paidCents >= scheduled.amountCents ? 0n : scheduled.amountCents - paidCents)
    }, 0n)
    if (decimalToCents(paymentAmount) > remainingLoanCents) {
      setPaymentError('The payment amount cannot be more than the total remaining loan balance.')
      return false
    }
    if (!allowedPaymentProofTypes.includes(input.proof.type) || input.proof.size > maxFileSize) {
      setPaymentError('Choose a JPG, PNG, WEBP, or PDF proof smaller than 10 MB.')
      return false
    }

    const paymentId = crypto.randomUUID()
    const extensionForType: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'application/pdf': 'pdf',
    }
    const proofPath = `${selected.id}/${paymentId}.${extensionForType[input.proof.type]}`
    let uploaded = false
    let inserted = false
    let newPayments: PaymentRecord[] = []
    setPaymentError('')

    try {
      const upload = await supabase.storage.from('loan-payment-proofs').upload(proofPath, input.proof, { upsert: false })
      if (upload.error) throw upload.error
      uploaded = true

      const paymentDate = input.paymentDate
      if (!parseDateOnly(paymentDate)) throw new Error('Unable to determine the payment date.')
      let allocationRemainingCents = decimalToCents(paymentAmount)
      const paymentRows: {
        loan_id: string
        amount: string
        payment_date: string
        scheduled_due_date: string
        reference: null
        proof_path: string
        recorded_by: string
      }[] = []
      for (const scheduled of [...input.scheduledPayments].sort((left, right) => left.dueDate.localeCompare(right.dueDate))) {
        if (allocationRemainingCents <= 0n) break
        const paidCents = paidByDueDate.get(scheduled.dueDate) ?? 0n
        const remainingCents = paidCents >= scheduled.amountCents ? 0n : scheduled.amountCents - paidCents
        if (remainingCents <= 0n) continue
        const allocatedCents = allocationRemainingCents >= remainingCents ? remainingCents : allocationRemainingCents
        paymentRows.push({
          loan_id: selected.id,
          amount: centsToInput(allocatedCents),
          payment_date: localPaymentTimestamp(paymentDate),
          scheduled_due_date: scheduled.dueDate,
          reference: null,
          proof_path: proofPath,
          recorded_by: session.user.id,
        })
        allocationRemainingCents -= allocatedCents
      }
      const result = await supabase.from('payments')
        .insert(paymentRows)
        .select('id, loan_id, amount, payment_date, scheduled_due_date, reference, proof_path, recorded_by, created_at')
      if (result.error) throw result.error
      newPayments = (result.data ?? []) as PaymentRecord[]
      inserted = true
    } catch (cause) {
      let message = getErrorMessage(cause, 'Unable to record the payment.')
      if (uploaded && !inserted) {
        const cleanup = await supabase.storage.from('loan-payment-proofs').remove([proofPath])
        if (cleanup.error) message += ` The uploaded proof could not be removed: ${cleanup.error.message}`
      }
      setPaymentError(message)
      return false
    }

    setPayments((current) => [...newPayments, ...current])
    try {
      const signedProof = await supabase.storage.from('loan-payment-proofs').createSignedUrl(proofPath, 600)
      if (signedProof.error) setPaymentError(`Payment recorded, but its proof link could not be created: ${signedProof.error.message}`)
      else if (signedProof.data?.signedUrl) {
        setPaymentProofLinks((current) => {
          const next = { ...current }
          newPayments.forEach((payment) => { next[payment.id] = signedProof.data.signedUrl })
          return next
        })
      }
    } catch (cause) {
      setPaymentError(`Payment recorded, but its proof link could not be created: ${getErrorMessage(cause, 'Unknown storage error.')}`)
    }
    return true
  }

  async function archiveClient() {
    if (!supabase || !selected || selected.clients.archived_at) return
    if (!window.confirm('Archive this applicant? The application and notes will remain in History.')) return
    const clientId = selected.client_id
    const requestId = detailsRequest.current
    setUpdating(true)
    setActionError('')
    const { data, error } = await supabase.rpc('archive_client_application', {
      p_client_id: clientId,
    })
    if (error) {
      if (requestId === detailsRequest.current) setActionError(error.message)
    } else {
      const archivedAt = data as string
      setApplications((current) => current.map((item) => item.client_id === clientId
        ? { ...item, clients: { ...item.clients, archived_at: archivedAt } }
        : item))
      setSelected((current) => current
        && current.client_id === clientId
        ? { ...current, clients: { ...current.clients, archived_at: archivedAt } }
        : current)
      if (requestId === detailsRequest.current) setView('History')
    }
    setUpdating(false)
  }

  async function restoreClient() {
    if (!supabase || !selected || !selected.clients.archived_at) return
    if (!window.confirm('Restore this applicant to the active application list?')) return
    const clientId = selected.client_id
    const requestId = detailsRequest.current
    setUpdating(true)
    setActionError('')
    const { error } = await supabase.rpc('restore_client_application', {
      p_client_id: clientId,
    })
    if (error) {
      if (requestId === detailsRequest.current) setActionError(error.message)
    } else {
      setApplications((current) => current.map((item) => item.client_id === clientId
        ? { ...item, clients: { ...item.clients, archived_at: null } }
        : item))
      setSelected((current) => current
        && current.client_id === clientId
        ? { ...current, clients: { ...current.clients, archived_at: null } }
        : current)
      if (requestId === detailsRequest.current) setView('Applications')
    }
    setUpdating(false)
  }

  async function signOut() {
    if (!supabase) return
    const { error } = await supabase.auth.signOut()
    if (error) setLoadError(error.message)
    else onSignOut()
  }

  const pendingCount = activeApplications.filter(({ clients }) => clients.status === 'pending').length
  const disbursedApplications = activeApplications.filter(({ clients, disbursed_at }) => clients.status === 'approved' && disbursed_at !== null)
  const capitalDisbursedCents = disbursedApplications.reduce((sum, application) => sum + decimalToCents(application.principal_amount), 0n)
  const projectedInterestCents = disbursedApplications.reduce(
    (sum, application) => sum + calculateInterestCents(
      application.principal_amount,
      application.interest_rate,
      application.term_months,
      application.term_code,
      application.interest_basis,
    ),
    0n,
  )
  const expectedReturnCents = capitalDisbursedCents + projectedInterestCents
  const outstandingInstallments = useMemo(() => {
    if (duePaymentsLoading || duePaymentsError) return []
    const today = parseDateOnly(todayDate)
    if (!today) return []
    const paidByInstallment = new Map<string, bigint>()
    for (const payment of duePaymentRecords) {
      if (!payment.scheduled_due_date) continue
      const key = `${payment.loan_id}:${payment.scheduled_due_date}`
      paidByInstallment.set(key, (paidByInstallment.get(key) ?? 0n) + decimalToCents(payment.amount))
    }
    const result: DueReminder[] = []
    for (const application of activeApplications) {
      if (application.clients.status !== 'approved' || !application.disbursed_at) continue
      const interest = calculateInterestCents(
        application.principal_amount,
        application.interest_rate,
        application.term_months,
        application.term_code,
        application.interest_basis,
      )
      const total = decimalToCents(application.principal_amount) + interest
      const schedule = createPaymentSchedule(
        application.disbursed_at,
        application.payment_frequency,
        application.payment_day,
        application.term_months,
        application.term_code,
        total,
        application.schedule_version,
      )
      for (const scheduledPayment of schedule) {
        const dueDate = parseDateOnly(scheduledPayment.dueDate)
        if (!dueDate) continue
        const daysUntilDue = Math.round((dueDate.getTime() - today.getTime()) / 86400000)
        const paid = paidByInstallment.get(`${application.id}:${scheduledPayment.dueDate}`) ?? 0n
        const remainingCents = paid >= scheduledPayment.amountCents ? 0n : scheduledPayment.amountCents - paid
        if (remainingCents > 0n) {
          result.push({ application, dueDate: scheduledPayment.dueDate, remainingCents, daysUntilDue })
        }
      }
    }
    return result.sort((left, right) => left.daysUntilDue - right.daysUntilDue || left.dueDate.localeCompare(right.dueDate))
  }, [activeApplications, duePaymentRecords, duePaymentsError, duePaymentsLoading, todayDate])
  const dueReminders = useMemo(
    () => outstandingInstallments.filter(({ daysUntilDue }) => daysUntilDue <= dueSoonDays),
    [outstandingInstallments],
  )
  const nextDuePaymentsByLoanId = useMemo(() => {
    const nextDue = new Map<string, DueReminder>()
    for (const installment of [...outstandingInstallments].sort((left, right) =>
      left.dueDate.localeCompare(right.dueDate))) {
      if (!nextDue.has(installment.application.id)) {
        nextDue.set(installment.application.id, installment)
      }
    }
    return nextDue
  }, [outstandingInstallments])

  if (isAdmin === null) {
    return <main className="admin-loading"><span className="loading-mark"><CircleDollarSign size={21} /></span><p>Checking staff access…</p></main>
  }
  if (!isAdmin) {
    return <main className="admin-auth-shell"><section className="auth-card access-denied"><span className="auth-icon"><LockKeyhole size={20} /></span><p className="eyebrow">Staff access only</p><h1>{loadError ? 'Unable to verify access.' : 'Access not enabled.'}</h1><p className="auth-description">{loadError || 'This account is not authorized to view lending applications. Contact your administrator if you need access.'}</p><button className="button-secondary" onClick={onSignOut}><LogOut size={15} /> Sign out</button></section></main>
  }

  return (
    <main className="admin-shell">
      <aside className="admin-sidebar">
        <Brand />
        <div className="workspace-label">WORKSPACE</div>
        <nav className="admin-nav" aria-label="Admin navigation">
          {(['Overview', 'Applications', 'Clients', 'Payments', 'Commission', 'Settings', 'History'] as const).map((item) => {
            const Icon = item === 'Overview'
              ? LayoutDashboard
              : item === 'Applications'
                ? FileCheck2
                : item === 'Clients'
                  ? Users
                  : item === 'Payments'
                    ? Banknote
                    : item === 'Commission'
                      ? Percent
                      : item === 'Settings'
                        ? SlidersHorizontal
                        : Archive
            return <button key={item} className={view === item ? 'admin-nav-item active' : 'admin-nav-item'} onClick={() => setView(item)}><Icon size={17} /><span>{item}</span>{item === 'Applications' && pendingCount > 0 && <i>{pendingCount}</i>}{item === 'Overview' && dueReminders.length > 0 && <i className="alert-count">{dueReminders.length}</i>}</button>
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="staff-card"><span className="staff-avatar">{initials(session.user.email?.split('@')[0] ?? 'E', 'L')}</span><span><b>E-Loan staff</b><small>{session.user.email}</small></span></div>
          <button className="sign-out-button" onClick={() => { void signOut() }}><LogOut size={16} />Sign out</button>
        </div>
      </aside>

      <section className="admin-main">
        <header className="admin-topbar">
          <div><p className="eyebrow">Lending workspace</p><h1>{view === 'Overview' ? 'Good to see you.' : view}</h1></div>
          <div className="today-label"><span className="online-dot" /> Private staff portal</div>
        </header>

        {loadError && <p className="admin-error" role="alert">{loadError}<button onClick={() => setLoadError('')} aria-label="Dismiss error"><X size={15} /></button></p>}

        {(view === 'Overview' || view === 'Clients') && (
          duePaymentsError
            ? <p className="admin-error" role="alert">Due-date reminders could not be loaded: {duePaymentsError}<button onClick={() => { void loadDuePaymentRecords() }}>Retry</button></p>
            : duePaymentsLoading
              ? <p className="documents-loading">Checking upcoming due dates…</p>
              : dueReminders.length > 0 && (
                <section className="due-reminders" aria-labelledby="due-reminders-title">
                  <header><span className="due-reminder-icon"><Clock3 size={18} /></span><div><h2 id="due-reminders-title">Payment deadlines need attention</h2><p>{dueReminders.length} unpaid installment{dueReminders.length === 1 ? '' : 's'} due within {dueSoonDays} days or overdue.</p></div></header>
                  <ul>{dueReminders.slice(0, 8).map((reminder) => (
                    <li key={`${reminder.application.id}-${reminder.dueDate}`}>
                      <div className="due-reminder-row">
                        <button className="due-reminder-details" type="button" onClick={() => { void openDetails(reminder.application) }}>
                          <span><b>{reminder.application.clients.full_name}</b><small>{reminder.application.id} · due {formatDateOnly(reminder.dueDate)}</small></span>
                          <strong>{formatCents(reminder.remainingCents)}</strong>
                          <i className={reminder.daysUntilDue < 0 ? 'overdue' : ''}>{reminder.daysUntilDue < 0 ? `${Math.abs(reminder.daysUntilDue)}d overdue` : reminder.daysUntilDue === 0 ? 'Due today' : `Due in ${reminder.daysUntilDue}d`}</i>
                        </button>
                        <button
                          className="due-reminder-email"
                          type="button"
                          disabled={
                            reminderSendingId === reminder.application.id
                            || !reminder.application.clients.email
                            || !reminder.application.contract_path
                          }
                          title={
                            !reminder.application.clients.email
                              ? 'Add a client email address before sending a reminder'
                              : !reminder.application.contract_path
                                ? 'A signed contract is required to attach'
                                : 'Send this client a payment reminder email'
                          }
                          onClick={() => { void sendPaymentReminder(reminder.application.id) }}
                        >
                          <Mail size={13} />
                          {reminderSendingId === reminder.application.id ? 'Sending…' : 'Email reminder'}
                        </button>
                      </div>
                      {reminderFeedback?.loanId === reminder.application.id && (
                        <p className={reminderFeedback.status === 'error' ? 'form-error due-reminder-feedback' : 'due-reminder-feedback'} role={reminderFeedback.status === 'error' ? 'alert' : 'status'}>
                          {reminderFeedback.message}
                        </p>
                      )}
                    </li>
                  ))}</ul>
                  {dueReminders.length > 8 && <small className="due-reminder-more">Showing 8 of {dueReminders.length} outstanding due dates.</small>}
                </section>
              )
        )}

        {view === 'Overview' && (
          <>
            <section className="welcome-strip">
              <div><span className="welcome-icon"><Banknote size={19} /></span><div><b>Application overview</b><p>Review new requests and keep client information in one place.</p></div></div>
              <button className="button-primary button-compact" onClick={() => setView('Applications')}>View applications <ArrowRight size={15} /></button>
            </section>
            <section className="metric-grid">
              <article className="metric-card"><span className="metric-icon green"><Users size={17} /></span><span className="metric-label">Total applicants</span><strong>{activeApplications.length}</strong><small>All active applications</small></article>
              <article className="metric-card"><span className="metric-icon gold"><Clock3 size={17} /></span><span className="metric-label">Awaiting review</span><strong>{pendingCount}</strong><small>Applications need attention</small></article>
              <article className="metric-card"><span className="metric-icon blue"><Banknote size={17} /></span><span className="metric-label">Capital disbursed</span><strong>{formatCents(capitalDisbursedCents)}</strong><small>Approved loans with a start date</small></article>
              <article className="metric-card"><span className="metric-icon green"><CircleDollarSign size={17} /></span><span className="metric-label">Expected total return</span><strong>{formatCents(expectedReturnCents)}</strong><small>Includes {formatCents(projectedInterestCents)} projected interest</small></article>
            </section>
            <p className="portfolio-note">Portfolio projections do not deduct recorded payments or include fees. Use Payments to match collections by borrower and reference; receipts remain available within each loan.</p>
            <ApplicationTable
              applications={visibleApplications.slice(0, 5)}
              loading={loading}
              onOpen={openDetails}
              title="Recent applications"
              onViewAll={() => setView('Clients')}
              viewAllLabel="View clients"
              showDueDate
              nextDuePayments={nextDuePaymentsByLoanId}
              dueDatesLoading={duePaymentsLoading}
              dueDatesError={duePaymentsError}
            />
          </>
        )}

        {(view === 'Applications' || view === 'Clients') && (
          <ApplicationTable
            applications={visibleApplications}
            loading={loading}
            onOpen={openDetails}
            title={view === 'Applications' ? 'Applications' : 'Client directory'}
            query={search}
            onQueryChange={setSearch}
            onRefresh={() => { void loadApplications() }}
            showDueDate={view === 'Clients'}
            nextDuePayments={nextDuePaymentsByLoanId}
            dueDatesLoading={duePaymentsLoading}
            dueDatesError={duePaymentsError}
            duePaymentRecords={duePaymentRecords}
          />
        )}

        {view === 'Payments' && (
          <>
            <PendingPaymentSubmissions
              submissions={pendingSubmissions}
              loading={pendingSubmissionsLoading}
              error={pendingSubmissionsError}
              viewedSubmissionIds={viewedSubmissionIds}
              onRefresh={() => { void loadPendingSubmissions() }}
              onViewProof={viewSubmissionProof}
              onApprove={(submission) => { void approveSubmission(submission) }}
              onReject={(id) => { void rejectSubmission(id) }}
            />
            <PaymentHistoryTable
              payments={visiblePaymentHistory}
              applicationsById={applicationsById}
              loading={paymentHistoryLoading || loading}
              error={paymentHistoryError}
              query={paymentSearch}
              onQueryChange={setPaymentSearch}
              onRefresh={() => { void loadPaymentHistory() }}
              onOpen={openDetails}
              onViewProof={viewPaymentProof}
            />
          </>
        )}

        {view === 'Commission' && (
          <CommissionSettings
            rate={defaultCommissionRate}
            loading={commissionSettingsLoading}
            saving={commissionSettingsSaving}
            error={commissionSettingsError}
            saved={commissionSettingsSaved}
            onRateChange={(rate) => {
              setDefaultCommissionRate(rate)
              setCommissionSettingsSaved(false)
            }}
            onSave={() => { void saveDefaultCommissionRate() }}
          />
        )}

        {view === 'Settings' && (
          <StandardRateSettings
            weeklyRate={standardWeeklyRate}
            monthlyRate={standardMonthlyRate}
            loading={commissionSettingsLoading}
            saving={standardRateSettingsSaving}
            error={standardRateSettingsError}
            saved={standardRateSettingsSaved}
            onWeeklyRateChange={(rate) => {
              setStandardWeeklyRate(rate)
              setStandardRateSettingsSaved(false)
            }}
            onMonthlyRateChange={(rate) => {
              setStandardMonthlyRate(rate)
              setStandardRateSettingsSaved(false)
            }}
            onSave={() => { void saveStandardRates() }}
          />
        )}

        {view === 'History' && (
          <ApplicationTable
            applications={visibleApplications}
            loading={loading}
            onOpen={openDetails}
            title="Archived applications"
            query={search}
            onQueryChange={setSearch}
            onRefresh={() => { void loadApplications() }}
          />
        )}
      </section>

      {selected && <ApplicationDialog
        application={selected}
        documents={documentLinks}
        documentError={documentError}
        payments={payments}
        paymentProofLinks={paymentProofLinks}
        paymentsLoading={paymentsLoading}
        paymentError={paymentError}
        paymentLoadError={paymentLoadError}
        notes={notes}
        notesLoading={notesLoading}
        noteError={noteError}
        addingNote={addingNote}
        actionError={actionError}
        updating={updating}
        reminderSending={reminderSendingId === selected.id}
        reminderFeedback={reminderFeedback?.loanId === selected.id ? reminderFeedback : null}
        receiptSendingId={receiptSendingId}
        receiptFeedback={receiptFeedback}
        onClose={() => setSelected(null)}
        onStatusChange={(status, interestRate) => updateStatus(status, interestRate ?? null)}
        onRecordDisbursement={recordDisbursement}
        onAddNote={addClientNote}
        onRecordPayment={addScheduledPayment}
        onSendPaymentReminder={sendPaymentReminder}
        onSendPaymentReceipt={sendPaymentReceipt}
        onArchive={() => { void archiveClient() }}
        onRestore={() => { void restoreClient() }}
      />}
    </main>
  )
}

function StandardRateSettings({
  weeklyRate,
  monthlyRate,
  loading,
  saving,
  error,
  saved,
  onWeeklyRateChange,
  onMonthlyRateChange,
  onSave,
}: {
  weeklyRate: string
  monthlyRate: string
  loading: boolean
  saving: boolean
  error: string
  saved: boolean
  onWeeklyRateChange: (rate: string) => void
  onMonthlyRateChange: (rate: string) => void
  onSave: () => void
}) {
  const validRates = isValidStandardRate(weeklyRate) && isValidStandardRate(monthlyRate)

  return (
    <section className="applications-panel commission-settings-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Lending settings</p><h2>Standard interest rates</h2></div>
      </div>
      <form className="commission-settings-form" onSubmit={(event) => { event.preventDefault(); onSave() }}>
        <p>Set the standard interest rate automatically used for new loan applications. Individual approved loans can still have a custom rate.</p>
        <div className="form-grid">
          <label className="field">Weekly standard rate (%)<input
            required
            type="number"
            min="0"
            max="999.99"
            step="0.01"
            value={weeklyRate}
            disabled={loading || saving}
            onWheel={(event) => { event.preventDefault(); event.currentTarget.blur() }}
            onChange={(event) => onWeeklyRateChange(event.target.value)}
          /></label>
          <label className="field">Monthly standard rate (%)<input
            required
            type="number"
            min="0"
            max="999.99"
            step="0.01"
            value={monthlyRate}
            disabled={loading || saving}
            onWheel={(event) => { event.preventDefault(); event.currentTarget.blur() }}
            onChange={(event) => onMonthlyRateChange(event.target.value)}
          /></label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {saved && <p className="commission-saved" role="status">Standard interest rates saved for new loan applications.</p>}
        <button className="button-primary" type="submit" disabled={loading || saving || !validRates}>
          {loading ? 'Loading settings…' : saving ? 'Saving…' : 'Save standard rates'}<Check size={15} />
        </button>
        <p className="calculation-note">Changing these rates does not alter existing loans or signed applications.</p>
      </form>
    </section>
  )
}

function CommissionSettings({
  rate,
  loading,
  saving,
  error,
  saved,
  onRateChange,
  onSave,
}: {
  rate: string
  loading: boolean
  saving: boolean
  error: string
  saved: boolean
  onRateChange: (rate: string) => void
  onSave: () => void
}) {
  const validRate = isValidCommissionRate(rate)
  const exampleCommission = validRate ? calculateCommissionCents(30000n, rate) : null

  return (
    <section className="applications-panel commission-settings-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Staff earnings</p><h2>Commission defaults</h2></div>
      </div>
      <form className="commission-settings-form" onSubmit={(event) => { event.preventDefault(); onSave() }}>
        <p>Choose the commission rate automatically assigned to new loan applications. You can set a different rate for any individual loan from its review details.</p>
        <label className="field commission-rate-field">Default staff commission (%)<input
          required
          type="number"
          min="0"
          max="100"
          step="0.01"
          value={rate}
          disabled={loading || saving}
          onChange={(event) => onRateChange(event.target.value)}
        /></label>
        <div className="commission-example">
          <span><small>Example split on ₱300 interest</small><b>{exampleCommission === null ? 'Enter a rate from 0 to 100%.' : `${formatCents(exampleCommission)} staff · ${formatCents(30000n - exampleCommission)} owner`}</b></span>
          <Percent size={18} />
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {saved && <p className="commission-saved" role="status">Default commission saved for new loan applications.</p>}
        <button className="button-primary" type="submit" disabled={loading || saving || !validRate}>
          {loading ? 'Loading setting…' : saving ? 'Saving…' : 'Save default rate'}<Check size={15} />
        </button>
        <p className="calculation-note">Changing this default does not alter existing loans. Commission is calculated from loan interest, not principal.</p>
      </form>
    </section>
  )
}

function ApplicationTable({
  applications,
  loading,
  onOpen,
  title,
  onViewAll,
  viewAllLabel = 'View all',
  query,
  onQueryChange,
  onRefresh,
  showDueDate = false,
  nextDuePayments,
  dueDatesLoading = false,
  dueDatesError = '',
  duePaymentRecords = [],
}: {
  applications: LoanRecord[]
  loading: boolean
  onOpen: (application: LoanRecord) => void
  title: string
  onViewAll?: () => void
  viewAllLabel?: string
  query?: string
  onQueryChange?: (value: string) => void
  onRefresh?: () => void
  showDueDate?: boolean
  nextDuePayments?: Map<string, DueReminder>
  dueDatesLoading?: boolean
  dueDatesError?: string
  duePaymentRecords?: DuePaymentRecord[]
}) {
  const [selectedApplicationId, setSelectedApplicationId] = useState<string | null>(null)
  const [sortOption, setSortOption] = useState<ApplicationSortOption>('newest')

  const sortedApplications = useMemo(() => {
    const records = [...applications]
    const paidInstallmentCounts = new Map<string, number>()

    for (const application of records) {
      if (!application.disbursed_at) continue
      const interest = calculateInterestCents(
        application.principal_amount,
        application.interest_rate,
        application.term_months,
        application.term_code,
        application.interest_basis,
      )
      const total = decimalToCents(application.principal_amount) + interest
      const schedule = createPaymentSchedule(
        application.disbursed_at,
        application.payment_frequency,
        application.payment_day,
        application.term_months,
        application.term_code,
        total,
        application.schedule_version,
      )
      const paidByDueDate = new Map<string, bigint>()
      for (const payment of duePaymentRecords) {
        if (payment.loan_id !== application.id || !payment.scheduled_due_date) continue
        paidByDueDate.set(
          payment.scheduled_due_date,
          (paidByDueDate.get(payment.scheduled_due_date) ?? 0n) + decimalToCents(payment.amount),
        )
      }
      paidInstallmentCounts.set(application.id, schedule.filter((scheduled) =>
        (paidByDueDate.get(scheduled.dueDate) ?? 0n) >= scheduled.amountCents
      ).length)
    }

    const statusOrder: Record<ClientStatus, number> = { pending: 0, approved: 1, rejected: 2 }
    const dueTime = (application: LoanRecord) => {
      const due = nextDuePayments?.get(application.id)
      return due ? due.daysUntilDue : Number.POSITIVE_INFINITY
    }

    records.sort((left, right) => {
      switch (sortOption) {
        case 'oldest':
          return left.created_at.localeCompare(right.created_at)
        case 'nearest-due':
          return dueTime(left) - dueTime(right)
        case 'overdue':
          return (nextDuePayments?.get(left.id)?.daysUntilDue ?? 0) - (nextDuePayments?.get(right.id)?.daysUntilDue ?? 0)
        case 'most-paid':
          return (paidInstallmentCounts.get(right.id) ?? 0) - (paidInstallmentCounts.get(left.id) ?? 0)
        case 'least-paid':
          return (paidInstallmentCounts.get(left.id) ?? 0) - (paidInstallmentCounts.get(right.id) ?? 0)
        case 'largest-loan':
          return decimalToCents(right.principal_amount) > decimalToCents(left.principal_amount) ? 1 : -1
        case 'smallest-loan':
          return decimalToCents(left.principal_amount) > decimalToCents(right.principal_amount) ? 1 : -1
        case 'status':
          return statusOrder[left.clients.status] - statusOrder[right.clients.status]
        case 'newest':
        default:
          return right.created_at.localeCompare(left.created_at)
      }
    })
    return records
  }, [applications, duePaymentRecords, nextDuePayments, sortOption])

  function openApplication(application: LoanRecord) {
    setSelectedApplicationId(application.id)
    onOpen(application)
  }

  return (
    <section className="applications-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Client records</p><h2>{title}</h2></div>
        <div className="panel-tools">
          {onQueryChange && <label className="search-control"><Search size={16} /><input value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="Search applicants" /></label>}
          <label className="sort-control">
            <SlidersHorizontal size={14} />
            <select value={sortOption} onChange={(event) => setSortOption(event.target.value as ApplicationSortOption)} aria-label="Sort applications">
              <option value="newest">Newest submitted</option>
              <option value="oldest">Oldest submitted</option>
              <option value="nearest-due">Nearest due date</option>
              <option value="overdue">Overdue first</option>
              <option value="most-paid">Most paid installments</option>
              <option value="least-paid">Least paid installments</option>
              <option value="largest-loan">Largest loan</option>
              <option value="smallest-loan">Smallest loan</option>
              <option value="status">Application status</option>
            </select>
          </label>
          {onRefresh && <button className="refresh-button" onClick={onRefresh}>Refresh</button>}
          {onViewAll && <button className="text-button" onClick={onViewAll}>{viewAllLabel} <ArrowRight size={14} /></button>}
        </div>
      </div>
      <div className="table-scroll">
        <table className="application-table">
          <thead><tr><th>Applicant</th><th>Loan / payment ref</th><th>Loan request</th><th>Payment schedule</th><th>Submitted</th>{showDueDate && <th>Next payment due</th>}<th>Review status</th></tr></thead>
          <tbody>
            {loading ? <tr><td className="table-message" colSpan={showDueDate ? 7 : 6}>Loading secure records…</td></tr> : sortedApplications.map((application) => {
              const { clients: client } = application
              const nextDue = nextDuePayments?.get(application.id)
              return (
                <tr
                  key={application.id}
                  className={selectedApplicationId === application.id ? 'application-row is-open' : 'application-row'}
                  tabIndex={0}
                  aria-label={`Review application for ${client.first_name} ${client.last_name}`}
                  aria-haspopup="dialog"
                  aria-selected={selectedApplicationId === application.id}
                  onClick={() => openApplication(application)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openApplication(application)
                    }
                  }}
                >
                  <td><span className="applicant-cell"><i>{initials(client.first_name, client.last_name)}</i><span><b>{client.first_name} {client.last_name}</b><small>{client.email || 'No email provided'}</small></span></span></td>
                  <td><span className="loan-reference"><small>LOAN / PAYMENT REF</small><code>{application.id}</code></span></td>
                  <td><span className="loan-cell"><b>{pesos(application.principal_amount)}</b><small>{termLabel(application.term_code, application.term_months)}</small></span></td>
                  <td>{paymentFrequencyLabel(application.payment_frequency, application.payment_day, application.schedule_version)}</td>
                  <td>{new Date(client.created_at).toLocaleDateString('en-PH', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                  {showDueDate && <td>
                    {dueDatesLoading
                      ? <span className="client-due-cell muted">Checking due dates…</span>
                      : dueDatesError
                        ? <span className="client-due-cell muted">Due date unavailable</span>
                        : nextDue
                          ? <span className="client-due-cell">
                            <b>{formatDateOnly(nextDue.dueDate)}</b>
                            <small className={`client-due-status ${nextDue.daysUntilDue < 0 ? 'overdue' : nextDue.daysUntilDue <= dueSoonDays ? 'due-soon' : 'upcoming'}`}>
                              {nextDue.daysUntilDue < 0
                                ? `${Math.abs(nextDue.daysUntilDue)} day${Math.abs(nextDue.daysUntilDue) === 1 ? '' : 's'} overdue`
                                : nextDue.daysUntilDue === 0
                                  ? 'Due today'
                                  : nextDue.daysUntilDue <= dueSoonDays
                                    ? `Due in ${nextDue.daysUntilDue} day${nextDue.daysUntilDue === 1 ? '' : 's'}`
                                    : `Due in ${nextDue.daysUntilDue} days`}
                            </small>
                            <small>{formatCents(nextDue.remainingCents)} remaining</small>
                          </span>
                          : <span className="client-due-cell muted">
                            {client.status === 'approved' && application.disbursed_at ? 'All installments paid' : 'Not scheduled'}
                          </span>}
                  </td>}
                  <td><span className={`status-pill ${client.status}`}>{client.status}</span></td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!loading && applications.length === 0 && <div className="empty-table"><span className="empty-icon"><Search size={18} /></span><b>No applications found</b><span>New client applications will appear here.</span></div>}
      </div>
    </section>
  )
}

function PendingPaymentSubmissions({
  submissions,
  loading,
  error,
  viewedSubmissionIds,
  onRefresh,
  onViewProof,
  onApprove,
  onReject,
}: {
  submissions: PaymentSubmission[]
  loading: boolean
  error: string
  viewedSubmissionIds: Set<string>
  onRefresh: () => void
  onViewProof: (submission: PaymentSubmission) => void
  onApprove: (submission: PaymentSubmission) => void
  onReject: (submissionId: string) => void
}) {
  return (
    <section className="applications-panel pending-payment-panel" aria-live="polite">
      <div className="panel-heading">
        <div><p className="eyebrow">Borrower submissions</p><h2>Pending payment approvals</h2></div>
        <button className="refresh-button" onClick={onRefresh}>Refresh</button>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      <div className="table-scroll">
        <table className="application-table">
          <thead><tr><th>Loan</th><th>Amount</th><th>Due date</th><th>Submitted</th><th>Proof</th><th>Review</th></tr></thead>
          <tbody>
            {loading
              ? <tr><td className="table-message" colSpan={6}>Loading pending submissions…</td></tr>
              : submissions.map((submission) => (
                <tr key={submission.id}>
                  <td><code>{submission.loan_id}</code></td>
                  <td><b>{pesos(submission.amount)}</b></td>
                  <td>{formatDateOnly(submission.scheduled_due_date)}</td>
                  <td>{new Date(submission.submitted_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td><button className="payment-open-button" type="button" onClick={() => onViewProof(submission)}>View proof</button></td>
                  <td><div className="pending-payment-actions"><button className="button-primary button-compact" type="button" disabled={!viewedSubmissionIds.has(submission.id)} title={viewedSubmissionIds.has(submission.id) ? 'Approve and record this payment' : 'View the proof before approving'} onClick={() => onApprove(submission)}>Approve</button><button className="decline-button" type="button" onClick={() => onReject(submission.id)}>Reject</button></div></td>
                </tr>
              ))}
          </tbody>
        </table>
        {!loading && submissions.length === 0 && <div className="empty-table"><b>No pending payment submissions</b><span>Borrower proof submissions will appear here for manual review.</span></div>}
      </div>
    </section>
  )
}

function PaymentHistoryTable({
  payments,
  applicationsById,
  loading,
  error,
  query,
  onQueryChange,
  onRefresh,
  onOpen,
  onViewProof,
}: {
  payments: PaymentRecord[]
  applicationsById: Map<string, LoanRecord>
  loading: boolean
  error: string
  query: string
  onQueryChange: (value: string) => void
  onRefresh: () => void
  onOpen: (application: LoanRecord) => void
  onViewProof: (payment: PaymentRecord) => void
}) {
  const [sortOption, setSortOption] = useState<PaymentSortOption>('paid-newest')
  const sortedPayments = useMemo(() => {
    const records = [...payments]
    records.sort((left, right) => {
      switch (sortOption) {
        case 'paid-oldest':
          return left.payment_date.localeCompare(right.payment_date)
        case 'amount-largest':
          return decimalToCents(right.amount) > decimalToCents(left.amount) ? 1 : -1
        case 'amount-smallest':
          return decimalToCents(left.amount) > decimalToCents(right.amount) ? 1 : -1
        case 'due-nearest':
          return (left.scheduled_due_date ?? '9999-12-31').localeCompare(right.scheduled_due_date ?? '9999-12-31')
        case 'borrower': {
          const leftClient = applicationsById.get(left.loan_id)?.clients
          const rightClient = applicationsById.get(right.loan_id)?.clients
          return `${leftClient?.last_name ?? ''} ${leftClient?.first_name ?? ''}`.localeCompare(
            `${rightClient?.last_name ?? ''} ${rightClient?.first_name ?? ''}`,
          )
        }
        case 'paid-newest':
        default:
          return right.payment_date.localeCompare(left.payment_date)
      }
    })
    return records
  }, [applicationsById, payments, sortOption])

  return (
    <section className="applications-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">Payment records</p><h2>Payment history</h2></div>
        <div className="panel-tools">
          <label className="search-control"><Search size={16} /><input value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="Search name or reference" /></label>
          <label className="sort-control">
            <SlidersHorizontal size={14} />
            <select value={sortOption} onChange={(event) => setSortOption(event.target.value as PaymentSortOption)} aria-label="Sort payments">
              <option value="paid-newest">Most recently paid</option>
              <option value="paid-oldest">Oldest paid</option>
              <option value="amount-largest">Largest amount</option>
              <option value="amount-smallest">Smallest amount</option>
              <option value="due-nearest">Nearest due date</option>
              <option value="borrower">Borrower name</option>
            </select>
          </label>
          <button className="refresh-button" onClick={onRefresh}>Refresh</button>
        </div>
      </div>
      {error && <p className="admin-error payment-history-error" role="alert">{error}</p>}
      <div className="table-scroll">
        <table className="application-table payment-history-table">
          <thead><tr><th>Borrower</th><th>Amount paid</th><th>Paid on</th><th>Due date</th><th>Receipt ref</th><th>Proof</th></tr></thead>
          <tbody>
            {loading
              ? <tr><td className="table-message" colSpan={6}>Loading payment records…</td></tr>
              : sortedPayments.map((payment) => {
                const application = applicationsById.get(payment.loan_id)
                const client = application?.clients
                return (
                  <tr
                    key={payment.id}
                    className={application ? 'application-row payment-history-row' : undefined}
                    tabIndex={application ? 0 : undefined}
                    aria-label={application ? `Open payment details for ${client.first_name} ${client.last_name}` : undefined}
                    aria-haspopup={application ? 'dialog' : undefined}
                    onClick={() => { if (application) onOpen(application) }}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        if (application) onOpen(application)
                      }

                    }}
                  >
                    <td><span className="applicant-cell"><i>{client ? initials(client.first_name, client.last_name) : '?'}</i><span><b>{client ? `${client.first_name} ${client.last_name}` : 'Client record unavailable'}</b><small>{client?.email ?? 'Client email unavailable'}</small><small className="payment-client-id">{payment.loan_id}</small></span></span></td>
                    <td><b className="payment-amount">{pesos(payment.amount)}</b></td>
                    <td>{new Date(payment.payment_date).toLocaleString('en-PH', { day: 'numeric', month: 'short', year: '2-digit', hour: 'numeric', minute: '2-digit', second: '2-digit' })}</td>
                    <td>{payment.scheduled_due_date ? formatDateOnly(payment.scheduled_due_date) : 'Unscheduled'}</td>
                    <td title={payment.reference || undefined}>{payment.reference || '—'}</td>
                    <td>{payment.proof_path
                      ? <button className="payment-open-button payment-proof-link" type="button" aria-label={`View proof for ${payment.loan_id}`} onClick={(event) => { event.stopPropagation(); onViewProof(payment) }}>Attached</button>
                      : <span className="payment-proof-status">None</span>}</td>
                  </tr>
                )
              })}
          </tbody>
        </table>
        {!loading && payments.length === 0 && <div className="empty-table"><span className="empty-icon"><Banknote size={18} /></span><b>{error ? 'Payments could not be loaded' : query ? 'No matching payments' : 'No payments recorded yet'}</b><span>{error ? 'Refresh to try loading payment records again.' : 'Recorded payments will appear here with the borrower and loan reference.'}</span></div>}
      </div>
    </section>
  )
}

function ScheduledPaymentItem({
  scheduledPayment,
  scheduledPayments,
  commissionRate,
  commissionCents,
  paymentRecords,
  proofLinks,
  disabled,
  receiptSendingId,
  receiptFeedback,
  onRecordPayment,
  onSendPaymentReceipt,
}: {
  scheduledPayment: ScheduledPayment
  scheduledPayments: ScheduledPayment[]
  commissionRate: number | string
  commissionCents: bigint
  paymentRecords: PaymentRecord[]
  proofLinks: Record<string, string>
  disabled: boolean
  receiptSendingId: string | null
  receiptFeedback: { paymentId: string; status: 'success' | 'error'; message: string } | null
  onRecordPayment: (payment: NewScheduledPayment) => Promise<boolean>
  onSendPaymentReceipt: (paymentId: string) => Promise<boolean>
}) {
  const [proof, setProof] = useState<File | null>(null)
  const installmentPayments = paymentRecords.filter((payment) => payment.scheduled_due_date === scheduledPayment.dueDate)
  const paidCents = installmentPayments.reduce((total, payment) => total + decimalToCents(payment.amount), 0n)
  const remainingCents = paidCents >= scheduledPayment.amountCents ? 0n : scheduledPayment.amountCents - paidCents
  const [amount, setAmount] = useState(centsToInput(remainingCents))
  const [paymentDate, setPaymentDate] = useState(localDateInputValue())
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const proofInput = useRef<HTMLInputElement>(null)
  const remainingLoanCents = scheduledPayments.reduce((total, scheduled) => {
    const scheduledPaidCents = paymentRecords
      .filter((payment) => payment.scheduled_due_date === scheduled.dueDate)
      .reduce((sum, payment) => sum + decimalToCents(payment.amount), 0n)
    return total + (scheduledPaidCents >= scheduled.amountCents ? 0n : scheduled.amountCents - scheduledPaidCents)
  }, 0n)
  const scheduledOwnerRemittanceCents = scheduledPayment.amountCents - commissionCents
  const paidOwnerRemittanceCents = paidCents >= scheduledOwnerRemittanceCents
    ? scheduledOwnerRemittanceCents
    : paidCents
  const remainingOwnerRemittanceCents = scheduledOwnerRemittanceCents - paidOwnerRemittanceCents
  useEffect(() => {
    setAmount(centsToInput(remainingCents))
  }, [scheduledPayment.dueDate, remainingCents])
  const paymentStatus = remainingCents === 0n
    ? 'Paid'
    : scheduledPayment.dueDate < localDateInputValue()
      ? 'Overdue'
      : paidCents > 0n
        ? 'Partially paid'
        : 'Unpaid'

  function chooseProof(file: File | undefined) {
    setError('')
    if (!file) {
      setProof(null)
      return
    }
    if (!allowedPaymentProofTypes.includes(file.type)) {
      setProof(null)
      setError('Choose a JPG, PNG, WEBP, or PDF proof.')
      return
    }
    if (file.size > maxFileSize) {
      setProof(null)
      setError('The payment proof must be smaller than 10 MB.')
      return
    }
    setProof(file)
  }

  async function viewOwnerPaymentQr(bank: 'MariBank' | 'GoTyme') {
    setError('')
    if (!supabase) {
      setError('Payment QR storage is not configured.')
      return
    }

    const qrWindow = window.open('about:blank', '_blank')
    if (!qrWindow) {
      setError('Allow pop-ups to view the payment QR code.')
      return
    }

    const path = bank === 'MariBank' ? 'maribank.jpg' : 'gotyme.jpg'
    try {
      const { data, error: signedUrlError } = await supabase.storage
        .from('staff-payment-qr')
        .createSignedUrl(path, 600)
      if (signedUrlError || !data?.signedUrl) {
        qrWindow.close()
        setError(signedUrlError?.message ?? `Could not open the ${bank} QR code.`)
        return
      }
      qrWindow.opener = null
      qrWindow.location.replace(data.signedUrl)
    } catch (cause) {
      qrWindow.close()
      setError(getErrorMessage(cause, `Could not open the ${bank} QR code.`))
    }
  }

  async function submitPayment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!proof) {
      setError('Upload proof of payment before recording this installment.')
      return
    }

    setSaving(true)
    try {
      const saved = await onRecordPayment({
        dueDate: scheduledPayment.dueDate,
        amount,
        paymentDate,
        scheduledAmountCents: scheduledPayment.amountCents,
        scheduledPayments,
        proof,
      })
      if (saved) {
        setProof(null)
        if (proofInput.current) proofInput.current.value = ''
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <li className={`scheduled-payment-item ${paymentStatus.toLowerCase().replace(' ', '-')}`}>
      <div className="scheduled-payment-heading">
        <span><small>Due date</small><b>{formatDateOnly(scheduledPayment.dueDate, { day: 'numeric', month: 'short', year: 'numeric' })}</b></span>
        <span><small>Paid to date</small><b>{formatCents(paidCents)}</b></span>
        <span className="scheduled-payment-remaining">
          <span><small>Remaining</small><b>{formatCents(remainingCents)}</b></span>
          <b className={`scheduled-payment-status ${paymentStatus.toLowerCase().replace(' ', '-')}`}>{paymentStatus}</b>
        </span>
      </div>
      <div className="scheduled-payment-breakdown">
        <span className="collect-amount"><small>Collect from borrower</small><b>{formatCents(scheduledPayment.amountCents)}</b></span>
        <span className="commission-amount"><small>Your commission · {rateLabel(commissionRate)}</small><b>{formatCents(commissionCents)}</b></span>
        <span className="owner-amount"><small>Total send to owner</small><b>{formatCents(scheduledOwnerRemittanceCents)}</b></span>
        <span className="owner-paid-amount"><small>Sent to owner</small><b>{formatCents(paidOwnerRemittanceCents)}</b></span>
        <span className="owner-remaining-amount"><small>Remaining to send to owner</small><b>{formatCents(remainingOwnerRemittanceCents)}</b></span>
      </div>
      {installmentPayments.length > 0 && (
        <div className="payment-receipts">
          {installmentPayments.map((payment) => (
            <div className="payment-receipt-row" key={payment.id}>
              <span className="payment-receipt-detail">
                <b>{pesos(payment.amount)}</b>
                <small>{formatDateOnly(payment.payment_date.slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' })}</small>
              </span>
              <span className="payment-receipt-actions">
                {proofLinks[payment.id]
                  ? <a href={proofLinks[payment.id]} target="_blank" rel="noreferrer"><FileCheck2 size={13} /> View payment proof</a>
                  : <small>{payment.proof_path ? 'Proof link unavailable' : 'No proof attached'}</small>}
                <button
                  className="invoice-download-button payment-receipt-email"
                  type="button"
                  disabled={receiptSendingId === payment.id}
                  onClick={() => { void onSendPaymentReceipt(payment.id) }}
                >
                  <Mail size={13} />
                  {receiptSendingId === payment.id ? 'Sending receipt…' : 'Email receipt'}
                </button>
              </span>
            </div>
          ))}
          {receiptFeedback && installmentPayments.some((payment) => payment.id === receiptFeedback.paymentId) && (
            <p className={receiptFeedback.status === 'error' ? 'form-error payment-receipt-feedback' : 'documents-loading payment-receipt-feedback'} role={receiptFeedback.status === 'error' ? 'alert' : 'status'}>
              {receiptFeedback.message}
            </p>
          )}
        </div>
      )}
      {remainingCents > 0n && (
        <form className="scheduled-payment-form" onSubmit={(event) => { void submitPayment(event) }}>
          <div className="payment-qr-actions">
            <span>Use either QR to send the owner’s share after commission.</span>
            <button type="button" onClick={() => { void viewOwnerPaymentQr('MariBank') }}><QrCode size={13} /> View MariBank</button>
            <button type="button" onClick={() => { void viewOwnerPaymentQr('GoTyme') }}><QrCode size={13} /> View GoTyme</button>
          </div>
          <div className="payment-entry-grid">
            <label className="field">Actual payment amount<div className="payment-amount-input"><span aria-hidden="true">₱</span><input required inputMode="decimal" type="number" min={centsToInput(remainingCents)} max={centsToInput(remainingLoanCents)} step="0.01" value={amount} onWheel={(event) => { event.preventDefault(); event.currentTarget.blur() }} onChange={(event) => { setAmount(event.target.value); setError('') }} /></div></label>
            <label className="field">Payment date<input required type="date" value={paymentDate} onChange={(event) => { setPaymentDate(event.target.value); setError('') }} /></label>
          </div>
          <label className="field payment-proof-field">Payment proof (JPG, PNG, WEBP, PDF)<input ref={proofInput} required type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => chooseProof(event.target.files?.[0])} /></label>
          {proof && <span className="payment-proof-name">{proof.name}</span>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button-primary button-compact" type="submit" disabled={disabled || saving}>{saving ? 'Saving payment…' : 'Record payment'}</button>
        </form>
      )}
    </li>
  )
}

function ApplicationDialog({
  application,
  documents,
  documentError,
  payments,
  paymentProofLinks,
  paymentsLoading,
  paymentError,
  paymentLoadError,
  notes,
  notesLoading,
  noteError,
  addingNote,
  actionError,
  updating,
  reminderSending,
  reminderFeedback,
  receiptSendingId,
  receiptFeedback,
  onClose,
  onStatusChange,
  onRecordDisbursement,
  onAddNote,
  onRecordPayment,
  onSendPaymentReminder,
  onSendPaymentReceipt,
  onArchive,
  onRestore,
}: {
  application: LoanRecord
  documents: DocumentLinks | null
  documentError: string
  payments: PaymentRecord[]
  paymentProofLinks: Record<string, string>
  paymentsLoading: boolean
  paymentError: string
  paymentLoadError: string
  notes: ClientNote[]
  notesLoading: boolean
  noteError: string
  addingNote: boolean
  actionError: string
  updating: boolean
  reminderSending: boolean
  reminderFeedback: { status: 'success' | 'error'; message: string } | null
  receiptSendingId: string | null
  receiptFeedback: { paymentId: string; status: 'success' | 'error'; message: string } | null
  onClose: () => void
  onStatusChange: (status: Exclude<ClientStatus, 'pending'>, interestRate?: string | null) => Promise<boolean>
  onRecordDisbursement: (disbursedAt: string, proof: File) => Promise<boolean>
  onAddNote: (note: string) => Promise<boolean>
  onRecordPayment: (payment: NewScheduledPayment) => Promise<boolean>
  onSendPaymentReminder: (loanId: string) => Promise<boolean>
  onSendPaymentReceipt: (paymentId: string) => Promise<boolean>
  onArchive: () => void
  onRestore: () => void
}) {
  const { clients: client } = application
  const currentDocuments = documents?.applicationId === application.id ? documents : null
  const hasPayoutQr = Boolean(client.payout_qr_path?.startsWith(`${application.client_id}/`))
  const [disbursedAtInput, setDisbursedAtInput] = useState(localDateInputValue())
  const [disbursementProof, setDisbursementProof] = useState<File | null>(null)
  const [disbursementError, setDisbursementError] = useState('')
  const [invoiceError, setInvoiceError] = useState('')
  const [generatingInvoice, setGeneratingInvoice] = useState(false)
  const [noteDraft, setNoteDraft] = useState('')
  const [customizeInterestRate, setCustomizeInterestRate] = useState(false)
  const [customInterestRate, setCustomInterestRate] = useState(String(application.interest_rate))
  const disbursementProofInput = useRef<HTMLInputElement>(null)
  const isArchived = client.archived_at !== null
  const isPending = client.status === 'pending' && !isArchived
  const hasDisbursementDate = client.status === 'approved' && application.disbursed_at !== null
  const awaitingDisbursement = client.status === 'approved' && application.disbursed_at === null && !isArchived
  const scheduleStart = hasDisbursementDate ? application.disbursed_at ?? '' : isPending ? localDateInputValue() : disbursedAtInput
  const defaultRate = application.term_code === '1_week' ? '10'
    : application.term_code === '2_weeks' ? '20'
      : application.term_code === '1_month' ? '20'
        : application.term_code === '2_months' ? '40' : '0'
  const effectiveRate = application.contract_path || decimalToCents(application.interest_rate) > 0n
    ? String(application.interest_rate)
    : defaultRate
  const effectiveInterestBasis = application.contract_path || decimalToCents(application.interest_rate) > 0n
    ? application.interest_basis
    : 'total'
  const projectedRate = isPending && customizeInterestRate ? customInterestRate : effectiveRate
  const projectedInterestBasis = isPending && customizeInterestRate ? 'total' : effectiveInterestBasis
  const rateIsValid = /^\d{1,3}(?:\.\d{1,2})?$/.test(projectedRate)
    && decimalToCents(projectedRate) <= 99999n
  const interestCents = rateIsValid
    ? calculateInterestCents(application.principal_amount, projectedRate, application.term_months, application.term_code, projectedInterestBasis)
    : null
  const totalReturnCents = interestCents === null
    ? null
    : decimalToCents(application.principal_amount) + interestCents
  const paymentCommissionRate = String(application.staff_commission_rate)
  const staffCommissionCents = interestCents !== null
    ? calculateCommissionCents(interestCents, paymentCommissionRate)
    : null
  const ownerInterestCents = staffCommissionCents === null || interestCents === null
    ? null
    : interestCents - staffCommissionCents
  const schedule = totalReturnCents !== null && parseDateOnly(scheduleStart)
    ? createPaymentSchedule(scheduleStart, application.payment_frequency, application.payment_day, application.term_months, application.term_code, totalReturnCents, application.schedule_version)
    : []
  const hasOutstandingBalance = schedule.some((installment) => {
    const paidCents = payments
      .filter((payment) => payment.scheduled_due_date === installment.dueDate)
      .reduce((total, payment) => total + decimalToCents(payment.amount), 0n)
    return paidCents < installment.amountCents
  })
  const paymentCommissionTotalCents = staffCommissionCents ?? 0n
  const commissionByDueDate = allocateCommissionAcrossPayments(paymentCommissionTotalCents, schedule)

  useEffect(() => {
    setDisbursedAtInput(application.disbursed_at ?? localDateInputValue())
    setDisbursementProof(null)
    setDisbursementError('')
    setInvoiceError('')
    setNoteDraft('')
    setCustomizeInterestRate(false)
    setCustomInterestRate(String(application.interest_rate))
  }, [application.id, application.disbursed_at])

  async function downloadInvoice() {
    if (!hasDisbursementDate || !totalReturnCents || schedule.length === 0) {
      setInvoiceError('The approved loan does not have a complete repayment schedule.')
      return
    }

    setGeneratingInvoice(true)
    setInvoiceError('')
    try {
      const { jsPDF } = await import('jspdf')
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
      const pageWidth = pdf.internal.pageSize.getWidth()
      const pageHeight = pdf.internal.pageSize.getHeight()
      const margin = 17
      const contentWidth = pageWidth - margin * 2
      const php = (cents: bigint) => formatCents(cents).replace('₱', 'PHP ')
      let y = 47

      pdf.setProperties({ title: `E-Loan Invoice ${application.id}`, author: 'E-Loan' })
      pdf.setFillColor(36, 80, 57)
      pdf.rect(0, 0, pageWidth, 37, 'F')
      pdf.setTextColor(255, 255, 255)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(20)
      pdf.text('E-Loan', margin, 17)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(9)
      pdf.text('Emergency Loan', margin, 24)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(10)
      pdf.text('LOAN INVOICE & REPAYMENT SCHEDULE', pageWidth - margin, 17, { align: 'right' })
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(6)
      pdf.text('PAYMENT REFERENCE · INCLUDE WHEN PAYING', pageWidth - margin, 24, { align: 'right' })
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(10)
      pdf.text(application.id, pageWidth - margin, 31, { align: 'right' })

      const drawField = (label: string, value: string, x: number, rowY: number, labelWidth = 31) => {
        pdf.setFont('helvetica', 'bold')
        pdf.setFontSize(7)
        pdf.setTextColor(112, 126, 115)
        pdf.text(label.toUpperCase(), x, rowY)
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(9)
        pdf.setTextColor(41, 58, 46)
        const lines = pdf.splitTextToSize(value || '—', contentWidth / 2 - labelWidth - 3)
        pdf.text(lines, x + labelWidth, rowY)
        return Math.max(1, lines.length) * 4.2
      }

      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(8)
      pdf.setTextColor(43, 101, 74)
      pdf.text('BORROWER DETAILS', margin, y)
      y += 7
      const firstColumnX = margin
      const secondColumnX = margin + contentWidth / 2
      const borrowerRows: Array<[string, string, string, string]> = [
        ['Borrower', `${client.first_name} ${client.last_name}`, 'Issued', new Date().toLocaleDateString('en-PH')],
        ['Contact', displayContactNumber(client.contact_number), 'Email', client.email ?? 'Not provided'],
        ['Address', client.address, 'Disbursed', application.disbursed_at ? formatDateOnly(application.disbursed_at) : 'Not recorded'],
      ]
      borrowerRows.forEach(([leftLabel, leftValue, rightLabel, rightValue]) => {
        const rowHeight = Math.max(
          drawField(leftLabel, leftValue, firstColumnX, y),
          drawField(rightLabel, rightValue, secondColumnX, y),
        )
        y += rowHeight + 4
      })

      y += 2
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(8)
      pdf.setTextColor(43, 101, 74)
      pdf.text('LOAN SUMMARY', margin, y)
      y += 4
      pdf.setDrawColor(225, 232, 223)
      pdf.setFillColor(247, 249, 245)
      pdf.roundedRect(margin, y, contentWidth, 23, 2, 2, 'FD')
      const summaries: Array<[string, string]> = [
        ['PRINCIPAL', php(decimalToCents(application.principal_amount))],
        ['TOTAL INTEREST', `${rateLabel(application.interest_rate)} · ${php(interestCents ?? 0n)}`],
        ['TOTAL TO REPAY', php(totalReturnCents)],
        ['PAYMENT TERMS', `${termLabel(application.term_code, application.term_months)} · ${paymentFrequencyLabel(application.payment_frequency, application.payment_day, application.schedule_version)}`],
      ]
      summaries.forEach(([label, value], index) => {
        const column = index % 2
        const row = Math.floor(index / 2)
        const x = margin + 5 + column * (contentWidth / 2)
        const itemY = y + 6 + row * 10
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(6.5)
        pdf.setTextColor(112, 126, 115)
        pdf.text(label, x, itemY)
        pdf.setFont('helvetica', 'bold')
        pdf.setFontSize(8)
        pdf.setTextColor(41, 58, 46)
        pdf.text(pdf.splitTextToSize(value, contentWidth / 2 - 10), x, itemY + 4)
      })
      y += 31

      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(8)
      pdf.setTextColor(43, 101, 74)
      pdf.text('SCHEDULED PAYMENTS', margin, y)
      y += 4
      const columns = [margin, margin + 14, margin + 60, margin + 106, margin + 148, margin + contentWidth]
      const headerY = y
      pdf.setFillColor(239, 244, 237)
      pdf.rect(margin, headerY, contentWidth, 8, 'F')
      pdf.setFontSize(6.5)
      pdf.setTextColor(78, 96, 82)
      pdf.text('#', columns[0] + 2, headerY + 5.3)
      pdf.text('DUE DATE', columns[1] + 2, headerY + 5.3)
      pdf.text('SCHEDULED (PHP)', columns[2] + 2, headerY + 5.3)
      pdf.text('PAID (PHP)', columns[3] + 2, headerY + 5.3)
      pdf.text('STATUS', columns[4] + 2, headerY + 5.3)
      y += 8

      schedule.forEach((scheduledPayment, index) => {
        const paid = payments
          .filter((payment) => payment.scheduled_due_date === scheduledPayment.dueDate)
          .reduce((sum, payment) => sum + decimalToCents(payment.amount), 0n)
        const status = paid >= scheduledPayment.amountCents
          ? 'Paid'
          : paid > 0n
            ? 'Partially paid'
            : 'Unpaid'
        if (index % 2 === 1) {
          pdf.setFillColor(250, 251, 249)
          pdf.rect(margin, y, contentWidth, 8, 'F')
        }
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(7.5)
        pdf.setTextColor(52, 69, 57)
        pdf.text(String(index + 1), columns[0] + 2, y + 5.3)
        pdf.text(formatDateOnly(scheduledPayment.dueDate, { day: 'numeric', month: 'short', year: 'numeric' }), columns[1] + 2, y + 5.3)
        pdf.text(php(scheduledPayment.amountCents), columns[2] + 2, y + 5.3)
        pdf.text(php(paid), columns[3] + 2, y + 5.3)
        pdf.text(status, columns[4] + 2, y + 5.3)
        pdf.setDrawColor(232, 237, 230)
        pdf.line(margin, y + 8, margin + contentWidth, y + 8)
        y += 8
      })

      y += 9
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(8)
      pdf.setTextColor(43, 101, 74)
      pdf.text('TERMS AND CONDITIONS', margin, y)
      y += 5
      const terms = [
        '1. The borrower acknowledges the principal, total interest rate, total repayment amount, and due dates shown in this invoice.',
        `2. The borrower agrees to pay each installment by its scheduled due date using the payment method confirmed by E-Loan and include loan reference ${application.id}.`,
        '3. The interest shown is the total flat interest for this loan. This invoice does not add undisclosed fees or penalties; any additional charge must be separately disclosed in a lawful written agreement.',
        '4. A payment is credited when received and recorded by E-Loan. The borrower should keep payment confirmations and promptly report any discrepancy.',
        '5. Any change to the amount, rate, or schedule must be agreed to in writing by both parties. The borrower should contact E-Loan before a due date if unable to pay as scheduled.',
        '6. By signing below, both parties confirm they have reviewed this schedule and received a copy. The borrower signature acknowledges these terms and does not waive rights under applicable law.',
      ]
      terms.forEach((term) => {
        const lines = pdf.splitTextToSize(term, contentWidth)
        const height = lines.length * 3.8 + 2
        if (y + height > pageHeight - 39) {
          pdf.addPage()
          y = 20
        }
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(7)
        pdf.setTextColor(69, 83, 72)
        pdf.text(lines, margin, y)
        y += height
      })

      const legalNotice = 'Administrative loan summary. Have this document and all lending terms reviewed for compliance with applicable Philippine laws before use.'
      const noticeLines = pdf.splitTextToSize(legalNotice, contentWidth)
      if (y + noticeLines.length * 3.8 + 34 > pageHeight - 12) {
        pdf.addPage()
        y = 20
      }
      y += 2
      pdf.setFont('helvetica', 'italic')
      pdf.setFontSize(6.5)
      pdf.setTextColor(125, 135, 125)
      pdf.text(noticeLines, margin, y)
      y += noticeLines.length * 3.8 + 13
      pdf.setDrawColor(109, 127, 111)
      const signatureWidth = (contentWidth - 18) / 2
      pdf.line(margin, y + 8, margin + signatureWidth, y + 8)
      pdf.line(margin + signatureWidth + 18, y + 8, margin + contentWidth, y + 8)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(7)
      pdf.setTextColor(59, 76, 63)
      pdf.text('BORROWER SIGNATURE', margin, y + 13)
      pdf.text('E-LOAN REPRESENTATIVE', margin + signatureWidth + 18, y + 13)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(6.5)
      pdf.setTextColor(120, 132, 121)
      pdf.text(`Printed name: ${client.first_name} ${client.last_name}`, margin, y + 18)
      pdf.text('Printed name: __________________________', margin + signatureWidth + 18, y + 18)
      pdf.text('Date: __________________', margin, y + 23)
      pdf.text('Date: __________________', margin + signatureWidth + 18, y + 23)

      const pageCount = pdf.getNumberOfPages()
      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
        pdf.setPage(pageNumber)
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(6.5)
        pdf.setTextColor(145, 153, 145)
        pdf.text('E-Loan · Emergency Loan', margin, pageHeight - 7)
        pdf.text(`${pageNumber} / ${pageCount}`, pageWidth - margin, pageHeight - 7, { align: 'right' })
      }
      pdf.save(`E-Loan-${application.id}-invoice.pdf`)
    } catch (cause) {
      setInvoiceError(getErrorMessage(cause, 'Unable to generate the loan invoice PDF.'))
    } finally {
      setGeneratingInvoice(false)
    }
  }

  function chooseDisbursementProof(file: File | undefined) {
    setDisbursementError('')
    if (!file) {
      setDisbursementProof(null)
      return
    }
    if (!allowedPaymentProofTypes.includes(file.type) || file.size > maxFileSize) {
      setDisbursementProof(null)
      setDisbursementError('Choose a JPG, PNG, WEBP, or PDF proof smaller than 10 MB.')
      return
    }
    setDisbursementProof(file)
  }

  async function submitDisbursement() {
    setDisbursementError('')
    if (!parseDateOnly(disbursedAtInput) || !disbursementProof) {
      setDisbursementError('Enter the actual disbursement date and attach proof of funds sent.')
      return
    }
    if (await onRecordDisbursement(disbursedAtInput, disbursementProof)) {
      setDisbursementProof(null)
      if (disbursementProofInput.current) disbursementProofInput.current.value = ''
    }
  }

  async function submitNote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const note = noteDraft.trim()
    if (!note || note.length > 2000) return
    if (await onAddNote(note)) setNoteDraft('')
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="application-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <header className="dialog-header"><div><p className="eyebrow">Application review</p><h2 id="dialog-title">{client.first_name} {client.last_name}</h2></div><button className="dialog-close" onClick={onClose} aria-label="Close details"><X size={19} /></button></header>
        <div className="dialog-content">
          <div className="detail-status-row"><span className={`status-pill ${client.status}`}>{client.status}</span><span>Submitted {new Date(client.created_at).toLocaleDateString('en-PH', { day: 'numeric', month: 'long', year: 'numeric' })}</span>{!isPending && application.disbursed_at && <span>Disbursed {formatDateOnly(application.disbursed_at, { day: 'numeric', month: 'long', year: 'numeric' })}</span>}{isArchived && client.archived_at && <span>Archived {new Date(client.archived_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}</span>}</div>
          <section className="detail-section"><h3>Contact information</h3><div className="detail-grid"><div className="detail-item"><Mail size={15} /><span><small>Email address</small><b>{client.email || 'Not provided'}</b></span></div><div className="detail-item"><Phone size={15} /><span><small>Contact number</small><b>{displayContactNumber(client.contact_number)}</b></span></div><div className="detail-item detail-wide"><MapPin size={15} /><span><small>Home address</small><b>{client.address}</b></span></div></div></section>
          <section className="detail-section">
            <h3>Notes</h3>
            <form className="client-note-form" onSubmit={submitNote}>
              <label className="field">Add a dated note<textarea rows={3} maxLength={2000} value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="For example: Paid in full" /></label>
              <button className="button-primary button-compact" type="submit" disabled={addingNote || noteDraft.trim().length === 0}>{addingNote ? 'Saving…' : 'Add note'}</button>
            </form>
            <p className="calculation-note">Timestamps are recorded automatically. Notes are retained as part of the applicant history.</p>
            {noteError && <p className="form-error" role="alert">{noteError}</p>}
            {notesLoading ? <p className="documents-loading">Loading notes…</p> : notes.length > 0 ? (
              <ol className="client-note-list">
                {notes.map((note) => <li key={note.id}><time dateTime={note.created_at}>{new Date(note.created_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}</time><p>{note.note}</p></li>)}
              </ol>
            ) : <p className="documents-loading">No notes yet.</p>}
          </section>
          <section className="detail-section"><h3>Loan request</h3><div className="loan-summary"><div><small>Loan / payment reference</small><strong className="loan-reference-value">{application.id}</strong></div><div><small>Principal</small><strong>{pesos(application.principal_amount)}</strong></div><div><small>Term</small><strong>{termLabel(application.term_code, application.term_months)}</strong></div><div><small>Preferred schedule</small><strong>{paymentFrequencyLabel(application.payment_frequency, application.payment_day, application.schedule_version)}</strong></div><div className="loan-purpose"><small>Purpose</small><p>{application.purpose || 'Not provided'}</p></div></div><p className="calculation-note">Give the payment reference above when making a payment so it can be matched to this loan.</p></section>
          <section className="detail-section">
            <h3>Loan payout details</h3>
            <div className="loan-summary projection-summary">
              <div><small>Payout method</small><strong>{client.payout_provider || 'Not provided'}</strong></div>
              <div><small>QR image</small><strong>{hasPayoutQr ? 'Provided' : 'Not provided'}</strong></div>
            </div>
            {!currentDocuments && !documentError && <p className="documents-loading">Loading private payout details…</p>}
            {client.payout_qr_path && !hasPayoutQr && <p className="document-error" role="alert">The saved payout QR does not belong to this applicant and was not opened.</p>}
          </section>
          <section className="detail-section">
            <h3>Signed loan contract</h3>
            {application.contract_signed_at ? (
              <>
                <div className="loan-summary projection-summary"><div><small>Signature</small><strong>Drawn signature included in contract PDF</strong></div><div><small>Signed</small><strong>{new Date(application.contract_signed_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}</strong></div></div>
                {currentDocuments?.contract && <ContractPdfPreview url={currentDocuments.contract} />}
              </>
            ) : <p className="calculation-note">{client.terms_accepted_at ? 'This is an older application; ask the applicant to submit a new application with a signed contract before approval.' : 'No signed contract was recorded.'}</p>}
          </section>
          <section className="detail-section">
            <h3>{isPending ? 'Signed projected loan terms' : awaitingDisbursement ? 'Approved — awaiting disbursement' : hasDisbursementDate ? 'Loan projection' : 'Loan status'}</h3>
            {hasDisbursementDate ? (
              <div className="loan-summary projection-summary">
                <div><small>Total loan interest</small><strong>{rateLabel(projectedRate)}</strong></div>
                <div><small>Disbursed on</small><strong>{application.disbursed_at ? formatDateOnly(application.disbursed_at) : 'Not recorded'}</strong></div>
              </div>
            ) : isArchived || client.status === 'rejected' ? <p className="calculation-note">{isArchived
              ? 'This applicant is archived. The application and its notes are retained in History.'
              : 'This application was not approved; no repayment schedule was created.'}</p> : null}
            {awaitingDisbursement && (
              <div className="approval-terms">
                <label className="field">Actual disbursement date<input required type="date" value={disbursedAtInput} onChange={(event) => { setDisbursedAtInput(event.target.value); setDisbursementError('') }} /></label>
                <label className="field approval-proof-field">Proof of disbursement (JPG, PNG, WEBP, PDF)<input ref={disbursementProofInput} required type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => chooseDisbursementProof(event.target.files?.[0])} />{disbursementProof && <small className="payment-proof-name">{disbursementProof.name}</small>}<small>Upload this after funds have actually been sent.</small></label>
                {disbursementError && <p className="form-error" role="alert">{disbursementError}</p>}
                <button className="button-primary" type="button" disabled={updating || !disbursementProof} onClick={() => { void submitDisbursement() }}>{updating ? 'Saving…' : 'Record disbursement'}<Check size={15} /></button>
              </div>
            )}
            {isPending && (
              <div className="approval-rate-customization">
                {customizeInterestRate ? (
                  <>
                    <label className="field">Custom total interest rate for this loan (%)<input type="number" min="0" max="999.99" step="0.01" value={customInterestRate} onWheel={(event) => { event.preventDefault(); event.currentTarget.blur() }} onChange={(event) => setCustomInterestRate(event.target.value)} /></label>
                    <p className="calculation-note">This override will be used for approval and repayment calculations. The applicant’s signed PDF will retain the rate they signed.</p>
                    <button className="text-button" type="button" onClick={() => { setCustomInterestRate(effectiveRate); setCustomizeInterestRate(false) }}>Use applicant’s signed rate</button>
                  </>
                ) : <button className="text-button" type="button" onClick={() => { setCustomInterestRate(effectiveRate); setCustomizeInterestRate(true) }}>Customize interest rate</button>}
              </div>
            )}
            <section className="loan-projection-card">
              <div className="loan-projection-heading"><div><h4>Loan totals &amp; your commission</h4><p>A clear view of the borrower’s repayment and your share.</p></div></div>
              {interestCents !== null && totalReturnCents !== null && staffCommissionCents !== null && ownerInterestCents !== null ? (
                <>
                  <div className="loan-projection-metrics">
                    <div><small>Principal</small><strong>{formatCents(decimalToCents(application.principal_amount))}</strong></div>
                    <div><small>Interest rate</small><strong>{rateLabel(projectedRate)}</strong></div>
                    <div><small>Total loan interest</small><strong>{formatCents(interestCents)}</strong></div>
                    <div><small>Total borrower repayment</small><strong>{formatCents(totalReturnCents)}</strong></div>
                  </div>
                  <div className="commission-explainer">
                    <p className="commission-explainer-title">Your total commission</p>
                    <div className="commission-equation">
                      <span><b>{formatCents(interestCents)}</b><small>loan interest</small></span>
                      <i aria-hidden="true">×</i>
                      <span><b>{rateLabel(paymentCommissionRate)}</b><small>your rate</small></span>
                      <i aria-hidden="true">=</i>
                      <strong><b>{formatCents(staffCommissionCents)}</b><small>your total commission</small></strong>
                    </div>
                    <div className="commission-owner-share">
                      <b>Owner’s remaining interest: {formatCents(ownerInterestCents)}</b>
                      <span>Your rate applies to interest only; principal is not part of the commission calculation.</span>
                    </div>
                    <p className="calculation-note">Your total commission is shared across the scheduled payments below. Each payment shows the remaining amount to collect, your share, and what to send to the owner.</p>
                  </div>
                </>
              ) : <p className="calculation-note">Enter valid loan terms to see the repayment and commission breakdown.</p>}
            </section>
            {actionError && <p className="form-error" role="alert">{actionError}</p>}
            {schedule.length > 0 ? (
              <>
                {paymentError && <p className="form-error" role="alert">{paymentError}</p>}
                {paymentsLoading ? <p className="documents-loading">Loading payment records…</p> : null}
                <details className="schedule-details" open={hasDisbursementDate}>
                <summary>Payment-by-payment breakdown · {schedule.length} installment{schedule.length === 1 ? '' : 's'} · {paymentFrequencyLabel(application.payment_frequency, application.payment_day, application.schedule_version)}</summary>
                  <p className="payment-split-note">The three amounts below show the full installment split and stay visible after payment. Paid to date, remaining balance, and proof show collection progress.</p>
                  <ol>{schedule.map((payment) => <ScheduledPaymentItem
                    key={payment.dueDate}
                    scheduledPayment={payment}
                    scheduledPayments={schedule}
                    commissionRate={paymentCommissionRate}
                    commissionCents={commissionByDueDate.get(payment.dueDate) ?? 0n}
                    paymentRecords={payments}
                    proofLinks={paymentProofLinks}
                    disabled={paymentsLoading || Boolean(paymentLoadError)}
                    receiptSendingId={receiptSendingId}
                    receiptFeedback={receiptFeedback}
                    onRecordPayment={onRecordPayment}
                    onSendPaymentReceipt={onSendPaymentReceipt}
                  />)}</ol>
                </details>
              </>
            ) : (isPending || awaitingDisbursement) && <p className="calculation-note">{!rateIsValid
              ? customizeInterestRate ? 'Enter a valid custom total interest rate between 0 and 999.99%.' : 'The signed application does not contain a valid interest rate.'
              : 'The schedule dates shown are projections until the funds are disbursed.'}</p>}
          </section>
          <section className="detail-section"><h3>Identity documents</h3><div className="document-list">
            {currentDocuments && <>
              {currentDocuments.validId ? <a href={currentDocuments.validId} target="_blank" rel="noreferrer"><FileCheck2 size={17} /><span><b>Government ID</b><small>Private, time-limited access</small></span><ArrowDownToLine size={16} /></a> : <p className="documents-loading">No ID document saved for this application.</p>}
              {currentDocuments.selfie ? <a href={currentDocuments.selfie} target="_blank" rel="noreferrer"><FileImage size={17} /><span><b>Selfie with ID</b><small>Private, time-limited access</small></span><ArrowDownToLine size={16} /></a> : <p className="documents-loading">No selfie saved for this application.</p>}
            </>}
            {!currentDocuments && (documentError ? <p className="document-error" role="alert">{documentError}</p> : <p className="documents-loading">Loading private documents…</p>)}
            {currentDocuments?.disbursementProof && <a href={currentDocuments.disbursementProof} target="_blank" rel="noreferrer"><FileImage size={17} /><span><b>Proof of loan disbursement</b><small>Private, time-limited access</small></span><ArrowDownToLine size={16} /></a>}
            {currentDocuments?.contract && <a href={currentDocuments.contract} target="_blank" rel="noreferrer"><FileCheck2 size={17} /><span><b>Download signed loan contract</b><small>Private, time-limited access</small></span><ArrowDownToLine size={16} /></a>}
            {hasDisbursementDate && !application.disbursement_proof_path && <p className="documents-loading">No disbursement proof was saved for this loan.</p>}
          </div></section>
        </div>
        <footer className="dialog-footer">
          <div className="dialog-footer-actions-row">
            <button className="button-secondary" onClick={onClose}>Close</button>
            <div className="dialog-footer-record-actions">
              {isArchived
                ? <button className="restore-button" disabled={updating} onClick={onRestore}><RotateCcw size={15} />Restore applicant</button>
                : <button className="archive-button" disabled={updating} onClick={onArchive}><Archive size={15} />Archive applicant</button>}
              {hasPayoutQr && currentDocuments?.payoutQr && <a className="document-proof-link payout-qr-footer-link" href={currentDocuments.payoutQr} target="_blank" rel="noreferrer"><FileImage size={15} />View QR</a>}
            </div>
            {isPending && (
              <div className="dialog-footer-approval-actions">
                <button className="decline-button" disabled={updating} onClick={() => { void onStatusChange('rejected') }}>Decline</button>
                <button className="button-primary" disabled={updating || !application.contract_path || !rateIsValid} onClick={() => { void onStatusChange('approved', customizeInterestRate ? projectedRate : null) }}>{updating ? 'Saving…' : 'Approve application'}<Check size={15} /></button>
              </div>
            )}
            {hasDisbursementDate && schedule.length > 0 && (
              <div className={`payment-footer-buttons${isArchived ? ' single-action' : ''}`}>
                {!isArchived && (
                  <button
                    className="invoice-download-button reminder-email-button"
                    type="button"
                    onClick={() => { void onSendPaymentReminder(application.id) }}
                    disabled={
                      reminderSending
                      || paymentsLoading
                      || Boolean(paymentLoadError)
                      || !client.email
                      || !application.contract_path
                      || !hasOutstandingBalance
                    }
                  >
                    <Mail size={14} />{reminderSending ? 'Sending reminder…' : 'Email payment reminder'}
                  </button>
                )}
                <button className="invoice-download-button" type="button" onClick={() => { void downloadInvoice() }} disabled={generatingInvoice || paymentsLoading || Boolean(paymentLoadError)}>
                  <ArrowDownToLine size={14} />{generatingInvoice ? 'Preparing PDF…' : paymentsLoading ? 'Loading payments…' : 'Download loan invoice (PDF)'}
                </button>
              </div>
            )}
          </div>
          <div className="dialog-footer-helper-row">
            {invoiceError && <p className="form-error payment-footer-error" role="alert">{invoiceError}</p>}
            {!isArchived && hasDisbursementDate && schedule.length > 0 && (
              <div className="payment-footer-helper">
                <p className="documents-loading">Automatic email reminders are sent two days before unpaid installments.</p>
                {!client.email && <p className="documents-loading">Add an email address before sending a reminder.</p>}
                {!application.contract_path && <p className="documents-loading">No signed contract is available to attach.</p>}
                {!paymentsLoading && !paymentLoadError && !hasOutstandingBalance && <p className="documents-loading">All installments are paid.</p>}
                {reminderFeedback && (
                  <p className={reminderFeedback.status === 'error' ? 'form-error payment-footer-error' : 'documents-loading'} role={reminderFeedback.status === 'error' ? 'alert' : 'status'}>
                    {reminderFeedback.message}
                  </p>
                )}
              </div>
            )}
          </div>
        </footer>
      </section>
    </div>
  )
}

function AdminPage() {
  const [session, setSession] = useState<Session | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [sessionError, setSessionError] = useState('')

  useEffect(() => {
    if (!supabase) {
      setCheckingSession(false)
      return
    }
    let active = true
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) setSessionError(error.message)
      setSession(data.session)
      setCheckingSession(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setCheckingSession(false)
    })
    return () => {
      active = false
      listener.subscription.unsubscribe()
    }
  }, [])

  if (!supabase) {
    return <main className="admin-auth-shell"><section className="auth-card"><span className="auth-icon"><LockKeyhole size={20} /></span><p className="eyebrow">Setup required</p><h1>Connect your workspace.</h1><p className="auth-description">Add your Supabase project URL and public anon key to the deployment environment, then run the database setup script.</p><Link className="button-primary auth-submit" to="/">Return to application <ArrowRight size={16} /></Link></section></main>
  }
  if (checkingSession) return <main className="admin-loading"><span className="loading-mark"><CircleDollarSign size={21} /></span><p>Opening secure workspace…</p></main>
  if (!session) return <AdminSignIn onSignedIn={setSession} initialError={sessionError ? `Unable to restore your previous session: ${sessionError}` : ''} />
  return <AdminDashboard session={session} onSignOut={() => setSession(null)} />
}

export default function LendingApp() {
  return <Routes><Route path="/" element={<ClientGateway />} /><Route path="/client" element={<ClientStatusPortal />} /><Route path="/pay" element={<PaymentPortal />} /><Route path="/admin" element={<AdminPage />} /><Route path="*" element={<Navigate to="/" replace />} /></Routes>
}
