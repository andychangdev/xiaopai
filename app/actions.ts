'use server'

// Every mutation. These are POST endpoints that anything reaching the app can
// call, so each one checks its input with the same rules the UI uses.

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { and, asc, count, eq, gt, gte, inArray, lt, lte, max, ne, or } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { today } from '@/lib/clock'
import { getDb } from '@/lib/db/client'
import {
  closedDaysOf,
  leaveDuring,
  rosterWeek,
  shiftById,
  shiftCount,
  staffHistory,
  tradingHoursWeek,
} from '@/lib/db/queries'
import {
  holidays,
  leave,
  naNotes,
  rosters,
  settings,
  shiftTemplates,
  shifts,
  staff,
  tradingHours,
} from '@/lib/db/schema'
import { undoLast, undoable } from '@/lib/db/undo'
import { withDayAvailable } from '@/lib/roster/availability'
import { dayClosedError, isClosed, withDayClosed } from '@/lib/roster/closed'
import { copyReport, nothingToCopy, planCopy } from '@/lib/roster/copy'
import {
  PAY_RATE_INVALID,
  RATE_INVALID,
  holidayTakenError,
  parseHoliday,
  parseHourlyRate,
  parsePayRate,
  type RateDay,
} from '@/lib/roster/cost'
import { isInWeek, isMonday, type IsoDate } from '@/lib/roster/dates'
import { leaveOn, onLeaveError, overlapError, parseLeave } from '@/lib/roster/leave'
import { markNaError } from '@/lib/roster/notAvailable'
import { NOTHING_TO_PUBLISH, nothingToPublish, snapshotOf } from '@/lib/roster/publish'
import { nothingToRevert, planRevert, revertReport } from '@/lib/roster/revert'
import { DEFAULT_BUSINESS_NAME, NEW_TEMPLATE, parseThemeColour, tradingHoursError } from '@/lib/roster/settings'
import {
  EVERY_DAY,
  HOURS_INVALID,
  NAME_REQUIRED,
  moveInOrder,
  parseExpectedHours,
  parseName,
  parseNotes,
  whyNotRemovable,
} from '@/lib/roster/staff'
import { timesError } from '@/lib/roster/time'
import { describeAction } from '@/lib/roster/undo'

export type ActionResult = { error?: string }

// Staff show on every page, so a change to them refreshes everything
const staffChanged = () => revalidatePath('/', 'layout')

// Any week's grid and its roster text, rather than working out which, and
// History's counts: the pages aren't cached, so it costs nothing
const gridChanged = () => {
  revalidatePath('/roster/[week]', 'page')
  revalidatePath('/share/[week]', 'page')
  revalidatePath('/history')
}

// Settings reach every page (the sidebar's name, the colours, the grid's footer, the
// popover's templates) as well as the Settings page itself
const settingsChanged = () => revalidatePath('/', 'layout')

function checkId(id: unknown): asserts id is number {
  if (!Number.isInteger(id)) throw new Error('Expected a numeric id')
}

function checkWeek(week: unknown): asserts week is IsoDate {
  if (typeof week !== 'string' || !isMonday(week)) throw new Error('Expected a week, named by its Monday')
}

function checkDate(week: IsoDate, date: unknown): asserts date is IsoDate {
  if (typeof date !== 'string' || !isInWeek(week, date)) throw new Error('Expected a date in that week')
}

function checkWeekday(weekday: unknown): asserts weekday is number {
  if (typeof weekday !== 'number' || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    throw new Error('Expected a weekday, 0 for Monday')
  }
}

// Text from the client, which a direct POST can leave out or fake
const text = (v: unknown) => (typeof v === 'string' ? v : '')

/**
 * Someone with a row on the week's grid, or why they have none. Inactive
 * staff keep one only on weeks where they already have shifts.
 */
