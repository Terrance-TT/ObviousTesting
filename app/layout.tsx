import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Orbit — validation loop',
  description: 'Minimal validation loop for TRACE-style reasoning feedback. Research build; nothing in it is validated.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-surface text-ink min-h-screen antialiased">{children}</body>
    </html>
  )
}
