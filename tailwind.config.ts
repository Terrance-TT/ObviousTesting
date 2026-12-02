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
      },
      maxWidth: {
        content: '40rem',
      },
    },
  },
  plugins: [],
} satisfies Config