function gridRow(week: IsoDate, staffId: number): { error: string } | { name: string; available: boolean[] } {
  const db = getDb()
  const person = db
    .select({ name: staff.name, active: staff.active, available: staff.available })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get()
  if (!person) return { error: 'That person is no longer on the staff list.' }
  if (
    !person.active &&
    !db.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.weekStart, week), eq(shifts.staffId, staffId))).get()
  ) {
    return { error: `${person.name} is inactive. Switch Active on for them on the Staff page to put them back on the roster.` }
  }
  return person
}

/** Someone new, active, at the end of the order. Their id comes back, so their panel can open. */
export async function addStaff(input: {
  name: string
  expectedHours: string
  hourlyRate: string
  notes: string
}): Promise<ActionResult & { id?: number }> {
  const name = parseName(text(input?.name))
  if (!name) return { error: NAME_REQUIRED }
  const hours = parseExpectedHours(text(input?.expectedHours))
  if (!hours.ok) return { error: HOURS_INVALID }
  const rate = parseHourlyRate(text(input?.hourlyRate))
  if (!rate.ok) return { error: RATE_INVALID }

  const db = getDb()
  const last = db.select({ n: max(staff.sortOrder) }).from(staff).get()?.n ?? -1
  const { id } = db
    .insert(staff)
    .values({
      name,
      expectedHours: hours.value,
      hourlyRate: rate.value,
      notes: parseNotes(text(input?.notes)),
      available: EVERY_DAY,
      sortOrder: last + 1,
    })
    .returning({ id: staff.id })
    .get()
  staffChanged()
  return { id }
}

export async function updateStaff(
  id: number,
  patch: { name?: string; expectedHours?: string; hourlyRate?: string; notes?: string; active?: boolean },
): Promise<ActionResult> {
  checkId(id)
  const { name, expectedHours, hourlyRate, notes, active } = patch ?? {}
  const set: Partial<typeof staff.$inferInsert> = {}
  if (name !== undefined) {
    const parsed = parseName(text(name))
    if (!parsed) return { error: NAME_REQUIRED }
    set.name = parsed
  }
  if (expectedHours !== undefined) {
    const hours = parseExpectedHours(text(expectedHours))
    if (!hours.ok) return { error: HOURS_INVALID }
    set.expectedHours = hours.value
  }
  if (hourlyRate !== undefined) {
    const rate = parseHourlyRate(text(hourlyRate))
    if (!rate.ok) return { error: RATE_INVALID }
    set.hourlyRate = rate.value
  }
  if (notes !== undefined) set.notes = parseNotes(text(notes))
  if (active !== undefined) set.active = active === true

  if (Object.keys(set).length) {
    getDb().update(staff).set(set).where(eq(staff.id, id)).run()
    staffChanged()
  }
  return {}
}

/** One weekday in or out of someone's usual pattern. Shifts already on the grid stay as they are. */
export async function setAvailable(id: number, weekday: number, available: boolean): Promise<ActionResult> {
  checkId(id)
  checkWeekday(weekday)
  if (typeof available !== 'boolean') throw new Error('Expected available to be true or false')

  getDb().transaction((tx) => {
    const person = tx.select({ available: staff.available }).from(staff).where(eq(staff.id, id)).get()
    if (!person) return
    tx.update(staff)
      .set({ available: withDayAvailable(person.available, weekday, available) })
      .where(eq(staff.id, id))
      .run()
  })
  staffChanged()
  return {}
}

/** Puts someone at place `to` in the order, counting from 0. */
export async function moveStaff(id: number, to: number): Promise<ActionResult> {
  checkId(id)
  if (!Number.isInteger(to) || to < 0) throw new Error('Expected a place of 0 or more')

  const db = getDb()
  const before = db.select({ id: staff.id }).from(staff).orderBy(asc(staff.sortOrder), asc(staff.id)).all()
  const order = moveInOrder(before, id, to)
  if (order.every((p, i) => p === before[i])) return {}
  // Rewrite the whole order, which also evens out any gaps a removal left
  db.transaction((tx) => {
    order.forEach((p, i) => tx.update(staff).set({ sortOrder: i }).where(eq(staff.id, p.id)).run())
  })
  staffChanged()
  return {}
}

