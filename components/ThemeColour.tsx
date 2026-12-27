'use client'

import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { setThemeColour } from '@/app/actions'
import { DEFAULT_THEME_COLOUR, THEME_COLOURS } from '@/lib/roster/settings'
import { sectionRefusal } from './Page'
import { UNREACHABLE } from './ShiftPopover'

const swatch = 'size-8.5 rounded-full'
const ring = 'outline-2 outline-offset-2 outline-ink'

/**
 * The colour of the app: a few to pick from, or any other. The page takes it
 * on as you pick, and it's saved on a click, or as the browser's own picker
 * closes.
 */
export function ThemeColour({ saved }: { saved: string }) {
  const [colour, setColour] = useState(saved)
  const [error, setError] = useState<string>()
  const custom = useRef<HTMLInputElement>(null)
  const own = !THEME_COLOURS.some((c) => c.colour === colour)

  // As app/layout.tsx puts it there: none at all for the app's own green
  function show(colour: string) {
    setColour(colour)
    const { style } = document.documentElement
    if (colour === DEFAULT_THEME_COLOUR) style.removeProperty('--theme')
    else style.setProperty('--theme', colour)
  }

  async function save(colour: string) {
    show(colour)
    const { error } = await setThemeColour(colour).catch(() => ({ error: UNREACHABLE }))
    setError(error)
    if (error) show(saved)
  }

  // React's onChange is every colour on the way, so the one you settle on is the browser's own event
  const onSettled = useEffectEvent((colour: string) => save(colour))
  useEffect(() => {
    const box = custom.current!
    const settled = () => onSettled(box.value)
    box.addEventListener('change', settled)
    return () => box.removeEventListener('change', settled)
  }, [])

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {THEME_COLOURS.map((c) => (
          <button
            key={c.name}
            aria-label={c.name}
            title={c.name}
            aria-pressed={c.colour === colour}
            className={`${swatch} ${c.colour === colour ? ring : ''}`}
            style={{ backgroundColor: c.colour }}
            onClick={() => save(c.colour)}
          />
        ))}
        <label className="flex cursor-pointer items-center gap-2.5 text-[13px] sm:ml-2">
          {/* A colour wheel until you've picked one. The browser's own box is over it, unseen. */}
          <span
            className={`${swatch} relative has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent ${own ? ring : ''}`}
            style={{ background: own ? colour : 'conic-gradient(#e5484d, #e8b400, #3f9d50, #2f6bd8, #a5367c, #e5484d)' }}
          >
            <input
              ref={custom}
              type="color"
              value={colour}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
              onChange={(e) => show(e.target.value)}
            />
          </span>
          Your own
        </label>
      </div>
      {error && (
        <p role="alert" className={sectionRefusal}>
          {error}
        </p>
      )}
    </>
  )
}
