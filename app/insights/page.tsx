import type { Metadata } from 'next'
import Link from 'next/link'
import { DateRangePicker } from '@/components/DateRangePicker'
import { NoStaff } from '@/components/NoStaff'
import { PageHead } from '@/components/Page'
import { today } from '@/lib/clock'
import { hasStaff, insights, payRatesFor, shiftSpan } from '@/lib/db/queries'
import { NO_RATE, costFor, formatDollars, formatRate } from '@/lib/roster/cost'
import { dayLabel } from '@/lib/roster/dates'
import { formatCents, insightsBounds, insightsDates, insightsHref, payFor } from '@/lib/roster/insights'
import { firstName } from '@/lib/roster/staff'
import { formatRange, hoursIn } from '@/lib/roster/time'

// Reads the database, which Next can't see, so render on every request
export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Insights' }

type Props = { searchParams: Promise<{ [key in 'person' | 'from' | 'to']?: string | string[] }> }

// The payslip's cells: a column for the kind of day, then three of numbers
const num = 'pl-2 text-right whitespace-nowrap sm:pl-3.5'
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/**
 * What one person is paid between two dates, set out like a payslip. The URL
 * names both (`?person=3&from=2026-10-05&to=2026-10-11`), and without them
 * it's the first person on the roster, this week.
 */
export default async function InsightsPage({ searchParams }: Props) {
  const params = await searchParams
  const now = today()
  const bounds = insightsBounds(now, shiftSpan())
  const dates = insightsDates(params.from, params.to, now, bounds)
  const { people, person, shifts } = insights(dates, Number(params.person))

  if (!person) {
    return (
      <>
        <PageHead title="Insights" />
        <NoStaff everyoneInactive={hasStaff()} />
      </>
    )
  }

  const rates = payRatesFor(dates.from, dates.to)
  const { lines, minutes, total } = payFor(shifts, person.hourlyRate, rates)
  const dollars = (of: typeof shifts) => {
    const cost = costFor(person.id, of, person.hourlyRate, rates)
    return cost === null ? '—' : formatDollars(cost)
  }

  return (
    <div className="tabular-nums">
      <header className="relative isolate -mx-4 -mt-8 grid gap-5.5 px-4 pt-5 pb-6 text-white sm:px-8 sm:pt-7 sm:pb-7.5 [&_:focus-visible]:outline-accent-line">
        {/* The green, out to both edges of the window however wide the page is */}
        <div aria-hidden className="absolute inset-0 -z-10 bg-band shadow-[0_0_0_100vmax_var(--color-band)] [clip-path:inset(0_-100vmax)]" />
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3.5">
          <h1 className="text-[30px] leading-tight font-semibold tracking-[-0.02em]">Insights</h1>
          <DateRangePicker person={person.id} dates={dates} bounds={bounds} today={now} />
        </div>
        <nav aria-label="Whose pay" className="flex flex-wrap gap-x-4 sm:gap-x-6.5">
          {people.map((p) => (
            <Link
              key={p.id}
              href={insightsHref(p.id, dates)}
              scroll={false}
              title={p.name}
              aria-current={p.id === person.id ? 'true' : undefined}
              className={`flex min-h-11.5 items-center border-b-3 text-[19px] ${p.id === person.id ? 'border-white font-semibold' : 'border-transparent font-medium text-band-ink hover:text-white'}`}
            >
              {firstName(p.name)}
            </Link>
          ))}
        </nav>
        <div>
          <p className="text-[clamp(84px,11vw,146px)] leading-[0.95] font-semibold tracking-[-0.055em]">{dollars(shifts)}</p>
          <p className="mt-3.5 text-[17px] text-band-ink">
            {person.name}, {plural(hoursIn(minutes), 'hour')}
            {person.hourlyRate === null ? (
              <>
                .{' '}
                <Link href={`/staff?person=${person.id}`} className="underline underline-offset-2 hover:text-white">
                  {NO_RATE}
                </Link>
              </>
            ) : (
              ` at ${formatRate(person.hourlyRate)} an hour`
            )}
          </p>
        </div>
      </header>

      <div className="flex flex-wrap gap-x-16 gap-y-8 pt-7 sm:px-4">
        <section aria-labelledby="payslip" className="min-w-0 flex-[1_1_360px]">
          <table className="w-full border-collapse text-[15px]">
            <thead className="text-[13px] text-ink-2">
              <tr className="*:h-9.25 *:pb-2 *:align-bottom *:font-normal">
                <th scope="col" className="text-left">
                  <h2 id="payslip" className="text-[20px] leading-6 font-semibold sm:leading-7.25 tracking-[-0.01em] text-ink">
                    What makes it up
                  </h2>
                </th>
                <th scope="col" className={num}>Hours</th>
                <th scope="col" className={num}>Rate</th>
                <th scope="col" className={num}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr
                  key={l.label}
                  className={`*:h-13.5 *:border-b *:border-line last:*:border-b-2 last:*:border-band ${l.minutes ? '' : 'text-ink-2'}`}
                >
                  <th scope="row" className={`text-left whitespace-nowrap ${l.minutes ? 'font-semibold' : 'font-normal'}`}>
                    {l.label}
                  </th>
                  <td className={num}>{hoursIn(l.minutes)}</td>
                  <td className={num}>{l.rate === null ? '—' : formatCents(l.rate)}</td>
                  <td className={`${num} text-[16px] ${l.minutes ? 'font-semibold' : ''}`}>
                    {l.amount === null ? '—' : formatCents(l.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="text-[16px] font-semibold *:h-15.5">
                <th scope="row" className="text-left">Total</th>
                <td className={num}>{hoursIn(minutes)}</td>
                <td />
                <td className={`${num} text-[21px] tracking-[-0.02em] text-band`}>{total === null ? '—' : formatCents(total)}</td>
              </tr>
            </tfoot>
          </table>
        </section>
        <section aria-labelledby="shifts" className="min-w-0 flex-[2_1_460px]">
          <h2 id="shifts" className="mb-2 text-[20px] leading-7.25 font-semibold tracking-[-0.01em]">
            {shifts.length ? plural(shifts.length, 'shift') : 'No shifts'}
          </h2>
          <ul className="gap-x-9 [columns:2_280px]">
            {shifts.map((s) => (
              <li key={s.id} className="flex h-13.5 break-inside-avoid items-center gap-3 border-b border-line">
                <span className="w-21.5 flex-none text-[15px] font-semibold">{dayLabel(s.date)}</span>
                <span className="flex-1 text-ink-2">{formatRange(s.start, s.end)}</span>
                <span className="text-[16px] font-semibold">{dollars([s])}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <p className="mt-7 text-[12.5px] text-ink-2 sm:px-4">An estimate from the roster, before tax and super.</p>
    </div>
  )
}