/** Only for a record with no history, like a typo. Anyone else is deactivated instead. */
export async function removeStaff(id: number): Promise<ActionResult> {
  checkId(id)
  const db = getDb()
  const person = db.select().from(staff).where(eq(staff.id, id)).get()
  if (!person) return {}
  const reason = whyNotRemovable(person, staffHistory()(id))
  if (reason) return { error: reason }

  db.transaction((tx) => {
    // N/A notes are jottings, not history, so they go with the record
    tx.delete(naNotes).where(eq(naNotes.staffId, id)).run()
    tx.delete(staff).where(eq(staff.id, id)).run()
  })
  staffChanged()
  return {}
}

/**
 * Books leave, which is only ever done from the Staff page. Shifts already
 * inside it are the manager's call: a booking over any comes back with how
 * many, and only goes in once told to remove them or keep them. Kept shifts
 * stay on the roster, and warn.
 */
export async function bookLeave(input: {
  staffId: number
  from: string
  to: string
  note: string
  shifts?: 'remove' | 'keep'
}): Promise<ActionResult & { clashes?: number }> {
  const { staffId, shifts: inside } = input ?? {}
  checkId(staffId)
  if (inside !== undefined && inside !== 'remove' && inside !== 'keep') {
    throw new Error("Expected shifts to be 'remove' or 'keep'")
  }
  const booking = parseLeave({ from: text(input?.from), to: text(input?.to), note: text(input?.note) })
  if ('error' in booking) return booking

  const db = getDb()
  const person = db.select({ name: staff.name, active: staff.active }).from(staff).where(eq(staff.id, staffId)).get()
  if (!person) return { error: 'That person is no longer on the staff list.' }
  if (!person.active) return { error: `${person.name} is inactive. Switch Active on for them to book leave.` }
  const theirs = db
    .select({ fromDate: leave.fromDate, toDate: leave.toDate })
    .from(leave)
    .where(eq(leave.staffId, staffId))
    .all()
  const overlap = overlapError(person.name, booking, theirs)
  if (overlap) return { error: overlap }

  const during = and(eq(shifts.staffId, staffId), gte(shifts.date, booking.fromDate), lte(shifts.date, booking.toDate))
  const clashes = db.select({ n: count() }).from(shifts).where(during).get()!.n
  if (clashes && !inside) return { clashes }

  db.transaction((tx) => {
    if (inside === 'remove') tx.delete(shifts).where(during).run()
    tx.insert(leave).values({ staffId, ...booking }).run()
  })
  staffChanged()
  return {}
}

/**
 * Changes a booking's days or reason, from the Staff page's Upcoming leave.
 * Shifts on the days it adds are asked about as when it was booked. Ones on
 * days it already covered were kept then, so they stay without asking, and
 * days it lets go of can take shifts again.
 */
export async function updateLeave(
  id: number,
  input: { from: string; to: string; note: string; shifts?: 'remove' | 'keep' },
): Promise<ActionResult & { clashes?: number }> {
  checkId(id)
  const inside = input?.shifts
  if (inside !== undefined && inside !== 'remove' && inside !== 'keep') {
    throw new Error("Expected shifts to be 'remove' or 'keep'")
  }
  const booking = parseLeave({ from: text(input?.from), to: text(input?.to), note: text(input?.note) })
  if ('error' in booking) return booking

  const db = getDb()
  const was = db.select().from(leave).where(eq(leave.id, id)).get()
  if (!was) return { error: 'That leave has already been cancelled.' }
  const person = db.select({ name: staff.name }).from(staff).where(eq(staff.id, was.staffId)).get()!
  const theirs = db
    .select({ fromDate: leave.fromDate, toDate: leave.toDate })
    .from(leave)
    .where(and(eq(leave.staffId, was.staffId), ne(leave.id, id)))
    .all()
  const overlap = overlapError(person.name, booking, theirs)
  if (overlap) return { error: overlap }

  const added = and(
    eq(shifts.staffId, was.staffId),
    gte(shifts.date, booking.fromDate),
    lte(shifts.date, booking.toDate),
    or(lt(shifts.date, was.fromDate), gt(shifts.date, was.toDate)),
  )
  const clashes = db.select({ n: count() }).from(shifts).where(added).get()!.n
  if (clashes && !inside) return { clashes }

  db.transaction((tx) => {
    if (inside === 'remove') tx.delete(shifts).where(added).run()
    tx.update(leave).set(booking).where(eq(leave.id, id)).run()
  })
  staffChanged()
  return {}
}

