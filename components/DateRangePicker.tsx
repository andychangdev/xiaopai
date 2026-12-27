'use client'

import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useRouter } from 'next/navigation'
import {
  startTransition,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useOptimistic,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  DAY_NAMES,
  addDays,
  dayLabel,
  dayName,
  daysBetween,
  fullDate,
  mondayOf,
  monthStart,
  monthTitle,
  rangeTitle,
  shortDate,
  weekDates,
  weekNumber,
  type IsoDate,
} from '@/lib/roster/dates'
import { insightsHref, type DateRange } from '@/lib/roster/insights'

/** The dates being picked: from the first day pressed to wherever you are, whichever comes first. */
type Pick = DateRange & { anchor: IsoDate }

const pickFrom = (anchor: IsoDate, date: IsoDate): Pick =>
  anchor < date ? { anchor, from: anchor, to: date } : { anchor, from: date, to: anchor }

const button =
  'h-10 rounded-lg bg-white text-ink not-disabled:hover:bg-accent-bg disabled:cursor-default disabled:opacity-45'

/**
 * Insights' dates: ‹ and › move on by as many days as are showing, and the
 * dates between them open a calendar to pick others. Esc, a click anywhere
 * else or tabbing out closes it, and leaves the dates as they were.
 */
export function DateRangePicker({
  person,
  dates,
  bounds,
  today,
}: {
  person: number
  dates: DateRange
  bounds: DateRange
  today: IsoDate
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<Pick | null>(null)
  // What was asked for shows at once, rather than when the page comes back with the pay
  const [asked, setAsked] = useOptimistic(dates)
  const wrap = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)

  const { from, to } = pick ?? asked
  const days = daysBetween(from, to) + 1

  function close() {
    setOpen(false)
    setPick(null)
  }

  function go({ from, to }: DateRange) {
    close()
    startTransition(() => {
      setAsked({ from, to })
      router.push(insightsHref(person, { from, to }), { scroll: false })
    })
  }

  // A click anywhere else closes it
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  const step = (by: number) => ({ from: addDays(from, by), to: addDays(to, by) })

  return (
    <div
      ref={wrap}
      className="relative flex w-full gap-1.5 text-ink sm:w-auto"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        close()
        opener.current?.focus()
      }}
      // Tabbing out closes it. A blur to nowhere is a click, and those are the pointerdown's to close.
      onBlur={(e) => {
        if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close()
      }}
    >
      <button
        aria-label="Earlier"
        className={`${button} w-10 flex-none text-[18px]`}
        disabled={step(-days).from < bounds.from}
        onClick={() => go(step(-days))}
      >
        ‹
      </button>
      <button
        ref={opener}
        aria-label={`Dates: ${rangeTitle(from, to)}`}
        aria-expanded={open}
        className={`${button} flex min-w-0 flex-1 items-center justify-between gap-3 px-3 text-[16px] font-semibold tracking-[-0.01em] whitespace-nowrap sm:min-w-54 sm:px-3.5`}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {rangeTitle(from, to)}
        <svg aria-hidden width="12" height="8" viewBox="0 0 12 8" className={`flex-none transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="M1.5 1.5 6 6l4.5-4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        aria-label="Later"
        className={`${button} w-10 flex-none text-[18px]`}
        disabled={step(days).to > bounds.to}
        onClick={() => go(step(days))}
      >
        ›
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Pick dates"
            initial={{ opacity: 0, scale: 0.96, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -4, transition: { duration: 0.12 } }}
            className="absolute inset-x-0 top-full z-30 mt-2 origin-top rounded-card border border-line-strong bg-surface p-3 shadow-popover select-none sm:left-auto sm:w-84 sm:origin-top-right [&_:focus-visible]:outline-accent"
          >
            <Calendar range={{ from, to }} pick={pick} onPick={setPick} onDone={go} bounds={bounds} today={today} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Pixels: a week's row, and how near the top or bottom edge a drag starts the months rolling. */
const ROW = 36
const EDGE = 14

/**
 * Every month there is in one long scroll, six weeks of it showing. Drag from
 * the first day to the last, or press one then the other. The arrow keys move
 * from day to day, and a week's number picks the whole week.
 */
function Calendar({
  range,
  pick,
  onPick,
  onDone,
  bounds,
  today,
}: {
  range: DateRange
  pick: Pick | null
  onPick: (pick: Pick) => void
  onDone: (range: DateRange) => void
  bounds: DateRange
  today: IsoDate
}) {
  const still = useReducedMotion()
  const box = useRef<HTMLDivElement>(null)
  const [month, setMonth] = useState(monthStart(range.to))
  // Where the month arrows are scrolling to, so the heading doesn't count through the months on the way
  const aim = useRef<number | null>(null)
  const [dragging, setDragging] = useState(false)
  // How the press began: with a mouse, where it is now, and whether it's the second of two
  const press = useRef({ mouse: false, x: 0, y: 0, second: false })

  const top = mondayOf(bounds.from)
  const weeks = Array.from({ length: Math.floor(daysBetween(top, bounds.to) / 7) + 1 }, (_, i) => addDays(top, i * 7))
  const topOf = (month: IsoDate) => (daysBetween(top, mondayOf(month)) / 7) * ROW
  const within = (date: IsoDate) => bounds.from <= date && date <= bounds.to
  const dayAt = (date: IsoDate) => box.current!.querySelector<HTMLElement>(`[data-date="${date}"]`)

  // Opens on the month the dates end in, on their last day, so the arrow keys go from there
  useLayoutEffect(() => {
    box.current!.scrollTop = topOf(month)
    dayAt(range.to)?.focus({ preventScroll: true })
  }, [])

  function turnTo(month: IsoDate) {
    const el = box.current!
    setMonth(month)
    aim.current = Math.min(topOf(month), el.scrollHeight - el.clientHeight)
    el.scrollTo({ top: aim.current, behavior: still ? 'auto' : 'smooth' })
  }

  // The heading names the month in the middle
  function onScroll() {
    const el = box.current!
    if (aim.current !== null) {
      if (Math.abs(el.scrollTop - aim.current) < 2) aim.current = null
      return
    }
    const middle = Math.round((el.scrollTop + el.clientHeight / 2) / ROW - 0.5)
    const thursday = addDays(top, middle * 7 + 3)
    setMonth(monthStart(thursday < bounds.from ? bounds.from : thursday > bounds.to ? bounds.to : thursday))
  }

  function onPress(date: IsoDate, e: ReactPointerEvent) {
    aim.current = null
    const mouse = e.pointerType === 'mouse'
    press.current = { mouse, x: e.clientX, y: e.clientY, second: pick !== null }
    // A finger scrolls instead, and picks with two taps
    if (!mouse || e.button) return
    onPick(pickFrom(pick?.anchor ?? date, date))
    setDragging(true)
  }

  const onMove = useEffectEvent((e: PointerEvent) => {
    press.current.x = e.clientX
    press.current.y = e.clientY
  })

  // Let go on the day it began and you've picked the first day, with the last still to press
  const onLetGo = useEffectEvent(() => {
    setDragging(false)
    if (pick && (press.current.second || pick.from !== pick.to)) onDone(pick)
  })

  // Held near the top or bottom edge, the months roll on and the dates with them
  const onRoll = useEffectEvent(() => {
    const el = box.current!
    const { left, right, top, bottom } = el.getBoundingClientRect()
    const { x, y } = press.current
    const by = y < top + EDGE ? -3 : y > bottom - EDGE ? 3 : 0
    if (!by || !pick) return
    el.scrollTop += by
    const under = document.elementFromPoint(
      Math.max(left + 45, Math.min(right - 12, x)),
      Math.max(top + 8, Math.min(bottom - 8, y)),
    )
    const date = under?.closest<HTMLElement>('[data-date]')?.dataset.date
    if (date && within(date)) onPick(pickFrom(pick.anchor, date))
  })

  useEffect(() => {
    if (!dragging) return
    const move = (e: PointerEvent) => onMove(e)
    const letGo = () => onLetGo()
    const rolling = setInterval(() => onRoll(), 16)
    addEventListener('pointermove', move)
    addEventListener('pointerup', letGo)
    return () => {
      clearInterval(rolling)
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', letGo)
    }
  }, [dragging])

  // A tap or the Enter key: the first day, then the last
  function onTap(date: IsoDate) {
    if (pick) onDone(pickFrom(pick.anchor, date))
    else onPick(pickFrom(date, date))
  }

  function onKey(date: IsoDate, e: KeyboardEvent) {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
    if (!by) return
    e.preventDefault() // rather than scroll
    aim.current = null
    const to = addDays(date, by)
    if (within(to)) dayAt(to)!.focus()
  }

  const turn = (label: string, to: IsoDate, off: boolean, arrow: string) => (
    <button
      aria-label={label}
      disabled={off}
      className="size-8.5 rounded-control border border-line text-[18px] leading-none not-disabled:hover:border-line-strong disabled:cursor-default disabled:opacity-45"
      onClick={() => turnTo(to)}
    >
      {arrow}
    </button>
  )

  return (
    <>
      <div className="mb-1.5 flex items-center justify-between">
        {turn('Month before', monthStart(month, -1), month <= bounds.from, '‹')}
        <strong aria-live="polite" className="text-[16px] font-semibold">
          {monthTitle(month)}
        </strong>
        {turn('Month after', monthStart(month, 1), monthStart(month, 1) > bounds.to, '›')}
      </div>
      <div aria-hidden className={`${week} border-b border-line pt-1 pb-1.5 text-center text-[11.5px] font-semibold text-ink-2`}>
        <span>Wk</span>
        {DAY_NAMES.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <div
        ref={box}
        className="relative h-54 overflow-y-auto overscroll-contain [scrollbar-width:none]"
        onScroll={onScroll}
        onWheel={() => (aim.current = null)}
        onTouchStart={() => (aim.current = null)}
      >
        {weeks.map((monday) => (
          <div key={monday} className={week}>
            <button
              tabIndex={-1}
              title="Pick this whole week"
              aria-label={`Whole week from ${dayLabel(monday)}`}
              className="h-9 border-r border-line text-[12px] text-ink-2 hover:text-accent-deep hover:underline"
              onClick={() => {
                const sunday = addDays(monday, 6)
                onDone({ from: monday < bounds.from ? bounds.from : monday, to: sunday > bounds.to ? bounds.to : sunday })
              }}
            >
              {weekNumber(monday)}
            </button>
            {weekDates(monday).map((date) => (
              <button
                key={date}
                data-date={date}
                tabIndex={date === range.to ? 0 : -1}
                disabled={!within(date)}
                aria-label={`${dayName(date)} ${fullDate(date)}`}
                aria-pressed={range.from <= date && date <= range.to}
                aria-current={date === today ? 'date' : undefined}
                className={dayLook(date, range, month, today)}
                onPointerDown={(e) => onPress(date, e)}
                onPointerEnter={() => dragging && pick && onPick(pickFrom(pick.anchor, date))}
                // A mouse has already picked it, on the way down
                onClick={(e) => (e.detail && press.current.mouse ? undefined : onTap(date))}
                onKeyDown={(e) => onKey(date, e)}
              >
                {date.endsWith('-01') ? shortDate(date) : Number(date.slice(8))}
              </button>
            ))}
          </div>
        ))}
      </div>
      <p className="border-t border-line pt-2.25 text-[12px] leading-snug text-ink-2">
        {pick ? 'Now press the last day.' : 'Scroll for more months. Drag, or press two days.'}
      </p>
    </>
  )
}

const week = 'grid grid-cols-[32px_repeat(7,minmax(0,1fr))]'

/** A day in the calendar: one long highlight across the picked ones, and today underlined. */
function dayLook(date: IsoDate, { from, to }: DateRange, month: IsoDate, today: IsoDate): string {
  const first = date.endsWith('-01') ? 'text-[12.5px] font-semibold tracking-[-0.02em] whitespace-nowrap' : 'text-[14px]'
  const now = date === today ? 'shadow-[inset_0_-2px_0_var(--color-accent)]' : ''
  const base = `my-0.5 h-8 ${first} ${now}`
  if (date < from || date > to) {
    const colour = monthStart(date) === month ? '' : 'text-ink-2'
    return `${base} ${colour} not-disabled:hover:rounded-chip not-disabled:hover:bg-surface-2 disabled:cursor-default disabled:opacity-35`
  }
  const ends = `${date === from ? 'rounded-l-chip border-l font-semibold' : ''} ${date === to ? 'rounded-r-chip border-r font-semibold' : ''}`
  return `${base} border-y border-accent-line bg-accent-bg font-medium text-accent-deep ${ends}`
}
