'use client'

import { AnimatePresence, motion, useDragControls, useIsPresent, useMotionValue, type Variants } from 'motion/react'
import { useCallback, useEffect, useOptimistic, useRef, useState, useTransition } from 'react'
import { addShift, clearWeek, moveShift, removeShift, setDayClosed } from '@/app/actions'
import type { Template } from '@/lib/db/queries'
import { closedThisWeek } from '@/lib/roster/closed'
import type { Cents, Holiday, PayRates } from '@/lib/roster/cost'
import { dayLabel, dayName, shortDate, weekDates, weekRange, type IsoDate } from '@/lib/roster/dates'
import { AGAINST_EXPECTED, againstExpected, hoursAgainst, hoursFor, weekTotal } from '@/lib/roster/hours'
import { leaveOn, onLeaveNote, type Leave } from '@/lib/roster/leave'
import { naNote, naReason, type NaNote } from '@/lib/roster/notAvailable'
import type { PublishState } from '@/lib/roster/publish'
import { cellKey, copyShift, shiftsByCell, shiftsLabel, type NewShift, type Shift } from '@/lib/roster/shifts'
import { firstName } from '@/lib/roster/staff'
import { formatHours, formatRange, type Minutes } from '@/lib/roster/time'
import { buildWarnings, overlappingShifts, type Warning } from '@/lib/roster/warnings'
import { CopyPreviousWeek } from './CopyPreviousWeek'
import { LeavePopover } from './LeavePopover'
import type { PopoverTarget } from './Popover'
import { ShiftPopover, UNREACHABLE, actionError } from './ShiftPopover'
import { UndoButton } from './UndoButton'
import { useAsk } from './useAsk'
import { WarningsPanel } from './WarningsPanel'
import { WeekSummary } from './WeekSummary'

type Person = { id: number; name: string }

/** Someone with a row on the grid, the hours they usually work, their rate and the weekdays they can work. */
type StaffRow = Person & { expectedHours: number | null; hourlyRate: Cents | null; available: boolean[] }

/** A shift picked up with Copy, whose it is and the chip it came from, until Esc or Done puts it down. */
type Copying = { shift: Shift; person: Person; chip: HTMLElement }

/** A refused paste: which copy it was part of, and the cell it was for. */
type PasteError = { copying: Copying; cell: string; message: string }

/**
 * What clicking a cell does: open the popover, paste the copied shift, or
 * nothing, as the cell already holds it or the person's on leave.
 */
type CellMode = 'edit' | 'paste' | 'holds' | 'away'

type Props = {
  week: IsoDate
  staff: StaffRow[]
  shifts: Shift[]
  /** Who's marked not available on which day, this week only */
  naNotes: NaNote[]
  /** Leave booked during the week, whoever it's for */
  leave: Leave[]
  templates: Template[]
  /** The week's trading hours in one line, for the footer */
  tradingHours: string
  /** Monday first */
  closedDays: boolean[]
  /** Draft or published, for the Week summary. Published at any version brings in the staffing warnings */
  publish: PublishState
  /** The ids of the shifts staff don't have yet, amber until they're published */
  unpublished: number[]
  /** The Saturday, Sunday and holiday rates, and the week's public holidays, for its cost */
  payRates: PayRates
  /** How many shifts the week before has, for Copy previous week */
  previousShifts: number
  /** What Undo would take back, or null when there's nothing to */
  lastAction: string | null
  /** From the clock, so today's column can be marked */
  today: IsoDate
}

const headCell =
  'border-b border-line-strong bg-surface-3 px-2 py-2.25 text-[11px] font-semibold tracking-widest uppercase'