/** Takes a booking off, so those days can take shifts again. Nothing else changes. */
export async function cancelLeave(id: number): Promise<ActionResult> {
  checkId(id)
  getDb().delete(leave).where(eq(leave.id, id)).run()
  staffChanged()
  return {}
}

/**
 * A shift in one cell, on a day that's open and that the person isn't on
 * leave. The first shift saved to a week creates the week's roster, as a
 * draft with every day open.
 */
export async function addShift(input: {
  week: string
  staffId: number
  date: string
  start: number
  end: number
}): Promise<ActionResult> {
  const { week, staffId, date, start, end } = input ?? {}
  checkWeek(week)
  checkId(staffId)
  checkDate(week, date)
  const error = timesError(start, end)
  if (error) return { error }
  // Typed, from a template or pasted, a single shift comes through here
  if (isClosed(closedDaysOf(week), date)) return { error: dayClosedError(date) }

  const row = gridRow(week, staffId)
  if ('error' in row) return row
  const away = leaveOn(leaveDuring(week), staffId, date)
  if (away) return { error: onLeaveError(row.name, away) }
  undoable(week, describeAction({ kind: 'add', name: row.name, shift: { date, start, end } }), (tx) => {
    tx.insert(rosters).values({ weekStart: week }).onConflictDoNothing().run()
    tx.insert(shifts).values({ weekStart: week, staffId, date, start, end }).run()
  })
  gridChanged()
  return {}
}

export async function updateShift(id: number, times: { start: number; end: number }): Promise<ActionResult> {
  checkId(id)
  const { start, end } = times ?? {}
  const error = timesError(start, end)
  if (error) return { error }

  const shift = shiftById(id)
  if (shift) {
    undoable(shift.week, describeAction({ kind: 'change', name: shift.name, shift, to: { start, end } }), (tx) =>
      tx.update(shifts).set({ start, end }).where(eq(shifts.id, id)).run(),
    )
  }
  gridChanged()
  return shift ? {} : { error: 'That shift has already been removed.' }
}

/**
 * Moves a shift to another cell of its week, times and all: another day,
 * another person, or both. It lands only where addShift would put a new one:
 * a day that's open, for someone with a row who isn't on leave then.
 */
export async function moveShift(id: number, to: { staffId: number; date: string }): Promise<ActionResult> {
  checkId(id)
  const { staffId, date } = to ?? {}
  checkId(staffId)
  const shift = shiftById(id)
  if (!shift) {
    gridChanged()
    return { error: 'That shift has already been removed.' }
  }
  const { week } = shift
  checkDate(week, date)
  if (shift.staffId === staffId && shift.date === date) return {}
  if (isClosed(closedDaysOf(week), date)) return { error: dayClosedError(date) }

  const row = gridRow(week, staffId)
  if ('error' in row) return row
  const away = leaveOn(leaveDuring(week), staffId, date)
  if (away) return { error: onLeaveError(row.name, away) }
  const toSomeoneElse = staffId === shift.staffId ? {} : { name: row.name }
  undoable(week, describeAction({ kind: 'move', name: shift.name, shift, to: { date, ...toSomeoneElse } }), (tx) =>
    tx.update(shifts).set({ staffId, date }).where(eq(shifts.id, id)).run(),
  )
  gridChanged()
  return {}
}

