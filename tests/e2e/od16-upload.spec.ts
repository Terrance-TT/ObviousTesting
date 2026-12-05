/**
 * OD-16 e2e: a finished DragonPrep JSON export uploads, grades, and routes
 * only the wrong Reading questions through reflection and analysis. The
 * fixture is synthetic — third-party DragonPrep passages stay out of the
 * repo — but it carries the sample export's verified shape (26 captured of
 * 27 summarized, Q25 timed out, four wrong: 5, 15, 17, 20).
 *
 * Covered: upload → results (reconciliation line, groups, wrong-only forms)
 * → reflect per wrong question → analysis per wrong question → feedback,
 * asserting the run count equals the wrong count (4). The loop ends at
 * feedback for uploaded questions — no probe or matched-fresh dead links.
 * OD-17: each wrong-question card also shows the question's context — the
 * passage, the stem, the options — with both the student's pick and the
 * correct key marked.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { WRONG, consentAs, fixtureExport } from './uploadFixture'

test('upload grades the export and analyzes only the wrong reading questions', async ({ page }) => {
  await consentAs(page, 'Upload E2E')

  // Upload the fixture through the real file input.
  await page.getByTestId('upload-link').click()
  await expect(page).toHaveURL(/\/upload$/)
  const fixturePath = join('/tmp', `od16-e2e-${Date.now()}.json`)
  writeFileSync(fixturePath, fixtureExport())
  await page.getByTestId('upload-file').setInputFiles(fixturePath)
  await page.getByTestId('upload-submit').click()

  // Results: the reconciliation line, the grouping, the wrong-only forms.
  await expect(page.getByTestId('reconciliation-line')).toContainText('26 of 27')
  const resultsUrl = page.url()
  await expect(page.getByTestId('not-captured-list')).toContainText('25')
  await expect(page.locator('li[data-testid^="wrong-"]')).toHaveCount(4)
  for (const n of WRONG) {
    await expect(page.getByTestId(`wrong-${n}`)).toBeVisible()
  }

  // OD-17 — a wrong question's card shows the question's context: the passage,
  // the stem, and the options with both answers marked, clearly distinguished
  // (the student picked A; the key is B on this fixture).
  for (const n of WRONG) {
    const card = page.getByTestId(`wrong-${n}`)
    await expect(card.getByTestId('question-stimulus')).toContainText(`Synthetic passage for e2e question ${n}.`)
    await expect(card.getByTestId('question-stem')).toContainText(`Which choice completes e2e question ${n}?`)
    for (const [letter, text] of [
      ['A', `first choice of e2e question ${n}`],
      ['B', `second choice of e2e question ${n}`],
      ['C', `third choice of e2e question ${n}`],
      ['D', `fourth choice of e2e question ${n}`],
    ] as const) {
      await expect(card.getByTestId(`wrong-context-${n}-option-${letter}`)).toContainText(text)
    }
    await expect(card.getByTestId(`wrong-context-${n}-option-A`)).toHaveAttribute('data-selected')
    await expect(card.getByTestId(`wrong-context-${n}-option-A`)).toContainText('Your answer')
    await expect(card.getByTestId(`wrong-context-${n}-option-B`)).toHaveAttribute('data-correct')
    await expect(card.getByTestId(`wrong-context-${n}-option-B`)).toContainText('Correct answer')
    // The marks do not bleed onto the untouched options.
    await expect(card.getByTestId(`wrong-context-${n}-option-C`)).not.toHaveAttribute('data-selected')
    await expect(card.getByTestId(`wrong-context-${n}-option-C`)).not.toHaveAttribute('data-correct')
  }

  await expect(page.getByTestId('correct-list')).toContainText('22')
  // Correct questions offer no reflection form — only wrong ones do.
  expect(await page.locator('[data-testid^="reflection-input-"]').count()).toBe(4)

  // Reflect per wrong question.
  for (const n of WRONG) {
    await page.getByTestId(`reflection-input-${n}`).fill(`I chose A on question ${n} because I misread the stem.`)
    await page.getByTestId(`save-reflection-${n}`).click()
    await expect(page.getByTestId(`stored-reflection-${n}`)).toBeVisible()
  }
  // The last save re-renders the page with every reflection stored and
  // analysis unlocked — no per-question lock line remains.
  await expect(page.locator('[data-testid^="analysis-locked-"]')).toHaveCount(0)

  // Analyze per wrong question — the run count must equal the wrong count.
  // Each analyze click redirects to /analyze/{reflectionId}?run={runId}; the
  // run is already complete, so show-feedback hands off to feedback delivery.
  const runIds: string[] = []
  for (const n of WRONG) {
    await page.getByTestId(`analyze-${n}`).click()
    await expect(page).toHaveURL(/\/analyze\/[^?]+\?run=/)
    const runId = new URL(page.url()).searchParams.get('run')
    expect(runId).toBeTruthy()
    runIds.push(runId!)
    await expect(page.getByTestId('analysis-summary')).toBeVisible()
    await page.getByTestId('show-feedback').click()
    // The loop ends at feedback (a guided walkthrough or /feedback/{runId}) —
    // never a probe or a matched-fresh page for an uploaded question.
    await expect(page).toHaveURL(/\/(guided|feedback)\//)
    await expect(page).not.toHaveURL(/\/fresh\//)
    // Back to the results to analyze the next wrong question.
    await page.goto(resultsUrl)
  }
  expect(new Set(runIds).size).toBe(WRONG.length)
})
