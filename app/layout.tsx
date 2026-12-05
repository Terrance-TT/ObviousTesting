import type { Metadata } from 'next'
import { Source_Serif_4 } from 'next/font/google'
import './globals.css'

// U04 (brief §7): evidence and quotations set in Source Serif 4 — the build's
// only new runtime dependency (the face ships through next/font, no package).
const sourceSerif = Source_Serif_4({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-serif',
})

export const metadata: Metadata = {
  title: 'Orbit — validation loop',
  description: 'Minimal validation loop for TRACE-style reasoning feedback. Research build; nothing in it is validated.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={sourceSerif.variable}>
      <body className="bg-surface text-ink min-h-screen antialiased">{children}</body>
    </html>
  )
}
