import { describe, expect, it } from 'vitest'
import { costFor, type PayRates } from './cost'
import { formatCents, insightsBounds, insightsDates, insightsHref, payFor } from './insights'

const RATES: PayRates = {
  saturday: 125,
  sunday: 150,
  holiday: 200,
  holidays: [{ date: '2026-10-05', name: 'Labour Day' }],
}

// Mon 5 Oct 2026 is the holiday above
const shift = (date: string, start: number, end: number) => ({ date, start: start * 60, end: end * 60 })
const WEEK = [
  shift('2026-10-05', 10, 16),
  shift('2026-10-08', 10, 21),
  shift('2026-10-09', 10, 14),
  shift('2026-10-10', 10, 18),
  shift('2026-10-11', 10, 18),
]

describe('payFor', () => {
  it('has a line for each kind of day, each its hours at its rate', () => {
    expect(payFor(WEEK, 3100, RATES)).toEqual({
      lines: [
        { label: 'Weekdays', minutes: 900, rate: 3100, amount: 46500 },
        { label: 'Saturdays', minutes: 480, rate: 3875, amount: 31000 },
        { label: 'Sundays', minutes: 480, rate: 4650, amount: 37200 },
        { label: 'Public holidays', minutes: 360, rate: 6200, amount: 37200 },
      ],
      minutes: 2220,
      total: 151900,
    })
  })

  it('keeps the lines with no hours, so the payslip always has the same four', () => {
    const pay = payFor([], 3100, RATES)
    expect(pay.lines.map((l) => [l.label, l.minutes, l.amount])).toEqual([
      ['Weekdays', 0, 0],
      ['Saturdays', 0, 0],
      ['Sundays', 0, 0],
      ['Public holidays', 0, 0],
    ])
    expect(pay.total).toBe(0)
  })

  it('pays a holiday at the weekend as whichever is more', () => {
    const sunday = [shift('2026-10-11', 10, 18)]
    const holidays = [{ date: '2026-10-11', name: null }]
    const paidAs = (holiday: number) =>
      payFor(sunday, 3100, { ...RATES, holiday, holidays }).lines.find((l) => l.minutes)!.label
    expect(paidAs(200)).toBe('Public holidays')
    expect(paidAs(150)).toBe('Public holidays')
    expect(paidAs(110)).toBe('Sundays')
  })

  it("adds up, and to within a cent a line of the roster's estimate, at any rate and any quarter hour", () => {
    for (let hourlyRate = 2000; hourlyRate <= 4000; hourlyRate += 5) {
      for (const minutes of [0, 15, 30, 45]) {
        const shifts = WEEK.map((s) => ({ staffId: 1, ...s, end: s.end + minutes }))
        const { lines, total } = payFor(shifts, hourlyRate, RATES)
        // The roster's is whole dollars, so half a dollar out at most, and half a cent for each line
        expect(Math.abs(total! / 100 - costFor(1, shifts, hourlyRate, RATES)!)).toBeLessThanOrEqual(0.52)
        expect(lines.reduce((sum, l) => sum + l.amount!, 0)).toBe(total)
      }
    }
  })

  it('still counts the hours of someone with no rate', () => {
    const pay = payFor(WEEK, null, RATES)
    expect(pay.minutes).toBe(2220)
    expect(pay.total).toBeNull()
    expect(pay.lines.every((l) => l.rate === null && l.amount === null)).toBe(true)
  })
})

describe('formatCents', () => {
  it('has cents and commas', () => {
    expect([0, 5, 3100, 102300, 1670900, 123456789].map(formatCents)).toEqual([
      '$0.00',
      '$0.05',
      '$31.00',
      '$1,023.00',
      '$16,709.00',
      '$1,234,567.89',
    ])
  })

  it("keeps the part of a cent a percentage leaves, so hours × rate is the amount", () => {
    expect(formatCents(3562.5)).toBe('$35.625')
    expect(formatCents((2855 * 133) / 100)).toBe('$37.9715')
  })
})

describe('insightsBounds', () => {
  it('is whole months, a year either side of today', () => {
    expect(insightsBounds('2026-12-28', { first: null, last: null })).toEqual({ from: '2025-12-01', to: '2027-12-31' })
    expect(insightsBounds('2026-02-10', { first: '2026-01-05', last: '2026-02-15' })).toEqual({
      from: '2025-02-01',
      to: '2027-02-28',
    })
  })

  it('goes on to the first and last shifts', () => {
    expect(insightsBounds('2026-12-28', { first: '2024-03-14', last: '2028-02-02' })).toEqual({
      from: '2024-03-01',
      to: '2028-02-29',
    })
  })
})

describe('insightsDates', () => {
  const bounds = { from: '2025-12-01', to: '2027-12-31' }
  const dates = (from: unknown, to: unknown) => insightsDates(from, to, '2026-10-14', bounds)
  const thisWeek = { from: '2026-10-12', to: '2026-10-18' }

  it("opens on this week, from a Monday or a Sunday", () => {
    expect(dates(undefined, undefined)).toEqual(thisWeek)
    expect(insightsDates(undefined, undefined, '2026-10-12', bounds)).toEqual(thisWeek)
    expect(insightsDates(undefined, undefined, '2026-10-18', bounds)).toEqual(thisWeek)
  })

  it('takes any dates in the calendar, one day or many', () => {
    expect(dates('2026-10-05', '2026-10-05')).toEqual({ from: '2026-10-05', to: '2026-10-05' })
    expect(dates('2025-12-01', '2027-12-31')).toEqual(bounds)
  })

  it('goes back to this week for dates that make no sense', () => {
    expect(dates('2026-10-18', '2026-10-12')).toEqual(thisWeek) // backwards
    expect(dates('2026-02-30', '2026-03-05')).toEqual(thisWeek) // no such day
    expect(dates('2026-10-05', undefined)).toEqual(thisWeek)
    expect(dates(['2026-10-05'], '2026-10-06')).toEqual(thisWeek)
    expect(dates('0001-01-01', '2026-10-06')).toEqual(thisWeek) // off the calendar
  })
})

describe('insightsHref', () => {
  it('names the person and the dates', () => {
    expect(insightsHref(3, { from: '2026-10-12', to: '2026-10-18' })).toBe(
      '/insights?person=3&from=2026-10-12&to=2026-10-18',
    )
  })
})
