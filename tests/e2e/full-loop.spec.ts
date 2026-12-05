/**
 * E2E over the full validation loop with the fixture adapter. The fixture is
 * keyed on correctness: a wrong pick leaves two live hypotheses with different
 * next actions (probe shows); a correct pick leaves one (no probe). Each test
 * creates its own consented user, so tests stay independent.
 *
 * The release file is read directly by the tests — only to learn the item keys
 * (which option is correct) and the passage text; the app itself reads the
 * same release, so this does not smuggle workbook data into the app.
 *
 * OD-14: the post-analysis handoff routes a breakdown run into the run-keyed
 * walkthrough, whose delivery step shows the composed feedback text verbatim —
 * the verbatim-equality anchor. The reduced feedback page is the probe/handoff
 * gate; a no-breakdown run skips the walkthrough entirely.
 */
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const PAIR = 'PAIR-VOICE-STANCE-1'
// W01: a second seeded pair — the walkthrough every question gets, not a
// PAIR-VOICE-STANCE-1 (and never a demo-B23) special case.
const SECOND_PAIR = 'PAIR-MECHANISM-RELATION-1'

interface ReleaseItem {
  itemId: string
  pairId: string
  key: string
  stimulus: string
}
const release = JSON.parse(readFileSync('releases/taxonomy-v1.1.0.json', 'utf8')) as {
  boundaryItems: ReleaseItem[]
}
function pairOf(pairId: string): [ReleaseItem, ReleaseItem] {
  const pairItems = release.boundaryItems.filter((i) => i.pairId === pairId)
  if (pairItems.length < 2 || !pairItems[0] || !pairItems[1]) {
    throw new Error(`Release does not contain the matched pair ${pairId}`)
  }
  return [pairItems[0], pairItems[1]]
}
const [baselineItem, freshItem] = pairOf(PAIR)
const [secondBaselineItem] = pairOf(SECOND_PAIR)

function wrongLetter(item: ReleaseItem): string {
  return item.key === 'A' ? 'B' : 'A'
}

// Keys come from the release; wrongness is any non-key letter.
const BASELINE_KEY = baselineItem.key
const FRESH_KEY = freshItem.key

// The researcher gate (OD-10 D5): the e2e passphrase comes from the same env
// the web server is started with; supplying it once sets the remember cookie.
const INSPECTOR_KEY = process.env.ORBIT_INSPECTOR_KEY ?? 'e2e-inspector-passphrase'

