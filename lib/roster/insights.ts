// The Insights page: which dates it can show, and what someone is paid over
// them, laid out like a payslip. The same estimate as the roster's (cost.ts),
// kept to the cent so each line reads as hours × rate = amount. The page's big
// total is costFor's own, so for a week it's always the figure on the roster.

import { formatRate, rateDayOn, type Cents, type PayRates, type RateDay } from './cost'
import { addDays, monthStart, mondayOf, parseIsoDate, type IsoDate } from './dates'
import type { Shift } from './shifts'
import type { Minutes } from './time'

export type DateRange = { from: IsoDate; to: IsoDate }

/**
 * As far as the calendar scrolls, in whole months: a year either side of
 * today, and on to the first and last shifts if they're further.
 */
export function insightsBounds(today: IsoDate, shifts: { first: IsoDate | null; last: IsoDate | null }): DateRange {
  const from = monthStart(today, -12)
  const to = addDays(monthStart(today, 13), -1)
  return {
    from: shifts.first && shifts.first < from ? monthStart(shifts.first) : from,
    to: shifts.last && shifts.last > to ? addDays(monthStart(shifts.last, 1), -1) : to,
  }
}

/** The dates a URL names, or this week's when it doesn't name any the calendar could. */
export function insightsDates(from: unknown, to: unknown, today: IsoDate, bounds: DateRange): DateRange {
  const [a, b] = [from, to].map((d) => (typeof d === 'string' ? parseIsoDate(d) : null))
  if (a && b && bounds.from <= a && a <= b && b <= bounds.to) return { from: a, to: b }
  const monday = mondayOf(today)
  return { from: monday, to: addDays(monday, 6) }
}

export function insightsHref(person: number, { from, to }: DateRange): string {
  return `/insights?person=${person}&from=${from}&to=${to}`
}

const LINES: { day: RateDay | null; label: string }[] = [
  { day: null, label: 'Weekdays' },
  { day: 'saturday', label: 'Saturdays' },
  { day: 'sunday', label: 'Sundays' },
  { day: 'holiday', label: 'Public holidays' },
]

/** One kind of day on the payslip. No rate or amount for someone with no hourly rate. */
export type PayLine = { label: string; minutes: Minutes; rate: Cents | null; amount: Cents | null }

/**
 * Someone's pay for these shifts of theirs: a line for each kind of day, even
 * with no hours on it, each to the nearest cent, and the total, which is
 * always the sum of the lines.
 */
export function payFor(shifts: Pick<Shift, 'date' | 'start' | 'end'>[], hourlyRate: Cents | null, rates: PayRates) {
  const lines: PayLine[] = LINES.map(({ day, label }) => {
    const minutes = shifts
      .filter((s) => rateDayOn(s.date, rates) === day)
      .reduce((total, s) => total + s.end - s.start, 0)
    // Not rounded: 125% of $28.50 is $35.625, and hours × rate has to come to the amount
    const rate = hourlyRate === null ? null : (hourlyRate * (day ? rates[day] : 100)) / 100
    return { label, minutes, rate, amount: rate === null ? null : Math.round((minutes * rate) / 60) }
  })
  return {
    lines,
    minutes: lines.reduce((total, l) => total + l.minutes, 0),
    total: hourlyRate === null ? null : lines.reduce((total, l) => total + l.amount!, 0),
  }
}

/** '$1,023.00', or '$35.625' for a rate that isn't a whole number of cents. */
export function formatCents(cents: Cents): string {
  if (!Number.isInteger(cents)) return `$${Number((cents / 100).toFixed(4))}`
  return formatRate(cents).replace(/\B(?=(\d{3})+\.)/g, ',')
}
