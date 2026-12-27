import { describe, expect, it } from 'vitest'
import {
  DEFAULT_THEME_COLOUR,
  DEFAULT_TRADING_HOURS,
  THEME_COLOURS,
  openMinutes,
  parseThemeColour,
  placeOnScale,
  templateScale,
  tradingHoursError,
  tradingSummary,
  tradingWeek,
  unusualDays,
  type TradingDay,
} from './settings'

const day = (open: number, close: number): TradingDay => ({ open, close })
const everyDay = (open: number, close: number) => Array.from({ length: 7 }, () => day(open, close))

describe('parseThemeColour', () => {
  it('takes any colour in full, in either case', () => {
    expect(parseThemeColour('#2F6BD8')).toBe('#2f6bd8')
    expect(THEME_COLOURS.slice(1).map((c) => parseThemeColour(c.colour))).toEqual(THEME_COLOURS.slice(1).map((c) => c.colour))
  })

  it("is null for the app's own green, so it goes back to the usual palette", () => {
    expect(parseThemeColour(DEFAULT_THEME_COLOUR)).toBeNull()
    expect(parseThemeColour(DEFAULT_THEME_COLOUR.toUpperCase())).toBeNull()
  })

  it('refuses anything else, which would end up in the page as CSS', () => {
    for (const input of ['', 'red', '#fff', '2f6bd8', '#2f6bd8;color:red', '#2f6bdg', ' #2f6bd8']) {
      expect(parseThemeColour(input)).toBeUndefined()
    }
  })
})

describe('DEFAULT_TRADING_HOURS', () => {
  it('is 10:00–18:00, and to 21:00 on Thursday for shopping night', () => {
    expect(DEFAULT_TRADING_HOURS).toEqual([
      day(600, 1080),
      day(600, 1080),
      day(600, 1080),
      day(600, 1260),
      day(600, 1080),
      day(600, 1080),
      day(600, 1080),
    ])
  })
})

describe('tradingWeek', () => {
  it('lays the stored days out Monday first, whatever order they arrive in', () => {
    const rows = [6, 5, 4, 3, 2, 1, 0].map((weekday) => ({ weekday, open: 540 + weekday * 30, close: 1080 }))
    expect(tradingWeek(rows).map((d) => d.open)).toEqual([540, 570, 600, 630, 660, 690, 720])
  })

  it('fills any day with nothing stored from the defaults', () => {
    const week = tradingWeek([{ weekday: 6, open: 720, close: 1020 }])
    expect(week.slice(0, 6)).toEqual(DEFAULT_TRADING_HOURS.slice(0, 6))
    expect(week[6]).toEqual(day(720, 1020))
  })

  it('is all defaults on a database with no trading hours yet', () => {
    expect(tradingWeek([])).toEqual(DEFAULT_TRADING_HOURS)
  })

  it('hands back its own copy of a default, so changing it leaves the defaults alone', () => {
    tradingWeek([])[0].open = 0
    expect(DEFAULT_TRADING_HOURS[0].open).toBe(600)
  })
})

describe('tradingSummary', () => {
  it("reads like the mockup's footer for the usual week", () => {
    expect(tradingSummary(DEFAULT_TRADING_HOURS)).toBe('Open 10:00–18:00 · 21:00 Thu')
  })

  it('is one range when every day is the same', () => {
    expect(tradingSummary(everyDay(600, 1080))).toBe('Open 10:00–18:00')
  })

  it('shows the whole range for a day that closes early, so its closing time is not read as opening', () => {
    const week = everyDay(600, 1080)
    week[5] = day(600, 960)
    expect(tradingSummary(week)).toBe('Open 10:00–18:00 · 10:00–16:00 Sat')
  })

  it('shows the whole range for a day that opens at a different time', () => {
    const week = everyDay(600, 1080)
    week[6] = day(720, 1080)
    expect(tradingSummary(week)).toBe('Open 10:00–18:00 · 12:00–18:00 Sun')
  })

  it('names days with the same odd hours together, and lists the rest in weekday order', () => {
    const week = everyDay(600, 1080)
    week[5] = day(540, 1020)
    week[3] = day(600, 1260)
    week[4] = day(600, 1260)
    expect(tradingSummary(week)).toBe('Open 10:00–18:00 · 21:00 Thu, Fri · 09:00–17:00 Sat')
  })

  it("leads with the most common hours, not Monday's", () => {
    const week = everyDay(600, 1080)
    week[0] = day(660, 1080)
    expect(tradingSummary(week)).toBe('Open 10:00–18:00 · 11:00–18:00 Mon')
  })

  it('breaks a tie for most common with the earlier weekday, so the line never flips', () => {
    const week = [day(600, 1080), day(600, 1080), day(600, 1080), day(600, 1260), day(600, 1260), day(600, 1260), day(720, 1080)]
    expect(tradingSummary(week)).toBe('Open 10:00–18:00 · 21:00 Thu, Fri, Sat · 12:00–18:00 Sun')
  })
})

