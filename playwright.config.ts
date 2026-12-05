import { defineConfig } from '@playwright/test'

/**
 * E2E for the full validation loop with the fixture adapter. The web server
 * runs the production build against a dedicated, reseeded E2E store so runs
 * never share state with other environments.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:3100',
    trace: 'retain-on-failure',
  },
  webServer: {
    // The demo student's data feeds the pattern-view E2E (OD-6 D5); it is
    // idempotent, and a fresh store here means it always runs exactly once.
    // ORBIT_INSPECTOR_KEY gates the researcher views (OD-10 D5) — e2e uses a
    // test passphrase and navigates with ?key= to pass the gate once.
    command: 'rm -f data/e2e.db && npm run seed:db && npm run demo:student && npx next start -p 3100',
    port: 3100,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      ...process.env,
      ORBIT_DB_PATH: 'data/e2e.db',
      ORBIT_DELETION_KEY: 'e2e-deletion-passphrase',
      ORBIT_INSPECTOR_KEY: 'e2e-inspector-passphrase',
      // OD-15 e2e: the test-only chaos adapter (hung-then-recovering provider)
      // and a fast patient schedule — the defaults are tuned for real 90s
      // provider hangs and would make the spec wait minutes.
      ORBIT_E2E_ANALYSIS_CHAOS_FAIL_DELAY_MS: '2500',
      ORBIT_PATIENT_MAX_ATTEMPTS: '2',
      ORBIT_PATIENT_BACKOFF_BASE_MS: '4000',
    },
  },
})
