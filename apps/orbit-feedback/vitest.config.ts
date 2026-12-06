import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(fileURLToPath(new URL('.', import.meta.url))),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    globals: true,
  },
  esbuild: { jsx: 'automatic' },
})
