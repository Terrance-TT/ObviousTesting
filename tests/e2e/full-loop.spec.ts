/**
 * E2E over the full validation loop with the fixture adapter. The fixture is
 * keyed on correctness: a wrong pick leaves two live hypotheses with different
 * next actions (probe shows); a correct pick leaves one (no probe). Each test
 * creates its own consented user, so tests stay independent.
 *
 * The release file is read directly by the tests — only to learn the item keys
 * (which option is correct); the app itself reads the same release, so this
 * does not smuggle workbook data into the app.
 */
import { readFileSync } from 'node:fs'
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
if (pairItems.length < 2 || !pairItems[0] || !pairItems[1]) {
  throw new Error(`Release does not contain the matched pair ${PAIR}`)
}
const baselineItem: ReleaseItem = pairItems[0]
const freshItem: ReleaseItem = pairItems[1]

function wrongLetter(item: ReleaseItem): string {
  return item.key === 'A' ? 'B' : 'A'
}

// Keys come from the release; wrongness is any non-key letter.
const BASELINE_KEY = baselineItem.key
const FRESH_KEY = freshItem.key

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

test.describe('the full validation loop (fixture adapter)', () => {
  test('wrong baseline → probe branch → outcome stored → inspector matches', async ({ page }) => {
    await consentAs(page, 'E2E Probe Loop')
    await runBaseline(page, wrongLetter(baselineItem))
    const runId = await reflect(page, 'I picked B because of the produce line. I was unsure about the rest.')

    // Analysis view: provisional, versions visible.
    await expect(page.getByTestId('provisional-badge').first()).toBeVisible()
    await expect(page.getByTestId('analysis-versions')).toContainText('fixture-deterministic-v1')
    await page.getByTestId('show-feedback').click()
    await expect(page.getByTestId('feedback-card')).toBeVisible()
    await expect(page.getByTestId('provisional-badge').first()).toBeVisible()
    const feedbackAsShown = await page.getByTestId('feedback-text').innerText()

    // Two live hypotheses with different next actions → the probe shows.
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
    await page.goto(`/inspector/${runId}`)
    await expect(page.getByTestId('inspector-model')).toContainText('fixture-deterministic-v1')
    await expect(page.getByTestId('inspector-prompt')).toContainText('fixture-1.0.0')
    await expect(page.getByTestId('inspector-release')).toContainText('1.1.0')
    await expect(page.getByTestId('inspector-evidence')).toBeVisible()
    const probeTurn = page.getByTestId('probe-turn')
    await expect(probeTurn).toContainText('I had the direction of the relationship backwards.')
    await expect(probeTurn).toContainText(probeQuestion)
    await expect(page.getByTestId('probe-turn-support')).toContainText('CAUSE-')
    // The inspector's stored text is exactly what the student was shown.
    await expect(page.getByTestId('inspector-feedback-text')).toHaveText(feedbackAsShown)
  })

  test('probe can be skipped; the skip is recorded and the loop continues', async ({ page }) => {
    await consentAs(page, 'E2E Skipper')
    await runBaseline(page, wrongLetter(baselineItem))
    const runId = await reflect(page, 'Honestly I just guessed quickly here. The second option looked fine to me.')

    await page.getByTestId('show-feedback').click()
    await expect(page.getByTestId('probe-card')).toBeVisible()
    await page.getByTestId('probe-skip').click()

    await page.getByTestId('start-fresh').click()
    await page.getByTestId(`option-${FRESH_KEY}`).check()
    await page.getByTestId('submit-answer').click()
    await expect(page.getByTestId('outcome-summary')).toBeVisible()

    await page.goto(`/inspector/${runId}`)
    const probeTurn = page.getByTestId('probe-turn')
    // The skip is its own recorded state — the question is quoted (by design,
    // it slot-fills from the reflection), but no response text is stored.
    await expect(probeTurn).toContainText('A: (skipped)')
  })

  test('correct baseline → no probe → straight to the fresh item', async ({ page }) => {
    await consentAs(page, 'E2E Nailed It')
    await runBaseline(page, BASELINE_KEY)
    const runId = await reflect(page, 'The first speaker claims produce access; the second agrees but credits exercise.')

    await page.getByTestId('show-feedback').click()
    await expect(page.getByTestId('feedback-card')).toBeVisible()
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

    await page.goto(`/inspector/${runId}`)
    await expect(page.getByTestId('no-probe-turns')).toBeVisible()
  })

  test('deletion removes identifiers and text; consent record and anonymized run stay', async ({ page }) => {
    await consentAs(page, 'E2E Deleter')
    await runBaseline(page, wrongLetter(baselineItem))
    const runId = await reflect(page, 'My full name is Jane Q. Public and I live somewhere findable.')

    await page.goto('/')
    await page.getByTestId('delete-data').click()
    await expect(page.getByTestId('deleted-confirmation')).toBeVisible()

    // The run record survives, but what identified the student is gone —
    // including the verbatim quote its evidence span carried.
    await page.goto(`/inspector/${runId}`)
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
})
