/**
 * OD-15 e2e: the failed-run screen resumes automatic retries on its own and
 * the student never presses anything unless they want to.
 *
 * The chaos adapter (app/analysis/e2eChaos.ts, active only under the e2e
 * webServer's ORBIT_E2E_ANALYSIS_CHAOS_FAIL_DELAY_MS) makes a marked
 * reflection's first N provider calls hang for a short delay and then die
 * with the same timeout-abort message a real hung Kimi call produces at the
 * 90s ceiling — hung, then recovering.
 *
 * Covered here:
 *  - a failed run auto-resumes: pending state ("Retrying automatically"),
 *    an inline failure line that names the attempt number and each new
 *    failed run's id (the screen is never silently identical), then success
 *    navigating through to the run view — no interaction;
 *  - when the patient phase stops, "Retry now" takes over: pending state
 *    while in flight, disabled while retrying, inline failure line;
 *  - axe scans (wcag2a/wcag2aa, critical+serious) are clean on the new
 *    states.
 */
import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

const PAIR = 'PAIR-VOICE-STANCE-1'

interface ReleaseItem {
  itemId: string
  pairId: string
  key: string
}
const release = JSON.parse(readFileSync('releases/taxonomy-v1.1.0.json', 'utf8')) as {
  boundaryItems: ReleaseItem[]
}
const pairItems = release.boundaryItems.filter((i) => i.pairId === PAIR)
if (pairItems.length < 2) {
  throw new Error(`Release does not contain the pair ${PAIR}`)
}

function wrongLetter(item: ReleaseItem): string {
  return item.key === 'A' ? 'B' : 'A'
}

async function consentAs(page: Page, alias: string): Promise<void> {
  await page.goto('/')
  await page.getByTestId('begin-link').click()
  await expect(page.getByTestId('consent-form')).toBeVisible()
  await page.getByTestId('consent-alias').fill(alias)
  await page.getByTestId('age-18-plus').check()
  await page.getByTestId('consent-checkbox').check()
  await page.getByTestId('consent-submit').click()
  await expect(page).toHaveURL(/\/begin$/)
}

async function runBaseline(page: Page, pick: string): Promise<void> {
  await page.getByTestId(`start-${PAIR}`).click()
  await expect(page.getByTestId('question-card')).toBeVisible()
  await page.getByTestId(`option-${pick}`).check()
  await page.getByTestId('submit-answer').click()
  await expect(page.getByTestId('reflection-input')).toBeVisible()
}

async function axeScan(page: Page): Promise<void> {
  await page.mouse.move(0, 0)
  const analyze = () => new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  let scan = await analyze()
  const serious = (s: Awaited<ReturnType<typeof analyze>>) =>
    s.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
  if (serious(scan).some((v) => v.id === 'document-title')) {
    const liveTitle = await page.evaluate(() => document.querySelector('head > title')?.textContent ?? '')
    if (liveTitle.trim() !== '') scan = await analyze()
  }
  const failing = serious(scan)
  expect(failing, `axe at ${page.url()} — ${JSON.stringify(failing, null, 2)}`).toEqual([])
}

test.describe('failed-run auto-resume (OD-15)', () => {
  test('a failed run auto-resumes, shows pending and per-attempt failure lines, and lands on the run view', async ({ page }) => {
    await consentAs(page, 'E2E OD15 Auto Resume')
    await runBaseline(page, wrongLetter(pairItems[0]!))

    // [e2e-fail:2] — the initial AutoRun attempt and the first patient retry
    // hang and die at the ceiling; the second patient retry recovers.
    await page.getByTestId('reflection-textarea').fill('I fixed on the produce mention immediately. [e2e-fail:2]')
    await page.getByTestId('submit-reflection').click()

    // The hung provider aborts at the ceiling; the failed run is recorded and
    // the student is taken to its honest screen — which now resumes on its own.
    await expect(page.getByTestId('run-failure')).toBeVisible({ timeout: 30_000 })
    const failedRunUrl = new URL(page.url())
    const failedRunId = failedRunUrl.searchParams.get('run')
    expect(failedRunId).toBeTruthy()

    // Auto-resume is already working: the pending state announces the attempt.
    const pending = page.getByTestId('run-resume-pending')
    await expect(pending).toContainText('Retrying automatically')
    await expect(pending).toContainText(/attempt \d+/)
    // Announced politely, per the accessibility requirement.
    await expect(page.locator('[aria-live="polite"]')).toContainText('Retrying automatically')

    // First patient retry fails: the inline failure line names the attempt
    // and the NEW failed run's id — a visibly different screen.
    const failureLine = page.getByTestId('run-resume-failure')
    await expect(failureLine).toContainText('Attempt 1 did not finish (run ', { timeout: 15_000 })
    await expect(failureLine).toContainText('aborted due to timeout')
    const firstRetryText = await failureLine.innerText()
    expect(firstRetryText).not.toContain((failedRunId as string).slice(0, 8))

    // axe on the pending + failure-line state.
    await axeScan(page)

    // No student interaction: the next patient retry succeeds and the page
    // navigates through to the run's own view.
    await expect(page.getByTestId('analysis-summary')).toBeVisible({ timeout: 30_000 })
    const successUrl = new URL(page.url())
    const completeRunId = successUrl.searchParams.get('run')
    expect(completeRunId).toBeTruthy()
    expect(completeRunId).not.toBe(failedRunId)
  })

  test('when the patient phase stops, Retry Now recovers with pending and disabled states', async ({ page }) => {
    await consentAs(page, 'E2E OD15 Retry Now')
    await runBaseline(page, wrongLetter(pairItems[0]!))

    // [e2e-fail:3] — the initial attempt plus both patient retries fail
    // (e2e runs the patient phase with ORBIT_PATIENT_MAX_ATTEMPTS=2), the
    // recovery on the manual attempt succeeds.
    await page.getByTestId('reflection-textarea').fill('I only considered the first reason I wrote down. [e2e-fail:3]')
    await page.getByTestId('submit-reflection').click()

    await expect(page.getByTestId('run-failure')).toBeVisible({ timeout: 30_000 })
    const failureLine = page.getByTestId('run-resume-failure')
    await expect(failureLine).toContainText('Attempt 1 did not finish (run ', { timeout: 15_000 })
    const attemptOne = await failureLine.innerText()
    // The second patient retry fails too, and the line updates with a
    // different attempt number and a different run id.
    await expect(failureLine).toContainText('Attempt 2 did not finish (run ', { timeout: 15_000 })
    const attemptTwo = await failureLine.innerText()
    expect(attemptTwo).not.toBe(attemptOne)

    // The patient phase is spent: the stopped state says so honestly.
    await expect(page.getByTestId('run-resume-stopped')).toBeVisible({ timeout: 15_000 })
    await axeScan(page)

    // "Retry now": in flight it is disabled and names itself as the pending state.
    const retryNow = page.getByTestId('retry-now')
    await retryNow.click()
    await expect(retryNow).toBeDisabled()
    await expect(retryNow).toContainText('Retrying now…')

    // The manual attempt recovers, and the failure line records it if not.
    await expect(page.getByTestId('analysis-summary')).toBeVisible({ timeout: 30_000 })
  })
})
