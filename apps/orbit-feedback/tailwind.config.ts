import type { Config } from 'tailwindcss'

/**
 * Token vocabulary mirrors the root app: one ink, one surface, one accent,
 * and a 40rem reading column (OD-20 spec §2, "Design bar").
 */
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
