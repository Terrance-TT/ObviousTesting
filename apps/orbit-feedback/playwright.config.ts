import { defineConfig } from '@playwright/test'

/**
 * E2E for the orbit-feedback app (OD-20). The app is stateless and
 * client-side, so the web server just builds and serves it on its own
 * port — it never touches the root app's 3100 server or its E2E store.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:3200',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run build && npx next start -p 3200',
    port: 3200,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
})
