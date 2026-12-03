import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globals: true,
  },
  // The repo tsconfig uses jsx: "preserve" (Next's compile step owns the JSX),
  // but vitest's esbuild transform needs the automatic runtime to render
  // .tsx components in tests without a React import.
  esbuild: { jsx: 'automatic' },
})
