import Link from 'next/link'

/** In place of the grid or Insights while there's no one to show on it. */
export function NoStaff({ everyoneInactive }: { everyoneInactive: boolean }) {
  const staffPage = (
    <Link href="/staff" className="text-link text-[13px]">
      Staff page
    </Link>
  )
  return (
    <div className="rounded-card border border-line bg-surface px-5 py-8 text-center">
      {everyoneInactive ? (
        <>
          <p className="font-semibold">Everyone is inactive</p>
          <p className="mt-1 text-[13px] text-ink-2">
            Switch someone back on from the {staffPage}.
          </p>
        </>
      ) : (
        <>
          <p className="font-semibold">No one to roster yet</p>
          <p className="mt-1 text-[13px] text-ink-2">
            Add your team on the {staffPage}.
          </p>
        </>
      )}
    </div>
  )
}