export async function removeShift(id: number): Promise<ActionResult> {
  checkId(id)
  const shift = shiftById(id)
  if (shift) {
    undoable(shift.week, describeAction({ kind: 'remove', name: shift.name, shift }), (tx) =>
      tx.delete(shifts).where(eq(shifts.id, id)).run(),
    )
  }
  gridChanged()
  return {}
}

/** Every shift in the week. Leave, N/A notes and closed days aren't shifts, so they stay. */
export async function clearWeek(week: string): Promise<ActionResult> {
  checkWeek(week)
  undoable(week, describeAction({ kind: 'clear' }), (tx) => tx.delete(shifts).where(eq(shifts.weekStart, week)).run())
  gridChanged()
  return {}
}

/**
 * Marks someone not available on one day of one week, or clears it. It's a
 * note: shifts already there stay, and nothing outside this week changes. A
 * day their availability rules out is N/A already, and a day they're on
 * leave says more than a note could, so neither takes one. The note is about
 * the person rather than the day, so whether the shop is open doesn't come
 * into it.
 */
export async function setMarkedNa(input: {
  week: string
  staffId: number
  date: string
  marked: boolean
}): Promise<ActionResult> {
  const { week, staffId, date, marked } = input ?? {}
  checkWeek(week)
  checkId(staffId)
  checkDate(week, date)
  if (typeof marked !== 'boolean') throw new Error('Expected marked to be true or false')

  if (!marked) {
    // Their notes go with them, so someone no longer on the list has none to clear
    const person = getDb().select({ name: staff.name }).from(staff).where(eq(staff.id, staffId)).get()
    if (person) {
      undoable(week, describeAction({ kind: 'clearNa', name: person.name, date }), (tx) =>
        tx
          .delete(naNotes)
          .where(and(eq(naNotes.weekStart, week), eq(naNotes.staffId, staffId), eq(naNotes.date, date)))
          .run(),
      )
    }
    gridChanged()
    return {}
  }
  const row = gridRow(week, staffId)
  if ('error' in row) return row
  const away = leaveOn(leaveDuring(week), staffId, date)
  if (away) return { error: onLeaveError(row.name, away) }
  const error = markNaError(row, date)
  if (error) return { error }
  undoable(week, describeAction({ kind: 'markNa', name: row.name, date }), (tx) => {
    tx.insert(rosters).values({ weekStart: week }).onConflictDoNothing().run()
    tx.insert(naNotes).values({ weekStart: week, staffId, date }).onConflictDoNothing().run()
  })
  gridChanged()
  return {}
}

/**
 * Closes one day of one week, or reopens it. A closed day holds no shifts, so
 * closing it removes the ones on it. N/A notes stay, out of sight: they're
 * about the person, so they still hold if the day reopens. Other weeks never
 * change.
 */
export async function setDayClosed(input: { week: string; date: string; closed: boolean }): Promise<ActionResult> {
  const { week, date, closed } = input ?? {}
  checkWeek(week)
  checkDate(week, date)
  if (typeof closed !== 'boolean') throw new Error('Expected closed to be true or false')

  undoable(week, describeAction({ kind: closed ? 'close' : 'reopen', date }), (tx) => {
    const closedDays = withDayClosed(closedDaysOf(week), date, closed)
    tx.insert(rosters)
      .values({ weekStart: week, closedDays })
      .onConflictDoUpdate({ target: rosters.weekStart, set: { closedDays } })
      .run()
    if (closed) tx.delete(shifts).where(and(eq(shifts.weekStart, week), eq(shifts.date, date))).run()
  })
  gridChanged()
  return {}
}

/**
 * Publishes the week as it stands: freezes it as the next version, dated
 * today, for Share roster to show from then on. Warnings never stop it. A
 * week already published and unchanged since stays as it is, rather than
 * going up a version for nothing.
 */
