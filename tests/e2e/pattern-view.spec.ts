/**
 * E2E for the researcher's per-student pattern view (OD-6 D4), over the demo
 * student the webServer script creates by driving the real loop (OD-6 D5).
 * The demo is deterministic: one observed ERR type at count 2 (threshold 2),
 * both live CAUSE hypotheses at count 3, one supported probe, one eliminated,
 * one skipped.
 */
import { expect, test } from '@playwright/test'

// The researcher gate (OD-10 D5): e2e supplies the test passphrase from the
// same env the web server runs with. The pattern pages themselves are unchanged.
const INSPECTOR_KEY = process.env.ORBIT_INSPECTOR_KEY ?? 'e2e-inspector-passphrase'

test.describe('the pattern inspector (demo data)', () => {
  test('lists the demo student and renders both layers with counts, badges, evidence and probe rate', async ({ page }) => {
    await page.goto(`/inspector/patterns?key=${INSPECTOR_KEY}`)
    await expect(page.getByTestId('pattern-student-list')).toBeVisible()
    const demoLink = page.locator('[data-testid^="pattern-student-link-"]').first()
    await demoLink.click()
    await expect(page.getByTestId('pattern-probe-rate')).toContainText('3/3')

    // Observed ERR layer: the recurring type with its co-occurring causes elevated.
    await expect(page.getByTestId('err-pattern-cards').locator('[data-testid^="pattern-card-err-"]')).toHaveCount(1)
    const errCard = page.locator('[data-testid^="pattern-card-err-"]').first()
    await expect(errCard.getByTestId('pattern-signal')).toContainText('ERR-')
    await expect(errCard.getByTestId('pattern-count')).toContainText('2 recurrences')
    await expect(errCard.getByTestId('pattern-elevated-causes')).toContainText('observed co-occurrence')
    await expect(errCard.getByTestId('pattern-elevated-causes').getByTestId('provisional-badge').first()).toBeVisible()

    // Live CAUSE layer: provisional badges, decisions, practice recs, probe evidence.
    const causeCards = page.getByTestId('cause-pattern-cards').locator('[data-testid^="pattern-card-cause-"]')
    await expect(causeCards).toHaveCount(2)
    const firstCause = causeCards.first()
    await expect(firstCause.getByTestId('provisional-badge')).toBeVisible()
    await expect(firstCause.getByTestId('pattern-count')).toContainText('3 recurrences')
    await expect(firstCause.getByTestId('pattern-decisions')).toBeVisible()
    await expect(firstCause.getByTestId('pattern-practice')).toContainText('Next matched pair')
    await expect(firstCause.getByTestId('pattern-practice')).toContainText('co-occurrence')
    await expect(firstCause.getByTestId('pattern-probe-evidence')).toContainText('supported: 1')
    await expect(firstCause.getByTestId('pattern-probe-evidence')).toContainText('eliminated: 1')
    await expect(firstCause.getByTestId('pattern-probe-evidence')).toContainText('unresolved: 1')
    // Recurrence context: run links back into the run inspector, OP breakdown renders.
    await expect(firstCause.getByTestId('pattern-run-link')).toHaveCount(3)
    await expect(firstCause.getByTestId('pattern-op-breakdown')).toContainText('OP-')
  })

  test('a student below the threshold shows the empty state', async ({ page }) => {
    // One question, wrong pick: counts of 1 never cross the default threshold 2.
    await page.goto('/')
    await page.getByTestId('begin-link').click()
    await page.getByTestId('consent-alias').fill('E2E Pattern Empty')
    await page.getByTestId('age-18-plus').check()
    await page.getByTestId('consent-checkbox').check()
    await page.getByTestId('consent-submit').click()
    await page.getByTestId('start-PAIR-VOICE-STANCE-1').click()
    const options = page.locator('[data-testid^="option-"]')
    await options.first().check()
    await page.getByTestId('submit-answer').click()
    await page.getByTestId('reflection-textarea').fill('Just guessing between two options here.')
    await page.getByTestId('submit-reflection').click()
    await expect(page.getByTestId('analysis-summary')).toBeVisible({ timeout: 30_000 })

    await page.goto(`/inspector/patterns?key=${INSPECTOR_KEY}`)
    await page.getByRole('link', { name: /E2E Pattern Empty/ }).click()
    await expect(page.getByTestId('patterns-empty')).toBeVisible()
  })
})
