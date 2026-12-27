'use client'

import { useState } from 'react'
import { setPayRate } from '@/app/actions'
import type { Percent, RateDay } from '@/lib/roster/cost'
import { sectionRefusal } from './Page'
import { SaveOnBlur } from './SaveOnBlur'
import { UNREACHABLE } from './ShiftPopover'

/** The Saturday, Sunday and public holiday rates, each saved when you leave its box. */
export function PayRateFields({ saturday, sunday, holiday }: Record<RateDay, Percent>) {
  const [error, setError] = useState<string>()

  const save = (day: RateDay) => async (input: string) => {
    const { error } = await setPayRate(day, input).catch(() => ({ error: UNREACHABLE }))
    setError(error)
    return error
  }

  const box = (day: RateDay, label: string, rate: Percent) => (
    <label className="flex items-center gap-2.5 text-[13px]">
      {label}
      <SaveOnBlur
        className="field w-18.5 font-mono tabular-nums"
        inputMode="numeric"
        value={`${rate}%`}
        onSave={save(day)}
      />
    </label>
  )

  return (
    <>
      <div className="flex flex-wrap gap-x-7 gap-y-3">
        {box('saturday', 'Saturdays', saturday)}
        {box('sunday', 'Sundays', sunday)}
        {box('holiday', 'Public holidays', holiday)}
      </div>
      {error && (
        <p role="alert" className={sectionRefusal}>
          {error}
        </p>
      )}
    </>
  )
}