export async function publishWeek(week: string): Promise<ActionResult> {
  checkWeek(week)
  const { shifts, days, publish: state } = rosterWeek(week)
  if (nothingToPublish(state, shifts.length)) return { error: NOTHING_TO_PUBLISH }
  if (state.status === 'published' && !state.changed) return {}

  const previous = state.status === 'published' ? state : null
  const snapshot = snapshotOf({ weekStart: week, days, today: today(), previous })
  const { version, publishedAt } = snapshot
  const published = { status: 'published' as const, version, publishedAt, snapshot }
  getDb()
    .insert(rosters)
    .values({ weekStart: week, ...published })
    .onConflictDoUpdate({ target: rosters.weekStart, set: published })
    .run()
  gridChanged()
  return {}
}

/**
 * Puts a published week that's been edited since back as it went out: its
 * shifts and closed days, less any published shift it can no longer take
 * (planRevert). N/A notes were never published, so they stay. It's a grid
 * action, so Undo takes it back.
 */
export async function revertToPublished(week: string): Promise<ActionResult & { report?: string }> {
  checkWeek(week)
  const { shifts: now, closedDays, leave: away, roster, publish: state } = rosterWeek(week)
  if (state.status !== 'published' || !state.changed || !roster?.snapshot) return {}

  const db = getDb()
  const staffIds = new Set(db.select({ id: staff.id }).from(staff).all().map((p) => p.id))
  const plan = planRevert({ snapshot: roster.snapshot, shifts: now, closedDays, staffIds, leave: away })
  if (!plan.changes) return { error: nothingToRevert(plan, state.version) }

  undoable(week, describeAction({ kind: 'revert', version: state.version }), (tx) => {
    tx.update(rosters).set({ closedDays: plan.closedDays }).where(eq(rosters.weekStart, week)).run()
    if (plan.remove.length) tx.delete(shifts).where(inArray(shifts.id, plan.remove)).run()
    if (plan.add.length) tx.insert(shifts).values(plan.add.map((s) => ({ weekStart: week, ...s }))).run()
  })
  gridChanged()
  return { report: revertReport(plan, state.version) }
}

/**
 * Replaces one week's shifts with a copy of another's, each on the same
 * weekday for the same person, less the ones planCopy skips, such as any
 * landing on leave. The other week's closed days replace this week's, but its
 * N/A notes don't come across: this week's are its own, and stay. A copy with
 * nothing to bring across changes nothing, rather than emptying the week.
 * Over shifts already there, the first try comes back with how many, and the
 * copy only goes ahead once told to replace them. The count is the week's as
 * it is now, not as whichever page asked last saw it.
 */
export async function copyWeek(input: {
  from: string
  to: string
  replace?: boolean
}): Promise<ActionResult & { report?: string; replacing?: number }> {
  const { from, to, replace } = input ?? {}
  checkWeek(from)
  checkWeek(to)
  if (from === to) throw new Error('Expected two different weeks')
  if (replace !== undefined && typeof replace !== 'boolean') throw new Error('Expected replace to be true or false')

  const db = getDb()
  const source = db
    .select({ staffId: shifts.staffId, date: shifts.date, start: shifts.start, end: shifts.end })
    .from(shifts)
    .where(eq(shifts.weekStart, from))
    .orderBy(asc(shifts.id))
    .all()
  const plan = planCopy({
    from: source,
    closedDays: closedDaysOf(from),
    to,
    staff: db.select({ id: staff.id, active: staff.active }).from(staff).all(),
    leave: leaveDuring(to),
  })
  if (!plan.shifts.length) return { error: nothingToCopy(from, plan.skipped) }
  const replacing = shiftCount(to)
  if (replacing && !replace) return { replacing }

  const closedBefore = closedDaysOf(to)
  const { closedDays } = plan
  undoable(to, describeAction({ kind: 'copy', from }), (tx) => {
    tx.insert(rosters)
      .values({ weekStart: to, closedDays })
      .onConflictDoUpdate({ target: rosters.weekStart, set: { closedDays } })
      .run()
    tx.delete(shifts).where(eq(shifts.weekStart, to)).run()
    tx.insert(shifts).values(plan.shifts.map((s) => ({ weekStart: to, ...s }))).run()
  })
  gridChanged()
  return { report: copyReport(plan, from, closedBefore) }
}

