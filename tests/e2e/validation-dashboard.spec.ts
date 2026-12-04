/**
 * E2E for the researcher validation dashboard (OD-10 Deliverable 2): gated
 * like every /inspector/* page, and rendering the cohort rollup plus
 * per-student evidence over the demo student's data. The demo is
 * deterministic (one observed ERR type at count 2, two live CAUSE hypotheses
 * at count 3 — threshold 2), so the cohort table must show at least those
 * three pattern families.
 */
import { expect, test } from '@playwright/test'

const INSPECTOR_KEY = process.env.ORBIT_INSPECTOR_KEY ?? 'e2e-inspector-passphrase'

test.describe('the validation dashboard', () => {
  test('is gated like every inspector page', async ({ request }) => {
    const blocked = await request.get('/inspector/validation')
    expect(blocked.status()).toBe(401)
    expect(await blocked.text()).toContain('Researcher area')

    const wrongKey = await request.get('/inspector/validation?key=not-the-passphrase')
    expect(wrongKey.status()).toBe(401)
  })

  test('renders the cohort rollup and per-student evidence with the passphrase', async ({ page }) => {
    await page.goto(`/inspector/validation?key=${INSPECTOR_KEY}`)
    await expect(page).toHaveURL(/\/inspector\/validation$/)

    await expect(page.getByTestId('cohort-rollup')).toBeVisible()
    const cohortRows = page.locator('[data-testid^="cohort-row-"]')
    await expect(cohortRows.first()).toContainText(/CAUSE-|ERR-/)

    const students = page.locator('[data-testid^="validation-student-"]')
    await expect(students.first()).toBeVisible()
    await expect(students.first().getByTestId('student-evidence')).toContainText('complete analyses')

    // Some student crossed the threshold (the demo data always has), so the
    // recurrence line — first support, most recent, span, gaps — renders.
    const recurrence = page.locator('[data-testid="pattern-recurrence"]').first()
    await expect(recurrence).toContainText('First support')
    await expect(recurrence).toContainText('gaps')
  })

  test('the run inspector links to the dashboard and the gate remembers the browser', async ({ page }) => {
    await page.goto(`/inspector?key=${INSPECTOR_KEY}`)
    await expect(page).toHaveURL(/\/inspector$/)
    await page.getByTestId('validation-dashboard-link').click()
    await expect(page).toHaveURL(/\/inspector\/validation$/)
    await expect(page.getByTestId('validation-students')).toBeVisible()
  })
})