export function RosterGrid({
  week,
  staff,
  shifts: saved,
  naNotes,
  leave,
  templates,
  tradingHours,
  closedDays,
  publish,
  unpublished,
  payRates,
  previousShifts,
  lastAction,
  today,
}: Props) {
  // A dropped shift is in its new cell the moment it lands, rather than when the server answers
  const [shifts, moveShown] = useOptimistic(saved, (all, to: { id: number; staffId: number; date: IsoDate }) =>
    all.map((s) => (s.id === to.id ? { ...s, staffId: to.staffId, date: to.date } : s)),
  )
  const [, startTransition] = useTransition()
  const days = weekDates(week)
  // The one day a phone shows: today, when it's this week, else Monday
  const [day, setDay] = useState(() => Math.max(0, days.indexOf(today)))
  const cells = shiftsByCell(shifts)
  const overlapping = overlappingShifts(shifts)
  const notOut = new Set(unpublished)
  const published = publish.status === 'published'
  const warnings = buildWarnings({ staff, shifts, naNotes, leave, weekStart: week, closedDays, published })
  const [dialog, ask] = useAsk()
  const [open, setOpen] = useState<PopoverTarget | null>(null)

  // Only closes the popover it's asked about, so a save that finishes after
  // you've moved on to another cell leaves that one open
  const close = useCallback((which: PopoverTarget) => setOpen((o) => (o === which ? null : o)), [])

  const [copying, setCopying] = useState<Copying | null>(null)
  const [pasteError, setPasteError] = useState<PasteError>()
  // Cells with a paste on its way. Once it lands the cell holds the times and
  // takes no more, but until then a second click would paste again.
  const pasting = useRef(new Set<string>())

  const isCopying = copying !== null
  useEffect(() => {
    if (!isCopying) return
    const esc = (e: KeyboardEvent) => {
      // Esc in a dialog, like Clear week's, is that dialog's
      if (e.key === 'Escape' && !(e.target as Element).closest('dialog')) setCopying(null)
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [isCopying])

  // Back to the chip it started from, rather than losing focus with the bar
  function doneCopying() {
    const chip = copying?.chip
    setCopying(null)
    if (chip?.isConnected) chip.focus()
  }

  // Through addShift, like a typed shift, so whatever refuses one refuses the other
  async function paste(copy: NewShift, person: Person, from: Copying) {
    const cell = cellKey(copy.staffId, copy.date)
    if (pasting.current.has(cell)) return
    pasting.current.add(cell)
    const error = await actionError(() => addShift({ week, ...copy }))
    pasting.current.delete(cell)
    // A refusal stays up until that cell takes a paste, however many others land meanwhile
    setPasteError((shown) =>
      error
        ? { copying: from, cell, message: `${firstName(person.name)} · ${dayLabel(copy.date)}: ${error}` }
        : shown?.cell === cell
          ? undefined
          : shown,
    )
  }

  const [dragging, setDragging] = useState<Shift | null>(null)
  // The cell a drop would land in, so it can show it
  const [over, setOver] = useState<string | null>(null)
  const landing = useRef<{ staffId: number; date: IsoDate } | null>(null)

  // Shifts that came or went since the grid last drew. More than one at once,
  // like Copy previous week or Clear week, and they come or go a day at a time.
  const ids = new Set(shifts.map((s) => s.id))
  const seen = useRef(ids)
  const bulk = ids.size + seen.current.size - 2 * [...ids].filter((id) => seen.current.has(id)).length > 1
  useEffect(() => {
    seen.current = ids
  })

  const drag: Drag = {
    landing: over !== null,
    start(shift) {
      setOpen(null) // it's about the cell the shift is leaving
      setDragging(shift)
    },
    // The cell under the pointer, if the shift could land there
    over(e) {
      const { clientX, clientY } = e as PointerEvent
      const cell = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-drop]')
      landing.current = cell ? { staffId: Number(cell.dataset.staff), date: cell.dataset.date as IsoDate } : null
      setOver(cell?.dataset.drop ?? null)
    },
    end() {
      const to = landing.current
      landing.current = null
      setDragging(null)
      setOver(null)
      if (dragging && to) move(dragging, to)
    },
  }

  // One action rather than a remove and an add, so Undo takes it back in one go
  function move(shift: Shift, to: { staffId: number; date: IsoDate }) {
    startTransition(async () => {
      moveShown({ id: shift.id, ...to })
      const error = await actionError(() => moveShift(shift.id, to))
      // Not awaited, so the shift goes back to its cell while this says why
      if (error) ask({ title: "Couldn't move the shift", body: error, ok: 'OK', cancel: null })
    })
  }

  async function remove(shift: Shift, button: HTMLElement) {
    // The × goes with the chip, so focus moves to the cell's add button, as after the popover's Remove
    const addButton = button.closest('[data-cell]')?.querySelector<HTMLElement>('[data-add]')
    const error = await actionError(() => removeShift(shift.id))
    if (error) {
      await ask({ title: "Couldn't remove the shift", body: error, ok: 'OK', cancel: null })
      return
    }
    // Unless it's gone somewhere else meanwhile
    const focused = document.activeElement
    if (focused === button || focused === document.body) addButton?.focus()
  }

  async function setClosed(date: IsoDate, closed: boolean) {
    const day = dayName(date)
    const n = closed ? shifts.filter((s) => s.date === date).length : 0
    if (
      n &&
      !(await ask({
        title: `Close ${day}?`,
        body: `${day} has ${shiftsLabel(n)} on it. Closing the day removes ${n === 1 ? 'it' : 'them'}.`,
        ok: 'Close the day',
        danger: true,
      }))
    ) {
      return
    }
    const error = await actionError(() => setDayClosed({ week, date, closed }))
    if (error) {
      await ask({ title: `Couldn't ${closed ? 'close' : 'reopen'} ${day}`, body: error, ok: 'OK', cancel: null })
    }
  }

  async function clear() {
    const n = shifts.length
    if (!n) {
      await ask({ title: 'Nothing to clear', body: 'This week has no shifts on it yet.', ok: 'OK', cancel: null })
      return
    }
    const yes = await ask({
      title: 'Clear this week?',
      body: `Removes every shift from ${weekRange(week)}. Booked leave, N/A notes and closed days stay as they are.`,
      ok: `Clear ${shiftsLabel(n)}`,
      danger: true,
    })
    if (!yes) return
    try {
      await clearWeek(week)
    } catch {
      await ask({ title: "Couldn't clear the week", body: UNREACHABLE, ok: 'OK', cancel: null })
    }
  }

  return (
    <>
      <div className="roster-layout">
        <div className="overflow-hidden rounded-card border border-line bg-surface [grid-area:grid]">
          <PhoneDays
            days={days}
            day={day}
            onPick={setDay}
            closedDays={closedDays}
            today={today}
            holidays={payRates.holidays}
            shifts={shifts}
            warnings={warnings}
            onClose={() => setClosed(days[day], !closedDays[day])}
          />
          {/* layoutScroll, so chips sliding into place allow for the grid scrolled sideways */}
          <motion.div layoutScroll className="overflow-x-auto">
            <div className="roster-grid">
              <div className={`${headCell} border-r border-r-line text-ink-2 max-sm:hidden`}>Staff</div>
              {days.map((date, i) => (
                <DayHeading
                  key={date}
                  date={date}
                  closed={closedDays[i]}
                  today={date === today}
                  holiday={payRates.holidays.find((h) => h.date === date)}
                  onClick={() => setClosed(date, !closedDays[i])}
                />
              ))}

              {staff.map((person) => (
                <Row key={person.id} person={person} hours={hoursFor(person.id, shifts)}>
                  {days.map((date, i) => {
                    const hidden = i === day ? '' : 'max-sm:hidden'
                    if (closedDays[i]) return <ClosedCell key={date} className={hidden} />
                    const key = cellKey(person.id, date)
                    const inCell = cells.get(key) ?? []
                    const away = leaveOn(leave, person.id, date)
                    // Leave takes no shift, so there's nothing to paste into it, and no N/A to show
                    const copy = copying && !away && copyShift(copying.shift, { staffId: person.id, date }, inCell)
                    // A drag lands where a paste would: not on leave, nor where those times already are, its own cell included
                    const canDrop = dragging && !away && copyShift(dragging, { staffId: person.id, date }, inCell)
                    const na = away ? null : naReason(person, date, naNotes)
                    return (
                      <Cell
                        key={date}
                        person={person}
                        date={date}
                        shifts={inCell}
                        overlapping={overlapping}
                        unpublished={notOut}
                        na={na ? naNote(na, person.name, date) : undefined}
                        leave={away && onLeaveNote(person.name, away)}
                        mode={!copying ? 'edit' : copy ? 'paste' : away ? 'away' : 'holds'}
                        copying={copying?.shift}
                        onClick={(e, shift) => {
                          if (copying) {
                            // A double click is one paste, not two
                            if (copy && e.detail < 2) paste(copy, person, copying)
                            return
                          }
                          // Clicking what opened the popover again closes it
                          const anchor = e.currentTarget
                          setOpen((o) =>
                            o?.anchor === anchor ? null : { person, date, shift, na, leave: away, anchor },
                          )
                        }}
                        onRemove={remove}
                        drop={canDrop ? (over === key ? 'over' : 'open') : undefined}
                        drag={drag}
                        delay={bulk ? i * 0.04 : 0}
                        className={hidden}
                      />
                    )
                  })}
                </Row>
              ))}
            </div>
          </motion.div>
          <div className="flex flex-wrap gap-2 border-t border-line bg-surface-3 px-3 py-2.5">
            <UndoButton week={week} last={lastAction} />
            <CopyPreviousWeek week={week} previousShifts={previousShifts} />
            <button className="btn btn-danger" onClick={clear}>
              Clear week
            </button>
            <span className="ml-auto self-center font-mono text-[12.5px] text-ink-2 tabular-nums">
              Total rostered <b className="font-semibold text-ink">{formatHours(weekTotal(shifts))}</b>
            </span>
            <span className="order-last basis-full self-center text-[11.5px] text-ink-3">
              {[tradingHours, closedThisWeek(closedDays)].filter(Boolean).join(' · ')}
            </span>
          </div>
        </div>
        {/* Keyed by the week, so what moves is a change to it, not going to another one */}
        <div className="[grid-area:warnings]">
          <WarningsPanel key={week} warnings={warnings} />
        </div>
        <div className="[grid-area:summary]">
          <WeekSummary
            key={week}
            week={week}
            staff={staff}
            shifts={shifts}
            rates={payRates}
            publish={publish}
            warnings={warnings.length}
          />
        </div>
      </div>
      <AnimatePresence>
        {open &&
          // A leave day's own popover, unless a shift kept on it was clicked
          (open.leave && !open.shift ? (
            <LeavePopover key={cellKey(open.person.id, open.date)} target={open} leave={open.leave} onClose={close} />
          ) : (
            <ShiftPopover
              key={cellKey(open.person.id, open.date) + (open.shift?.id ?? '+')}
              week={week}
              target={open}
              templates={templates}
              onClose={close}
              onCopy={(shift) => setCopying({ shift, person: open.person, chip: open.anchor })}
            />
          ))}
      </AnimatePresence>
      {copying && (
        <>
          {/* Room to scroll the footer out from under the bar */}
          <div aria-hidden className="h-20" />
          <CopyBar
            copying={copying}
            error={pasteError?.copying === copying ? pasteError.message : undefined}
            onDone={doneCopying}
          />
        </>
      )}
      {dialog}
    </>
  )
}

/** 'Public holiday', and its name if it has one */
function holidayLabel(holiday: Holiday): string {
  return holiday.name ? `Public holiday, ${holiday.name}` : 'Public holiday'
}

/**
 * Closes the day for this week, or reopens it. Today's is underlined in the
 * accent, closed or not. A public holiday's name shows under the date.
 */
function DayHeading({
  date,
  closed,
  today,
  holiday,
  onClick,
}: {
  date: IsoDate
  closed: boolean
  today: boolean
  holiday?: Holiday
  onClick: () => void
}) {
  const action = `${closed ? 'Reopen' : 'Close'} ${dayName(date)}`
  const colour = closed ? 'text-ink-3' : today ? 'text-accent-deep' : 'text-ink-2 hover:text-ink'
  return (
    <button
      aria-label={`${dayLabel(date)}${today ? ', today' : ''}${holiday ? `, ${holidayLabel(holiday)}` : ''}${closed ? ', closed' : ''}. ${action}`}
      title={`${today ? 'Today. ' : ''}${holiday ? `${holidayLabel(holiday)}. ` : ''}${action}`}
      className={`${headCell} group relative text-center ${colour} ${today ? 'shadow-[inset_0_-2px_0_var(--color-accent)]' : ''} hover:bg-surface-2 max-sm:hidden`}
      onClick={onClick}
    >
      {dayName(date)}
      <span
        className={`block font-mono text-[11px] font-normal tracking-normal normal-case ${today && !closed ? '' : 'text-ink-3'}`}
      >
        {closed ? 'closed' : shortDate(date)}
      </span>
      {holiday && (
        <span className="block truncate text-[10px] font-medium tracking-normal text-warn-deep normal-case">
          {holiday.name ?? 'Public holiday'}
        </span>
      )}
      <span
        aria-hidden
        className="absolute top-1.5 right-1.25 text-[10px] font-normal tracking-normal normal-case opacity-0 group-hover:opacity-75 group-focus-visible:opacity-75"
      >
        {closed ? '↺' : '✕'}
      </span>
    </button>
  )
}

/**
 * On a phone, where the grid shows one day: the week's days to pick from, then
 * the picked day's warnings and the way to close or reopen it. A day's dots
 * are the people on it, in the colour of its worst warning. A public
 * holiday's date is in amber, and its name follows the picked day's heading.
 */
function PhoneDays({
  days,
  day,
  onPick,
  closedDays,
  today,
  holidays,
  shifts,
  warnings,
  onClose,
}: {
  days: IsoDate[]
  day: number
  onPick: (day: number) => void
  closedDays: boolean[]
  today: IsoDate
  holidays: Holiday[]
  shifts: Shift[]
  warnings: Warning[]
  /** Closes the picked day, or reopens it */
  onClose: () => void
}) {
  const date = days[day]
  const holidayOn = (d: IsoDate) => holidays.find((h) => h.date === d)
  const holiday = holidayOn(date)
  return (
    <div className="sm:hidden">
      <div className="grid grid-cols-7 gap-1 border-b border-line bg-surface-3 p-1.5">
        {days.map((d, i) => {
          const on = new Set(shifts.filter((s) => s.date === d).map((s) => s.staffId)).size
          const flagged = warnings.filter((w) => w.date === d)
          const dot = flagged.some((w) => w.level === 'high') ? 'bg-crit' : flagged.length ? 'bg-warn' : 'bg-accent'
          const picked = i === day
          const label = picked ? '' : d === today ? 'text-accent-deep' : 'text-ink-2'
          const hol = holidayOn(d)
          return (
            <button
              key={d}
              aria-pressed={picked}
              aria-label={`${dayLabel(d)}${d === today ? ', today' : ''}${hol ? `, ${holidayLabel(hol)}` : ''}${closedDays[i] ? ', closed' : `, ${on} on`}${flagged.length ? `, ${flagged.length} ${flagged.length === 1 ? 'warning' : 'warnings'}` : ''}`}
              className={`flex h-15 flex-col items-center justify-center rounded-control border ${picked ? 'highlight' : `border-transparent ${closedDays[i] ? 'cell-closed' : ''}`}`}
              onClick={() => onPick(i)}
            >
              <span className={`text-[10px] font-semibold tracking-[0.08em] uppercase ${label}`}>{dayName(d)}</span>
              <span className={`text-[16px] leading-tight font-semibold ${hol && !picked ? 'text-warn-deep' : ''}`}>
                {Number(d.slice(-2))}
              </span>
              <span aria-hidden className="mt-1 flex h-1.25 gap-0.75">
                {/* shortcut: five dots at most, so a busy day fits its tab; show a number if days often run past five */}
                {Array.from({ length: Math.min(on, 5) }, (_, k) => (
                  <span key={k} className={`size-1.25 rounded-full ${dot}`} />
                ))}
              </span>
            </button>
          )
        })}
      </div>
      <div className="grid gap-2 px-3.5 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-[15px] font-semibold">
            {dayLabel(date)}
            {holiday && <span className="font-normal text-warn-deep"> · {holiday.name ?? 'Public holiday'}</span>}
          </h2>
          <button className="text-link" onClick={onClose}>
            {closedDays[day] ? 'Reopen' : 'Close'} {dayName(date)}
          </button>
        </div>
        {warnings
          .filter((w) => w.date === date)
          .map((w) => (
            <p
              key={w.who + w.text}
              className={`rounded-control border px-2.5 py-1.75 text-[12.5px] leading-snug ${w.level === 'high' ? 'border-crit-line bg-crit-bg text-crit-deep' : 'border-warn-line bg-warn-bg text-warn-deep'}`}
            >
              {/* A day's own warning is named for the day, which the heading already says */}
              {w.who !== dayLabel(date) && <b className="font-semibold">{w.who}: </b>}
              {w.text}
            </p>
          ))}
      </div>
    </div>
  )
}

/** A day closed this week. It takes no shifts, so there's nothing to click. */
function ClosedCell({ className }: { className: string }) {
  return (
    <div className={`cell-closed grid min-h-14 place-items-center border-r border-b border-line max-sm:border-r-0 ${className}`}>
      <span className="font-mono text-[10px] tracking-[0.12em] text-ink-3">CLOSED</span>
    </div>
  )
}

const hoursColour = { over: 'font-semibold text-crit-deep', under: 'font-semibold text-warn-deep' }

/** A person's row: their name and hours this week, then a cell for each day. */
function Row({ person, hours, children }: { person: StaffRow; hours: Minutes; children: React.ReactNode }) {
  const mark = againstExpected(hours, person.expectedHours)
  return (
    <>
      <div className="border-r border-b border-line bg-surface-3 px-2.5 py-2.25 max-sm:px-3.5">
        <div className="text-[13.5px] font-semibold tracking-[-0.005em]">{person.name}</div>
        <div
          title={mark ? AGAINST_EXPECTED[mark] : undefined}
          className={`mt-1 font-mono text-[12px] tabular-nums ${mark ? hoursColour[mark] : 'text-ink-2'}`}
        >
          {hoursAgainst(hours, person.expectedHours)}
          {mark && <span className="sr-only">. {AGAINST_EXPECTED[mark]}</span>}
        </div>
      </div>
      {children}
    </>
  )
}

/**
 * One person on one day. Each chip edits its own shift, and the add button
 * fills the rest: the whole cell when it's empty, the space beneath the chips
 * when it isn't. It stays the same element either way, so focus is still on it
 * after a save.
 *
 * A chip's ×, there on hover, removes its shift without the popover. Undo
 * takes it back, so it doesn't ask first.
 *
 * A chip drags to another cell to move its shift there, times and all. While
 * one's being dragged, a cell that could take it outlines itself under the
 * pointer; one that couldn't, like a leave day, sends it back where it was.
 *
 * While a shift is being copied, a click anywhere in the cell pastes it
 * alongside what's there, unless the cell already holds those times.
 *
 * A chip that overlaps another is outlined, since the Warnings panel can't
 * say which two.
 *
 * A day the person isn't usually available, or is marked not available this
 * week, is tinted, and says N/A until the pointer's over it. It's a note, so
 * the cell works like any other.
 *
 * A day they're on leave says LEAVE instead, and takes nothing new: clicking
 * it shows the booking. Shifts kept on it when the leave was booked still
 * show, and still open.
 *
 * On a phone, the cell is the rest of the person's row, so it lays out
 * across: chips at the right end, and an empty cell's add button showing,
 * as there's no hover to find it by. Removing is the popover's there.
 */
function Cell({
  person,
  date,
  shifts,
  overlapping,
  unpublished,
  na,
  leave,
  mode,
  copying,
  onClick,
  onRemove,
  drop,
  drag,
  delay,
  className,
}: {
  person: Person
  date: IsoDate
  shifts: Shift[]
  /** The week's shifts that overlap another */
  overlapping: Set<number>
  /** The week's shifts staff don't have yet */
  unpublished: Set<number>
  /** Why the person isn't expected this day, when they aren't */
  na?: string
  /** Who's away and when, when the person's on leave this day */
  leave?: string
  mode: CellMode
  copying?: Shift
  onClick: (e: React.MouseEvent<HTMLElement>, shift?: Shift) => void
  /** From a chip's ×, the button itself so focus has somewhere to go after */
  onRemove: (shift: Shift, button: HTMLElement) => void
  /** Whether the shift being dragged could land here, and if the pointer's here now */
  drop?: 'open' | 'over'
  drag: Drag
  /** How long the cell's chips wait to come or go, in seconds */
  delay: number
  className: string
}) {
  const filled = shifts.length > 0
  const where = `${person.name} on ${dayLabel(date)}`
  const copyTimes = copying && formatRange(copying.start, copying.end)
  const add = {
    edit: leave ? `${leave}. Show the booking` : `Add ${filled ? 'another' : 'a'} shift for ${where}`,
    paste: `Paste ${copyTimes} for ${where}`,
    holds: `${where} already has ${copyTimes}`,
    away: `${where} is on leave, so nothing pastes here`,
  }[mode]
  const chipAction = {
    edit: 'Change or remove',
    paste: `Paste ${copyTimes} here`,
    holds: `Already has ${copyTimes}`,
    away: 'On leave, so nothing pastes here',
  }[mode]
  const inert = mode === 'holds' || mode === 'away'
  // Hovering an N/A cell keeps it near its tint, as the mockup does; the + is the sign it's live
  const hover = na ? 'hover:bg-surface-2' : 'hover:bg-surface-3'
  const modeStyle = inert ? '[&_button]:cursor-default' : mode === 'paste' ? `cursor-copy ${hover} [&_button]:cursor-copy` : ''

  return (
    <div
      data-cell
      // Where the shift being dragged would land, if it can
      data-drop={drop && cellKey(person.id, date)}
      data-staff={person.id}
      data-date={date}
      title={leave ?? na}
      className={`relative flex min-h-14 flex-col border-r border-b border-line max-sm:flex-row max-sm:border-r-0 max-sm:flex-wrap max-sm:justify-end max-sm:px-3.5 max-sm:py-2 ${filled ? 'gap-1 p-1.25' : ''} ${na ? 'bg-unavail' : ''} ${modeStyle} ${drop === 'over' ? 'outline-2 -outline-offset-2 outline-accent outline-dashed' : ''} ${className}`}
      // The padding and the gaps between chips paste too
      onClick={mode === 'paste' ? (e) => e.target === e.currentTarget && onClick(e) : undefined}
    >
      {/* Not on the way in: a week opening, or the page loading, draws its chips as they are */}
      <AnimatePresence initial={false} mode="popLayout" custom={delay}>
        {shifts.map((s) => {
          const times = formatRange(s.start, s.end)
          const picked = s.id === copying?.id
          const overlaps = overlapping.has(s.id)
          const notOut = unpublished.has(s.id)
          const action = picked ? 'Being copied' : chipAction
          // Dragging is for the pointer, so only the tooltip mentions it
          const tip = mode === 'edit' ? `${action}, or drag it to another cell` : action
          return (
            // Not while copying, when a press on the chip is a paste
            <Chip key={s.id} shift={s} overlaps={overlaps} delay={delay} drag={mode === 'edit' ? drag : undefined}>
              <button
                aria-label={`${person.name}, ${dayLabel(date)}, ${times}${overlaps ? ', overlaps another shift' : ''}${notOut ? ', not published yet' : ''}. ${action}`}
                title={overlaps ? `Overlaps another shift. ${tip}` : notOut ? `Not published yet. ${tip}` : tip}
                className={`flex w-full items-center rounded-chip border py-1 pl-2 text-left max-sm:py-1.75 max-sm:pr-2.5 max-sm:pl-2.5 ${mode === 'edit' ? 'pr-5' : 'pr-1.5'} ${chipColours[overlaps ? 'overlaps' : notOut ? 'unpublished' : 'usual']} ${picked ? 'outline-2 outline-offset-1 outline-accent outline-dashed focus-visible:outline-offset-2 focus-visible:outline-solid' : ''}`}
                onClick={(e) => onClick(e, s)}
              >
                <span className="font-mono text-[11.5px] font-medium tracking-[-0.02em] whitespace-nowrap tabular-nums max-sm:text-[13px]">
                  {times}
                </span>
              </button>
              {/* While copying, a click on the chip pastes, so there's nothing to remove */}
              {mode === 'edit' && (
                <button
                  aria-label={`Remove ${person.name}'s ${times} on ${dayLabel(date)}`}
                  title="Remove"
                  className="absolute inset-y-0 right-0 grid w-5 place-items-center rounded-chip text-[13px] leading-none text-ink-3 opacity-0 group-hover/chip:opacity-100 hover:text-crit-deep focus-visible:opacity-100 max-sm:hidden"
                  onClick={(e) => onRemove(s, e.currentTarget)}
                >
                  ×
                </button>
              )}
            </Chip>
          )
        })}
      </AnimatePresence>
      <button
        data-add
        aria-label={na ? `${add}. ${na}` : add}
        // While copying, what a click would paste matters more than why the day is N/A
        title={mode !== 'edit' ? add : (leave ?? (filled ? 'Add another shift' : (na ?? add)))}
        // On a phone it's first, so it fills the row left of the chips
        className={`group grid flex-1 place-items-center max-sm:order-first max-sm:justify-items-end ${inert ? '' : hover} ${filled ? 'min-h-4.5 rounded-chip' : ''}`}
        onClick={(e) => onClick(e)}
      >
        {/* A chip leaves no room for it, so a filled cell keeps just the tint */}
        {na && !filled && (
          <span
            aria-hidden
            className="col-start-1 row-start-1 font-mono text-[10.5px] font-medium tracking-[0.12em] text-ink-3 transition-opacity group-hover:opacity-0 group-focus-visible:opacity-0"
          >
            N/A
          </span>
        )}
        {leave ? (
          <span
            aria-hidden
            className="col-start-1 row-start-1 font-mono text-[11px] font-medium tracking-[0.14em] text-off"
          >
            LEAVE
          </span>
        ) : (
          !inert && <Plus small={filled} button={!filled && !na} times={mode === 'paste' ? copyTimes : undefined} />
        )}
      </button>
    </div>
  )
}

/** Dragging a chip, the same for every cell. */
type Drag = {
  /** Whether the pointer's over a cell the shift could land in, so letting go there keeps it */
  landing: boolean
  start: (shift: Shift) => void
  over: (e: MouseEvent | TouchEvent | PointerEvent) => void
  end: () => void
}

// The delay is the cell's, so a whole week comes or goes a day at a time
const chipMotion: Variants = {
  hidden: (delay: number) => ({ opacity: 0, scale: 0.85, transition: { delay } }),
  shown: (delay: number) => ({ opacity: 1, scale: 1, transition: { delay } }),
  // A shake as it comes to overlap another, new or not
  overlaps: (delay: number) => ({
    opacity: 1,
    scale: 1,
    x: [0, -3, 3, -2, 2, 0],
    transition: { delay, x: { delay, duration: 0.4 } },
  }),
}

/**
 * A shift's chip, which pops in and out and slides over to make room. It
 * drags by the mouse, lifted off the grid, and let go anywhere it can't land
 * it springs back. On a touch screen a finger on it still scrolls the grid.
 */
function Chip({
  ref,
  shift,
  overlaps,
  delay,
  drag,
  children,
}: {
  /** From AnimatePresence, to lift it out of the cell while it goes */
  ref?: React.Ref<HTMLDivElement>
  shift: Shift
  overlaps: boolean
  delay: number
  /** Only when it can be dragged */
  drag?: Drag
  children: React.ReactNode
}) {
  const controls = useDragControls()
  // Above the grid from picking it up until it's back in place
  const [lifted, setLifted] = useState(false)
  // Where the drag has it. Dropped in another cell, it fades where it was let
  // go; if the move's refused while it's fading, it's back in its own cell.
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const present = useIsPresent()
  useEffect(() => {
    if (!present) return
    x.set(0)
    y.set(0)
  }, [present, x, y])
  return (
    // The × sits over the chip rather than in it, as a button can't hold another
    <motion.div
      ref={ref}
      layout="position"
      custom={delay}
      variants={chipMotion}
      initial="hidden"
      animate={overlaps ? 'overlaps' : 'shown'}
      exit="hidden"
      drag={!!drag}
      dragControls={controls}
      dragListener={false}
      dragMomentum={false}
      dragSnapToOrigin={!drag?.landing}
      // Stiff enough to settle right back in place: Motion's own stops a couple of pixels short
      dragTransition={{ bounceStiffness: 600, bounceDamping: 40 }}
      whileDrag={{ scale: 1.06, boxShadow: '0 12px 32px rgba(0, 0, 0, 0.18)' }}
      onDragStart={() => {
        setLifted(true)
        drag?.start(shift)
      }}
      onDrag={(e) => drag?.over(e)}
      onDragEnd={() => drag?.end()}
      onDragTransitionEnd={() => setLifted(false)}
      // Lifted, it lets the pointer through to the cell it's over
      style={lifted ? { x, y, zIndex: 30, pointerEvents: 'none' } : { x, y }}
      className="group/chip relative rounded-chip select-none max-sm:self-center"
      onPointerDown={(e) => {
        if (drag && e.pointerType === 'mouse' && e.button === 0) controls.start(e)
      }}
    >
      {children}
    </motion.div>
  )
}

// On the wrapper's hover, so the chip stays lit with the pointer on its ×. An
// overlap outranks being unpublished: it's a problem, the other just news.
const chipColours = {
  usual: 'highlight group-hover/chip:border-accent',
  unpublished: 'badge-warn group-hover/chip:border-warn',
  overlaps: 'border-crit-line bg-crit-bg group-hover/chip:border-crit',
}

// An empty cell's + on a phone, which has no hover to show it
const plusButton =
  'max-sm:rounded-control max-sm:border max-sm:border-dashed max-sm:border-line-strong max-sm:px-3 max-sm:py-2.25 max-sm:text-[13px] max-sm:font-medium max-sm:text-ink-2 max-sm:opacity-100'

/** The + on hover, and while pasting the times that would go in. `button` shows it on a phone, as a button. */
function Plus({ small = false, button = false, times }: { small?: boolean; button?: boolean; times?: string }) {
  return (
    <span
      aria-hidden
      className={`col-start-1 row-start-1 leading-none text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 ${small ? 'text-[14px]' : 'text-[17px]'} ${button ? plusButton : ''}`}
    >
      +{times && <span className="ml-1 font-mono text-[11px] tracking-[-0.02em] tabular-nums">{times}</span>}
      {button && !times && <span className="sm:hidden"> Add shift</span>}
    </span>
  )
}

/** Stays in view at the foot of the window while copying, so the grid doesn't shift under the pointer. */
function CopyBar({ copying, error, onDone }: { copying: Copying; error?: string; onDone: () => void }) {
  const { shift, person } = copying
  return (
    <div
      role="status"
      className="fixed bottom-[calc(var(--bottom-bar)+16px)] left-1/2 z-40 flex w-max max-w-[calc(100%-32px)] -translate-x-1/2 items-center gap-3.5 rounded-card border border-line-strong bg-surface px-3.5 py-2.5 shadow-popover"
    >
      <div className="min-w-0">
        <div className="text-[13px] font-semibold">
          Copying {firstName(person.name)}&apos;s {dayName(shift.date)}{' '}
          <span className="font-mono font-medium tracking-[-0.02em]">{formatRange(shift.start, shift.end)}</span>
        </div>
        <div className={`mt-0.5 max-w-[52ch] text-[11.5px] leading-snug ${error ? 'text-crit-deep' : 'text-ink-3'}`}>
          {error ?? "Click cells to paste it in. Esc when you're done."}
        </div>
      </div>
      <button className="btn shrink-0" onClick={onDone}>
        Done
      </button>
    </div>
  )
}