/**
 * Takes back the week's last grid action, putting the week exactly as it was
 * before it. Shifts, N/A notes and closed days come back; leave and
 * publishing were never the grid's to change.
 */
export async function undo(week: string): Promise<ActionResult> {
  checkWeek(week)
  const result = undoLast(week)
  gridChanged()
  return result
}

/** What the sidebar, the tab title and the roster text call the business. */
export async function setBusinessName(name: string): Promise<ActionResult> {
  const businessName = parseName(text(name))
  if (!businessName) return { error: NAME_REQUIRED }
  getDb()
    .insert(settings)
    .values({ id: 1, businessName })
    .onConflictDoUpdate({ target: settings.id, set: { businessName } })
    .run()
  settingsChanged()
  return {}
}

/** The colour every page's buttons and highlights take. */
export async function setThemeColour(colour: string): Promise<ActionResult> {
  const themeColour = parseThemeColour(text(colour))
  if (themeColour === undefined) throw new Error("Expected a colour, like '#109663'")
  getDb()
    .insert(settings)
    .values({ id: 1, businessName: DEFAULT_BUSINESS_NAME, themeColour })
    .onConflictDoUpdate({ target: settings.id, set: { themeColour } })
    .run()
  settingsChanged()
  return {}
}

/** The Saturday, Sunday or public holiday rate, a percentage of each person's hourly rate. */
export async function setPayRate(day: RateDay, input: string): Promise<ActionResult> {
  if (day !== 'saturday' && day !== 'sunday' && day !== 'holiday') {
    throw new Error("Expected 'saturday', 'sunday' or 'holiday'")
  }
  const rate = parsePayRate(text(input))
  if (rate === null) return { error: PAY_RATE_INVALID }
  const set =
    day === 'saturday' ? { saturdayRate: rate } : day === 'sunday' ? { sundayRate: rate } : { holidayRate: rate }
  getDb()
    .insert(settings)
    .values({ id: 1, businessName: DEFAULT_BUSINESS_NAME, ...set })
    .onConflictDoUpdate({ target: settings.id, set })
    .run()
  settingsChanged()
  return {}
}

export async function addHoliday(input: { date: string; name: string }): Promise<ActionResult> {
  const holiday = parseHoliday({ date: text(input?.date), name: text(input?.name) })
  if ('error' in holiday) return holiday
  const db = getDb()
  if (db.select({ id: holidays.id }).from(holidays).where(eq(holidays.date, holiday.date)).get()) {
    return { error: holidayTakenError(holiday.date) }
  }
  db.insert(holidays).values(holiday).run()
  settingsChanged()
  return {}
}

export async function updateHoliday(id: number, input: { date: string; name: string }): Promise<ActionResult> {
  checkId(id)
  const holiday = parseHoliday({ date: text(input?.date), name: text(input?.name) })
  if ('error' in holiday) return holiday
  const db = getDb()
  if (!db.select({ id: holidays.id }).from(holidays).where(eq(holidays.id, id)).get()) {
    return { error: 'That public holiday has already been removed.' }
  }
  const taken = and(eq(holidays.date, holiday.date), ne(holidays.id, id))
  if (db.select({ id: holidays.id }).from(holidays).where(taken).get()) {
    return { error: holidayTakenError(holiday.date) }
  }
  db.update(holidays).set(holiday).where(eq(holidays.id, id)).run()
  settingsChanged()
  return {}
}

export async function removeHoliday(id: number): Promise<ActionResult> {
  checkId(id)
  getDb().delete(holidays).where(eq(holidays.id, id)).run()
  settingsChanged()
  return {}
}

