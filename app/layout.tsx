import type { Metadata, Viewport } from 'next'
import type { CSSProperties } from 'react'
import { Archivo, IBM_Plex_Mono } from 'next/font/google'
import { MotionSettings } from '@/components/MotionSettings'
import { Sidebar } from '@/components/Sidebar'
import { businessName, themeColour } from '@/lib/db/queries'
import { initialOf } from '@/lib/roster/staff'
import './globals.css'

const archivo = Archivo({ subsets: ['latin'], variable: '--font-archivo' })
const plexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-plex-mono',
})

// The sidebar and the tab title name the business, which is in the database,
// so every page renders on request
export const dynamic = 'force-dynamic'

// Cover, so the phone's bottom bar can sit clear of the home indicator
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' }

export function generateMetadata(): Metadata {
  const app = `${businessName()} Roster`
  return { title: { default: app, template: `%s · ${app}` } }
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const name = businessName()
  const colour = themeColour()
  return (
    <html
      lang="en-AU"
      className={`${archivo.variable} ${plexMono.variable}`}
      // globals.css works the rest of the palette out from it
      style={colour ? ({ '--theme': colour } as CSSProperties) : undefined}
    >
      <body>
        <MotionSettings>
          <div className="sm:grid sm:grid-cols-[72px_minmax(0,1fr)]">
            <Sidebar businessName={name} initial={initialOf(name)} />
            <main className="mx-auto w-full max-w-400 p-4 pt-8 pb-[calc(var(--bottom-bar)+16px)]">{children}</main>
          </div>
        </MotionSettings>
      </body>
    </html>
  )
}
