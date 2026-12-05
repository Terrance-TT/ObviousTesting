/**
 * OD-14 S3 E2E — the run-keyed walkthrough inside the main loop, at the
 * OD-13 a11y bar (W10):
 *  - the analysis handoff routes a breakdown run into the integrated
 *    walkthrough, which renders from the DERIVED config (real item, real
 *    reflection, "From your reflection analysis" — never the demo label);
 *  - axe scans (wcag2a/wcag2aa, critical+serious) are clean on the
 *    integrated walkthrough route — first step, open revision confirmation,
 *    and completion — and on the reduced feedback page in BOTH branches;
 *  - the shift step's graded choice is fully keyboard operable;
 *  - no horizontal overflow on a phone-sized viewport.
 *
 * The no-breakdown branch doubles as the reduced feedback page's axe scan:
 * the student skips the walkthrough and lands on the probe/continue gate.
 */
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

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
if (pairItems.length < 2 || !pairItems[0] || !pairItems[1]) {
  throw new Error(`Release does not contain the matched pair ${PAIR}`)
}
const baselineItem = pairItems[0]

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

async function reflect(page: Page, text: string): Promise<void> {
  await page.getByTestId('reflection-textarea').fill(text)
  await page.getByTestId('submit-reflection').click()
  await expect(page.getByTestId('analysis-summary')).toBeVisible({ timeout: 30_000 })
}

async function expectNoHorizontalOverflow(page: Page, viewportWidth: number): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow, `horizontal overflow at ${viewportWidth}px`).toBeLessThanOrEqual(1)
}

async function axeScan(page: Page): Promise<void> {
  // A click leaves the mouse wherever the clicked element was; the next
  // render can put a bg-accent button under it, whose hover:opacity-90
  // renders 4.48:1 — a hover artifact the OD-13 scans never exercised.
  // Scan the resting state, as the demo scans do.
  await page.mouse.move(0, 0)
  const analyze = () => new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  let scan = await analyze()
  // App-router hydration can commit the document head after the body paints;
  // a scan racing that moment reports a phantom document-title violation
  // even though the served <head> holds a non-empty title. If the page
  // provably has a title, rescan once and trust the settled DOM.
  const serious = (s: Awaited<ReturnType<typeof analyze>>) =>
    s.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
  if (serious(scan).some((v) => v.id === 'document-title')) {
    const liveTitle = await page.evaluate(() => document.querySelector('head > title')?.textContent ?? '')
    if (liveTitle.trim() !== '') scan = await analyze()
  }
  const failing = serious(scan)
  expect(
    failing,
    `axe at ${page.url()} (title: ${await page.title()}) — ${JSON.stringify(failing, null, 2)}`,
  ).toEqual([])
}

test.describe('the run-keyed walkthrough in the loop (OD-14)', () => {
  test('breakdown run: integrated walkthrough derives from the run, axe-clean, continues to the probe gate', async ({ page }) => {
    await consentAs(page, 'E2E OD-14 Walkthrough')
    await runBaseline(page, wrongLetter(baselineItem))
    await reflect(page, 'I picked B because of the produce line. I was unsure about the rest.')

    // The analysis handoff IS the walkthrough entry now (Decision 1): the
    // show-feedback action routes a breakdown run into the run-keyed session.
    await page.getByTestId('show-feedback').click()
    await expect(page).toHaveURL(/\/guided\/[^/]+$/)
    await expect(page.getByTestId('step-heading')).toContainText('Step 1')
    // Derived provenance, not the demo label (W09/Decision 3).
    await expect(page.getByTestId('guided-mode-label')).toContainText('From your reflection analysis')
    await expect(page.getByTestId('guided-mode-label')).not.toContainText('Demo')

    // The derived passage step renders the stored item and the real selection.
    await expect(page.getByTestId('step-passage')).toBeVisible()
    await expect(page.getByTestId('step-heading')).toContainText('Passage')

    // A11y: the integrated route's first step axe-scans clean, and the layout
    // holds on a phone-sized viewport (W10, A12).
    await axeScan(page)
    await page.setViewportSize({ width: 360, height: 740 })
    await expectNoHorizontalOverflow(page, 360)
    await page.setViewportSize({ width: 1280, height: 720 })

    // Step 1 → 2: answer the ready choice, feedback derives, continue.
    await page.getByTestId('option-ready').check()
    await page.getByTestId('submit-step').click()
    await expect(page.getByTestId('step-feedback')).toBeVisible()
    await page.getByTestId('continue-step').click()
    await expect(page.getByTestId('step-heading')).toContainText('Step 2')

    // Step 2 → 3: the acknowledgement step, then the REAL reflection read-only.
    await page.getByTestId('continue-step').click()
    await expect(page.getByTestId('step-heading')).toContainText('Step 3')
    await expect(page.getByTestId('run-reflection')).toContainText('Your reflection')
    await expect(page.getByTestId('run-reflection')).toContainText('I picked B because of the produce line.')
    await page.getByTestId('continue-step').click()

    // Step 4 shift: the graded choice, answered from the keyboard.
    await expect(page.getByTestId('step-heading')).toContainText('Step 4')
    await page.getByTestId('option-divergence').focus()
    await page.keyboard.press('Space')
    await expect(page.getByTestId('option-divergence')).toBeChecked()
    await page.getByTestId('submit-step').click()
    await expect(page.getByTestId('step-feedback')).toBeVisible()
    await page.getByTestId('continue-step').click()

    // Step 5 correction: the revision confirmation is a focus-trapped inline
    // dialog — focus enters it, and axe scans it open.
    await expect(page.getByTestId('step-heading')).toContainText('Step 5')
    await page.getByTestId('save-revision').click()
    await expect(page.getByTestId('revision-confirm')).toBeVisible()
    await expect(page.getByTestId('revision-confirm')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('confirm-revision')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByTestId('confirm-revision')).toBeFocused()
    await axeScan(page)

    await page.getByTestId('confirm-revision').click()
    await expect(page.getByTestId('completion-heading')).toBeVisible()
    await axeScan(page)

    // The loop path forward (Decision 1): completion continues to the run's
    // feedback gate — the probe branch for a breakdown run.
    await page.getByTestId('continue-to-feedback').click()
    await expect(page).toHaveURL(/\/feedback\//)
    await expect(page.getByTestId('probe-card')).toBeVisible()
    await axeScan(page)
  })

  test('no-breakdown run: straight to the reduced feedback gate, axe-clean (W06)', async ({ page }) => {
    await consentAs(page, 'E2E OD-14 No-Breakdown')
    await runBaseline(page, baselineItem.key)
    await reflect(page, 'The first option follows directly from the speaker’s claim.')
    await page.getByTestId('show-feedback').click()

    // Nothing broke — there is no coaching to fabricate, so no walkthrough.
    await expect(page).toHaveURL(/\/feedback\//)
    await expect(page.getByTestId('guided-run')).toHaveCount(0)
    await expect(page.getByTestId('continue-to-fresh')).toBeVisible()
    await axeScan(page)

    // The gate moves on to the fresh question of the pair.
    await page.getByTestId('continue-to-fresh').click()
    await expect(page).toHaveURL(new RegExp(`/attempt/.+`))
    await expect(page.getByTestId('question-card')).toBeVisible()
  })
})
