// Week maths and labels. Dates are 'YYYY-MM-DD' strings throughout, and a week
// is named by its Monday. Nothing here reads the clock: today comes in as an
// argument.
//
// Arithmetic goes through Date.UTC purely as a calendar: UTC has no daylight
// saving, so adding a day always lands on the next date.

export type IsoDate = string

/** Monday first, like every weekday array in the app. */
export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_FULL = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

const pad = (n: number) => String(n).padStart(2, '0')

function toUtc(date: IsoDate): Date {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function fromUtc(t: Date): IsoDate {
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

/** The date itself if it's a real calendar date, otherwise null. */
export function parseIsoDate(s: string): IsoDate | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  return fromUtc(toUtc(s)) === s ? s : null
}

/** The local calendar date of a moment, e.g. the server's `new Date()`. */
export function isoDateOf(moment: Date): IsoDate {
  return `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}`
}

export function addDays(date: IsoDate, n: number): IsoDate {
  const t = toUtc(date)
  t.setUTCDate(t.getUTCDate() + n)
  return fromUtc(t)
}

/** How many days on from `from` `to` is: 1 for the next day, negative for an earlier one. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000)
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(date: IsoDate): number {
  return (toUtc(date).getUTCDay() + 6) % 7
}

export function mondayOf(date: IsoDate): IsoDate {
  return addDays(date, -weekdayIndex(date))
}

/**
 * The ISO week of the year a date falls in: week 1 is the one with the
 * year's first Thursday, so a week always belongs to the year most of it is in.
 */
export function weekNumber(date: IsoDate): number {
  const thursday = addDays(mondayOf(date), 3)
  return Math.floor(daysBetween(`${thursday.slice(0, 4)}-01-01`, thursday) / 7) + 1
}

/** A real date that falls on a Monday, so it can name a week. */
export function isMonday(s: string): boolean {
  return parseIsoDate(s) !== null && weekdayIndex(s) === 0
}

export function weekDates(monday: IsoDate): IsoDate[] {
  return DAY_NAMES.map((_, i) => addDays(monday, i))
}

export function isInWeek(monday: IsoDate, date: string): boolean {
  return weekDates(monday).includes(date)
}

/**
 * The Monday a URL naming a week should show: that date's week, or the
 * fallback's if it isn't a date. The fallback is only worked out then.
 */
export function canonicalWeek(param: string, fallback: () => IsoDate): IsoDate {
  return mondayOf(parseIsoDate(param) ?? fallback())
}

/** 'Mon' */
export function dayName(date: IsoDate): string {
  return DAY_NAMES[weekdayIndex(date)]
}

/** '5 Oct' */
export function shortDate(date: IsoDate): string {
  const t = toUtc(date)
  return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`
}

/** '27 Sep 2026' */
export function fullDate(date: IsoDate): string {
  return `${shortDate(date)} ${date.slice(0, 4)}`
}

/** 'Mon 5 Oct' */
export function dayLabel(date: IsoDate): string {
  return `${dayName(date)} ${shortDate(date)}`
}

/** '5 Oct – 11 Oct' */
export function weekRange(monday: IsoDate): string {
  return `${shortDate(monday)} – ${shortDate(addDays(monday, 6))}`
}

/** 'October 2026' */
export function monthTitle(date: IsoDate): string {
  return `${MONTHS_FULL[toUtc(date).getUTCMonth()]} ${date.slice(0, 4)}`
}

/** The 1st of the month `n` on from a date's: 0 for its own, negative for an earlier one. */
export function monthStart(date: IsoDate, n = 0): IsoDate {
  const t = toUtc(date)
  return fromUtc(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + n, 1)))
}

/**
 * '5 – 11 October 2026', '28 Sep – 4 Oct 2026' when it crosses a month, or
 * 'Mon 5 October 2026' for a single day.
 */
export function rangeTitle(from: IsoDate, to: IsoDate): string {
  const day = toUtc(from).getUTCDate()
  if (from === to) return `${dayName(from)} ${day} ${monthTitle(from)}`
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${fullDate(from)} – ${fullDate(to)}`
  if (from.slice(0, 7) !== to.slice(0, 7)) return `${shortDate(from)} – ${fullDate(to)}`
  return `${day} – ${toUtc(to).getUTCDate()} ${monthTitle(to)}`
}

/** '5 – 11 October 2026', or '28 Sep – 4 Oct 2026' when the week crosses a month. */
export function weekTitle(monday: IsoDate): string {
  return rangeTitle(monday, addDays(monday, 6))
}