/** One weekday's opening or closing time, or both. A day with nothing stored starts from its default. */
export async function setTradingHours(weekday: number, patch: { open?: number; close?: number }): Promise<ActionResult> {
  checkWeekday(weekday)
  const { open, close } = patch ?? {}

  const day = tradingHoursWeek()[weekday]
  if (open !== undefined) day.open = open
  if (close !== undefined) day.close = close
  const error = tradingHoursError(day.open, day.close)
  if (error) return { error }

  getDb()
    .insert(tradingHours)
    .values({ weekday, ...day })
    .onConflictDoUpdate({ target: tradingHours.weekday, set: day })
    .run()
  settingsChanged()
  return {}
}

/** A new template at the end of the list, ready to be renamed. */
export async function addTemplate(): Promise<ActionResult & { id?: number }> {
  const db = getDb()
  const last = db.select({ n: max(shiftTemplates.sortOrder) }).from(shiftTemplates).get()?.n ?? -1
  const { id } = db
    .insert(shiftTemplates)
    .values({ ...NEW_TEMPLATE, sortOrder: last + 1 })
    .returning({ id: shiftTemplates.id })
    .get()
  settingsChanged()
  return { id }
}

/** Shifts copy a template's times when placed, so changing it never touches them. */
export async function updateTemplate(
  id: number,
  patch: { name?: string; start?: number; end?: number },
): Promise<ActionResult> {
  checkId(id)
  const { name, start, end } = patch ?? {}
  const db = getDb()
  const template = db.select().from(shiftTemplates).where(eq(shiftTemplates.id, id)).get()
  if (!template) return { error: 'That template has already been removed.' }

  const set: Partial<typeof shiftTemplates.$inferInsert> = {}
  if (name !== undefined) {
    const parsed = parseName(text(name))
    if (!parsed) return { error: NAME_REQUIRED }
    set.name = parsed
  }
  if (start !== undefined) set.start = start
  if (end !== undefined) set.end = end
  // What it would become, so a start or end sent as null is refused, not filled in
  const times = { ...template, ...set }
  const error = timesError(times.start, times.end)
  if (error) return { error }

  if (Object.keys(set).length) {
    db.update(shiftTemplates).set(set).where(eq(shiftTemplates.id, id)).run()
    settingsChanged()
  }
  return {}
}

/** Shifts placed from it keep their times: they never pointed at it. */
export async function removeTemplate(id: number): Promise<ActionResult> {
  checkId(id)
  getDb().delete(shiftTemplates).where(eq(shiftTemplates.id, id)).run()
  settingsChanged()
  return {}
}

// The Dock icon's own script, so both check and update the same way
const LAUNCHER = 'scripts/launcher/run'

/** Whether GitHub has a newer version, in the order of the script's exit codes. */
export async function checkForUpdate(): Promise<'newer' | 'current' | 'offline' | 'edited'> {
  const [code] = await once(spawn(LAUNCHER, ['--check'], { stdio: 'ignore' }), 'close')
  return (['newer', 'current', 'offline', 'edited'] as const)[code as number] ?? 'offline'
}

/** Starts the update, which stops this server and opens the app again when it's done. */
export async function updateApp(): Promise<ActionResult> {
  if (process.env.NODE_ENV !== 'production') {
    return { error: 'This is the development server. Stop it, then run npm run latest.' }
  }
  // Detached, to outlive this server. Not this server's environment: under its
  // NODE_ENV, npm ci would skip the packages the build needs.
  const { HOME, USER, PATH, SSH_AUTH_SOCK } = process.env
  const env = { HOME, USER, PATH, SSH_AUTH_SOCK } as unknown as NodeJS.ProcessEnv
  const update = spawn(LAUNCHER, ['--update'], { detached: true, stdio: 'ignore', env })
  await once(update, 'spawn')
  update.unref()
  return {}
}