describe('tradingHoursError', () => {
  it('accepts a day that closes after it opens', () => {
    expect(tradingHoursError(600, 1080)).toBeNull()
    expect(tradingHoursError(600, 1440)).toBeNull()
  })

  it('refuses closing at or before opening', () => {
    expect(tradingHoursError(1080, 600)).toMatch(/close after it opens/)
    expect(tradingHoursError(600, 600)).toMatch(/close after it opens/)
  })

  it('refuses closing after midnight', () => {
    expect(tradingHoursError(600, 1470)).toMatch(/by midnight/)
  })

  it('refuses anything that is not a time of day', () => {
    expect(tradingHoursError(Number.NaN, 1080)).not.toBeNull()
    expect(tradingHoursError(600.5, 1080)).not.toBeNull()
    expect(tradingHoursError(-30, 1080)).not.toBeNull()
  })
})

describe('unusualDays', () => {
  it('marks no day when every day has the same hours', () => {
    expect(unusualDays(everyDay(600, 1080))).toEqual([false, false, false, false, false, false, false])
  })

  it("marks the one day whose hours aren't the usual ones", () => {
    expect(unusualDays(DEFAULT_TRADING_HOURS)).toEqual([false, false, false, true, false, false, false])
  })

  it('marks each day that differs, whatever way it differs', () => {
    const week = everyDay(600, 1080)
    week[0] = day(660, 1080) // opens late
    week[6] = day(600, 960) // closes early
    expect(unusualDays(week)).toEqual([true, false, false, false, false, false, true])
  })

  it('marks no day when no hours are the most common outright', () => {
    const week = [day(600, 1080), day(600, 1080), day(600, 1080), day(540, 1020), day(540, 1020), day(540, 1020), day(600, 1260)]
    expect(unusualDays(week)).toEqual([false, false, false, false, false, false, false])
  })
})

describe('openMinutes', () => {
  it('adds up every day the shop is open', () => {
    expect(openMinutes(DEFAULT_TRADING_HOURS)).toBe(59 * 60)
  })
})

describe('templateScale', () => {
  const t = (start: number, end: number) => ({ start, end })

  it('runs from the earliest opening to the latest close', () => {
    const scale = templateScale(DEFAULT_TRADING_HOURS, [t(600, 960)])
    expect([scale.start, scale.end]).toEqual([600, 1260])
  })

  it('widens to fit a template that starts before opening or ends after closing', () => {
    const scale = templateScale(DEFAULT_TRADING_HOURS, [t(480, 720), t(1200, 1320)])
    expect([scale.start, scale.end]).toEqual([480, 1320])
  })

  it('ticks both ends and the even hours between, clear of either end', () => {
    expect(templateScale(DEFAULT_TRADING_HOURS, []).ticks).toEqual([600, 720, 840, 960, 1080, 1260])
  })

  it('names the evening only Thursday is open', () => {
    expect(templateScale(DEFAULT_TRADING_HOURS, []).spans).toEqual([{ from: 1080, to: 1260, note: 'After 18:00: Thu only' }])
  })

  it('has nothing to hatch when every day keeps the same hours', () => {
    expect(templateScale(everyDay(600, 1080), [t(600, 1080)]).spans).toEqual([])
  })

  it('says which days are out when most are open, and when none are', () => {
    const week = everyDay(600, 1080)
    week[0] = day(660, 1080)
    expect(templateScale(week, [t(540, 960)]).spans).toEqual([
      { from: 540, to: 600, note: 'Before 10:00: closed every day' },
      { from: 600, to: 660, note: '10:00–11:00: every day but Mon' },
    ])
  })
})

describe('placeOnScale', () => {
  it("gives a template's offset and length as shares of the scale", () => {
    const scale = templateScale(DEFAULT_TRADING_HOURS, [])
    expect(placeOnScale(scale, 600, 960)).toEqual({ left: 0, width: (6 / 11) * 100 })
    expect(placeOnScale(scale, 1080, 1260)).toEqual({ left: (8 / 11) * 100, width: (3 / 11) * 100 })
  })
})
