'use client'

import { useState } from 'react'
import { checkForUpdate, updateApp } from '@/app/actions'
import { useAsk } from './useAsk'

const NO_ANSWER = "The app didn't answer. Check it's still running, then try again."
const RESULT = {
  current: 'You have the latest version.',
  offline: "Couldn't reach GitHub. Check the internet connection, then try again.",
  edited: "This laptop has code changes of its own, so it can't update from here.",
}

/** Looks for a newer version on GitHub, and offers to update when there is one. */
export function CheckForUpdates() {
  const [dialog, ask] = useAsk()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  async function check() {
    setBusy(true)
    setStatus('Checking…')
    const result = await checkForUpdate().catch(() => null)
    setBusy(false)
    setStatus(result === 'newer' ? '' : result ? RESULT[result] : NO_ANSWER)
    if (result !== 'newer') return

    const yes = await ask({
      title: 'Update to the new version?',
      body: "It takes about a minute, and you can't use the roster until it's done. Your data is backed up first.",
      ok: 'Update',
      cancel: 'Later',
    })
    if (!yes) return

    setBusy(true) // and it stays set: this server is on its way out
    setStatus("Updating. The roster opens in a new window when it's done, so you can close this one.")
    const { error } = await updateApp().catch(() => ({ error: NO_ANSWER }))
    if (error) {
      setBusy(false)
      setStatus(error)
    }
  }

  return (
    <>
      <button
        className="btn disabled:cursor-default disabled:opacity-50 disabled:hover:border-line"
        disabled={busy}
        onClick={check}
      >
        Check for updates
      </button>
      <p role="status" className="mt-2.5 text-[12.5px] text-ink-2">
        {status}
      </p>
      {dialog}
    </>
  )
}
