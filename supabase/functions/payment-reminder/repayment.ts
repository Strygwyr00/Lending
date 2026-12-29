export type RepaymentTerm = `${number}_week` | `${number}_weeks` | `${number}_month` | `${number}_months`
export type InterestBasis = 'monthly' | 'total'
export type PaymentFrequency = 'weekly' | 'every_15_days' | 'fifteenth' | 'monthly' | 'monthly_day' | 'twice_monthly'
export type ScheduleVersion = 'legacy' | 'fixed-interval-v1' | 'fixed-interval-v2'

export type ScheduledPayment = {
  dueDate: string
  amountCents: bigint
}

export function decimalToCents(value: number | string) {
  const normalized = String(value).trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error('A monetary value must have no more than two decimal places.')
  }
  const [whole, fraction = ''] = normalized.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

export function formatCents(cents: bigint) {
  const absolute = cents < 0n ? -cents : cents
  const whole = (absolute / 100n).toLocaleString('en-PH')
  const fraction = String(absolute % 100n).padStart(2, '0')
  return `${cents < 0n ? '-' : ''}₱${whole}.${fraction}`
}

export function calculateInterestCents(
  principal: number | string,
  interestRate: number | string,
  termMonths: number,
  termCode?: RepaymentTerm | null,
  interestBasis: InterestBasis = 'monthly',
) {
  const termDays = interestBasis === 'monthly'
    ? isWeeklyTerm(termCode ?? null) ? termCountValue(termCode as RepaymentTerm) * 7 : null
    : null
  const numerator = decimalToCents(principal) * decimalToCents(interestRate) * BigInt(
    interestBasis === 'total' ? 1 : termDays ?? termMonths,
  )
  const denominator = interestBasis === 'total' || termDays === null ? 10000n : 300000n
  return (numerator + denominator / 2n) / denominator
}

export function parseDateOnly(value: string) {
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

export function dateOnlyValue(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

export function addMonthsClamped(date: Date, months: number) {
  const monthIndex = date.getUTCFullYear() * 12 + date.getUTCMonth() + months
  const year = Math.floor(monthIndex / 12)
  const month = monthIndex % 12
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)))
}

export function termCountValue(termCode: RepaymentTerm) {
  const match = /^(\d+)_(weeks?|months?)$/.exec(termCode)
  return match ? Number(match[1]) : 1
}

export function isWeeklyTerm(termCode: RepaymentTerm | null) {
  return Boolean(termCode && /_weeks?$/.test(termCode))
}

export function createPaymentSchedule(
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
