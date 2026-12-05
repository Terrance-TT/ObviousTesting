import type { Config } from 'tailwindcss'

/** Minimal token set from the spec: one ink, one surface, one accent, a spacing scale. */
export default {
  content: ['./app/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#1c1917',
        surface: '#fafaf9',
        accent: '#0f766e',
        // U04 (OD-13 S4): dark pine text for the walkthrough's hierarchy —
        // green-tinted per the brief's "dark pine", ≥4.5:1 on white and surface.
        pine: '#17332c',
        // Amber hints, promoting the ad hoc palette in app/analyze AutoRun
        // (border-amber-300 / bg-amber-50 / text-amber-900) to named tokens.
        hint: {
          border: '#fcd34d',
          surface: '#fffbeb',
          ink: '#78350f',
        },
      },
      fontFamily: {
        // Evidence and quotations set in Source Serif 4 (brief §7); the
        // variable is wired by next/font in app/layout.tsx.
        serif: ['var(--font-serif)', 'Georgia', 'serif'],
      },
      maxWidth: {
        content: '40rem',
      },
    },
  },
  plugins: [],
} satisfies Config