async function openInspector(page: Page, path: string): Promise<void> {
  const separator = path.includes('?') ? '&' : '?'
  await page.goto(`${path}${separator}key=${INSPECTOR_KEY}`)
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

async function runBaseline(page: Page, pairId: string, pick: string): Promise<void> {
  await page.getByTestId(`start-${pairId}`).click()
  await expect(page.getByTestId('question-card')).toBeVisible()
  await page.getByTestId(`option-${pick}`).check()
  await page.getByTestId('submit-answer').click()
  await expect(page.getByTestId('reflection-input')).toBeVisible()
}

async function reflect(page: Page, text: string): Promise<string> {
  await page.getByTestId('reflection-textarea').fill(text)
  await page.getByTestId('submit-reflection').click()
  // Auto-run mints the run and swaps the URL to the run's own view.
  await expect(page.getByTestId('analysis-summary')).toBeVisible({ timeout: 30_000 })
  const url = new URL(page.url())
  const runId = url.searchParams.get('run')
  expect(runId).toBeTruthy()
  return runId as string
}

/**
 * Walks the run-keyed walkthrough end to end after the analysis handoff.
 * Returns the delivery step's composed feedback text, verbatim — the string
 * feedback_shown stores (W04).
 */
async function completeWalkthrough(page: Page): Promise<string> {
  await expect(page).toHaveURL(/\/guided\/[^/]+$/)
  await expect(page.getByTestId('step-heading')).toContainText('Step 1')
  await page.getByTestId('option-ready').check()
  await page.getByTestId('submit-step').click()
  await expect(page.getByTestId('step-feedback')).toBeVisible()
  await page.getByTestId('continue-step').click()

  await expect(page.getByTestId('step-heading')).toContainText('Step 2')
  await page.getByTestId('continue-step').click()
  await expect(page.getByTestId('step-heading')).toContainText('Step 3')
  // The student's own reflection, read-only — the run-keyed block, never the
  // demo fixture (the demo path renders demo-reflection instead).
  await expect(page.getByTestId('run-reflection')).toBeVisible()
  await page.getByTestId('continue-step').click()

  await expect(page.getByTestId('step-heading')).toContainText('Step 4')
  await page.getByTestId('option-divergence').check()
  await page.getByTestId('submit-step').click()
  await expect(page.getByTestId('step-feedback')).toBeVisible()
  await page.getByTestId('continue-step').click()

  // Step 5 is the delivery step: the composed feedback text, in full (W04).
  await expect(page.getByTestId('step-heading')).toContainText('Step 5')
  await expect(page.getByTestId('delivery-summary')).toBeVisible()
  const feedbackAsShown = await page.getByTestId('delivery-summary-text').innerText()

  await page.getByTestId('save-revision').click()
  await expect(page.getByTestId('revision-confirm')).toBeVisible()
  await page.getByTestId('confirm-revision').click()
  await expect(page.getByTestId('completion-heading')).toBeVisible()

  // The loop path forward (Decision 1): completion continues to the run's
  // feedback gate.
  await page.getByTestId('continue-to-feedback').click()
  await expect(page).toHaveURL(/\/feedback\//)
  return feedbackAsShown
}

test.describe('the full validation loop (fixture adapter)', () => {
  test('wrong baseline → walkthrough → probe branch → outcome stored → inspector matches', async ({ page }) => {
    await consentAs(page, 'E2E Probe Loop')
    await runBaseline(page, PAIR, wrongLetter(baselineItem))
    const runId = await reflect(page, 'I picked B because of the produce line. I was unsure about the rest.')

    // Analysis view: provisional, versions visible.
    await expect(page.getByTestId('provisional-badge').first()).toBeVisible()
    await expect(page.getByTestId('analysis-versions')).toContainText('fixture-deterministic-v1')

    // OD-14: the show-feedback handoff IS the walkthrough entry (Decision 1) —
    // derived provenance, never the demo label.
    await page.getByTestId('show-feedback').click()
    await expect(page.getByTestId('guided-mode-label')).toContainText('From your reflection analysis')
    await expect(page.getByTestId('guided-mode-label')).not.toContainText('Demo')

    // The item reference lives in the walkthrough's original-question dialog
    // (OD-12's collapsed context, re-homed with the feedback experience).
    await page.getByTestId('original-question-button').click()
    const dialogPanel = page.getByTestId('dialog-panel')
    await expect(dialogPanel.getByTestId('question-stimulus')).toBeVisible()
    await expect(dialogPanel.locator('[data-testid^="dialog-option-"][data-selected]')).toHaveCount(1)
    await expect(dialogPanel.locator('[data-testid^="dialog-option-"][data-selected]')).toContainText('Inferred from your reflection')
    await page.getByTestId('dialog-close').click()

    const feedbackAsShown = await completeWalkthrough(page)

    // Two live hypotheses with different next actions → the probe still shows
    // after the walkthrough (W05).
    await expect(page.getByTestId('probe-card')).toBeVisible()
    const probeQuestion = await page.getByTestId('probe-question').innerText()
    expect(probeQuestion).not.toMatch(/\[[a-z]/) // slots are filled, never raw
    // OD-7: no student support choice — the fieldset is gone; the app judges
    // which targeted hypothesis the response supports. The response text is a
    // fixture judgment input: "direction" deterministically names the
    // unstable-direction cause.
    await expect(page.getByTestId('probe-support-fieldset')).toHaveCount(0)
    await page.getByTestId('probe-response').fill('I thought both speakers agreed on the produce part, but I had the direction of the relationship backwards.')
    await page.getByTestId('probe-response-submit').click()

    // Fresh item: the pair partner, same pair_id.
    await page.getByTestId('start-fresh').click()
    await expect(page.getByTestId('question-card')).toBeVisible()
    await page.getByTestId(`option-${FRESH_KEY}`).check()
    await page.getByTestId('submit-answer').click()
    await expect(page.getByTestId('outcome-summary')).toBeVisible()
    await expect(page.getByTestId('outcome-pair')).toContainText(PAIR)
    await expect(page.getByTestId('baseline-result')).toContainText('Not correct')
    await expect(page.getByTestId('fresh-result')).toContainText('Correct')
    await expect(page.getByTestId('outcome-disclaimer')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/outcome/.+`))

    // The inspector shows the same facts the student saw.
    await openInspector(page, `/inspector/${runId}`)
    await expect(page.getByTestId('inspector-model')).toContainText('fixture-deterministic-v1')
    await expect(page.getByTestId('inspector-prompt')).toContainText('fixture-1.1.0')
    await expect(page.getByTestId('inspector-release')).toContainText('1.1.0')
    await expect(page.getByTestId('inspector-evidence')).toBeVisible()
    const probeTurn = page.getByTestId('probe-turn')
    await expect(probeTurn).toContainText('I had the direction of the relationship backwards.')
    await expect(probeTurn).toContainText(probeQuestion)
    await expect(page.getByTestId('probe-turn-support')).toContainText('CAUSE-')
    // W07: the run's walkthrough link, with its policy version, on the record.
    await expect(page.getByTestId('inspector-guided-session')).toContainText('OD14-1.0')
    // The inspector's stored text is exactly what the student was shown on the
    // walkthrough's delivery step (W04, re-anchored).
    await expect(page.getByTestId('inspector-feedback-text')).toHaveText(feedbackAsShown)
  })

  test('probe can be skipped after the walkthrough; the skip is recorded and the loop continues', async ({ page }) => {
    await consentAs(page, 'E2E Skipper')
    await runBaseline(page, PAIR, wrongLetter(baselineItem))
    const runId = await reflect(page, 'Honestly I just guessed quickly here. The second option looked fine to me.')

    await page.getByTestId('show-feedback').click()
    await completeWalkthrough(page)
    await expect(page.getByTestId('probe-card')).toBeVisible()
    await page.getByTestId('probe-skip').click()

    await page.getByTestId('start-fresh').click()
    await page.getByTestId(`option-${FRESH_KEY}`).check()
    await page.getByTestId('submit-answer').click()
    await expect(page.getByTestId('outcome-summary')).toBeVisible()

    await openInspector(page, `/inspector/${runId}`)
    const probeTurn = page.getByTestId('probe-turn')
    // The skip is its own recorded state — the question is quoted (by design,
    // it slot-fills from the reflection), but no response text is stored.
    await expect(probeTurn).toContainText('A: (skipped)')
  })

  test('correct baseline → no walkthrough, no probe → straight to the fresh item (W06)', async ({ page }) => {
    await consentAs(page, 'E2E Nailed It')
    await runBaseline(page, PAIR, BASELINE_KEY)
    const runId = await reflect(page, 'The first speaker claims produce access; the second agrees but credits exercise.')

    await page.getByTestId('show-feedback').click()
    // Nothing broke — there is no coaching to fabricate, so no walkthrough.
    await expect(page).toHaveURL(/\/feedback\//)
    await expect(page.getByTestId('guided-run')).toHaveCount(0)
    await expect(page.getByTestId('probe-card')).toHaveCount(0) // one live hypothesis: no probe
    // The no-probe branch goes straight into the fresh attempt — no interstitial.
    await page.getByTestId('continue-to-fresh').click()
    await expect(page.getByTestId('question-card')).toBeVisible()
    await expect(page.getByTestId('question-stem')).toBeVisible()

    await page.getByTestId(`option-${wrongLetter(freshItem)}`).check()
    await page.getByTestId('submit-answer').click()
    await expect(page.getByTestId('outcome-summary')).toBeVisible()
    await expect(page.getByTestId('baseline-result')).toContainText('Correct')
    await expect(page.getByTestId('fresh-result')).toContainText('Not correct')

    await openInspector(page, `/inspector/${runId}`)
    await expect(page.getByTestId('no-probe-turns')).toBeVisible()
    // No walkthrough for a run with nothing to coach (W06/W07).
    await expect(page.getByTestId('no-guided-sessions')).toBeVisible()
  })

  test('a second seeded pair gets the same walkthrough from its run (W01)', async ({ page }) => {
    await consentAs(page, 'E2E Second Pair')
    await runBaseline(page, SECOND_PAIR, wrongLetter(secondBaselineItem))
    const runId = await reflect(page, 'The second speaker only repeats the first claim; the mechanism behind it differs.')

    await page.getByTestId('show-feedback').click()
    // The walkthrough derives from THIS pair's stored item and reflection.
    await expect(page).toHaveURL(/\/guided\/[^/]+$/)
    await expect(page.getByTestId('step-passage')).toContainText(secondBaselineItem.stimulus.slice(0, 60))

    const feedbackAsShown = await completeWalkthrough(page)
    // A wrong pick on this pair also leaves two live hypotheses with differing
    // next actions — the probe gate still fires per shouldProbe (W05).
    await expect(page.getByTestId('probe-card')).toBeVisible()

    // And the record equality holds for this pair too (W04/W07).
    await openInspector(page, `/inspector/${runId}`)
    await expect(page.getByTestId('inspector-guided-session')).toContainText('OD14-1.0')
    await expect(page.getByTestId('inspector-feedback-text')).toHaveText(feedbackAsShown)
  })

  test('deletion removes identifiers and text; consent record and anonymized run stay', async ({ page }) => {
    await consentAs(page, 'E2E Deleter')
    await runBaseline(page, PAIR, wrongLetter(baselineItem))
    const runId = await reflect(page, 'My full name is Jane Q. Public and I live somewhere findable.')

    await page.goto('/')
    await page.getByTestId('delete-data').click()
    await expect(page.getByTestId('deleted-confirmation')).toBeVisible()

    // The run record survives, but what identified the student is gone —
    // including the verbatim quote its evidence span carried.
    await openInspector(page, `/inspector/${runId}`)
    await expect(page.getByTestId('inspector-reflection')).toContainText('text removed by account deletion')
    await expect(page.getByTestId('inspector-reflection')).not.toContainText('Jane Q. Public')
    await expect(page.getByTestId('inspector-evidence')).toContainText('quote removed by account deletion')
    await expect(page.getByTestId('inspector-evidence')).not.toContainText('Jane Q. Public')
    // The adapter's generated prose — steps, hypotheses, scope limit — is
    // redacted in full fields too; nothing echoes the deleted reflection.
    await expect(page.getByTestId('inspector-steps')).toContainText('analysis text removed by account deletion')
    await expect(page.getByTestId('inspector-hypotheses')).toContainText('analysis text removed by account deletion')
    await expect(page.getByTestId('inspector-versions')).toBeVisible()
  })

  test('two students in two browser contexts never see each other (OD-10 D3)', async ({ page, browser }) => {
    // Context A is the test's own page; context B simulates the second student.
    const contextB = await browser.newContext()
    const pageB = await contextB.newPage()

    await consentAs(page, 'E2E Student One')
    await consentAs(pageB, 'E2E Student Two')
    // Each context runs its own loop under its own session.
    await runBaseline(page, PAIR, wrongLetter(baselineItem))
    await runBaseline(pageB, PAIR, wrongLetter(baselineItem))

    const reflectionOne = await reflect(page, 'Student one writes a private reflection here.')
    await reflect(pageB, 'Student two writes a private reflection here.')

    // The alias badge names each session on its own screen.
    await expect(pageB.getByTestId('session-alias')).toContainText('E2E Student Two')

    // Student two's context cannot open student one's analysis screen: a
    // foreign reflection id is a 404, and the body carries no foreign text.
    const foreignAnalysis = await pageB.request.get(`/analyze/${reflectionOne}`)
    expect(foreignAnalysis.status()).toBe(404)
    expect(await foreignAnalysis.text()).not.toContain('Student one writes a private reflection')

    await contextB.close()
  })
})
