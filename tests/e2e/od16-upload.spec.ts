/**
 * OD-16 e2e: a finished DragonPrep JSON export uploads, grades, and routes
 * only the wrong READING questions through reflection and analysis. The
 * fixture is synthetic — third-party DragonPrep passages stay out of the
 * repo — but it carries the sample export's verified shape (26 captured of
 * 27 summarized, Q25 timed out, four wrong: 5, 15, 17, 20) and its domain
 * mix.
 *
 * Covered: upload → results (reconciliation line, groups, wrong-only forms)
 * → reflect per wrong READING question → analysis per wrong READING question
 * → feedback, asserting the run count equals the reading-wrong count (2).
 * OD-17: each wrong-question card also shows the question's context — the
 * passage, the stem, the options — with both the student's pick and the
 * correct key marked.
 * OD-18: the wrong non-reading questions (17 Vocabulary, 20 Misplaced
 * Modifiers) appear in the fourth group, "Not reading — excluded", with the
 * matched label as the reason, and carry no reflection box — analysis can
 * never run on them.
 * OD-19: Q11's graph stem quarantines — the "Quarantined — source incomplete"
 * group renders it with no reflection box, the reconciliation line counts it,
 * and it never blocks the all-answered gate. Q7's underlined-sentence stem
 * flags amber: the passage carries no underline markup.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { EXCLUDED_TOTAL, EXCLUDED_WRONG, QUARANTINED, READING_WRONG, UNDERLINE_FLAGGED, consentAs, fixtureExport } from './uploadFixture'

const STEM_BY_NUMBER: Record<number, string> = {
  5: 'Which choice best states the main purpose of the text?',
  15: 'Which choice most logically completes the text?',
}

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
  await expect(page.getByTestId('reconciliation-line')).toContainText('14 of 26 not reading')
  await expect(page.getByTestId('reconciliation-line')).toContainText('1 of 26 quarantined')
  const resultsUrl = page.url()
  await expect(page.getByTestId('not-captured-list')).toContainText('25')
  // Only the wrong READING questions render as wrong rows with reflection forms.
  await expect(page.locator('li[data-testid^="wrong-"]')).toHaveCount(READING_WRONG.length)
  for (const n of READING_WRONG) {
    await expect(page.getByTestId(`wrong-${n}`)).toBeVisible()
  }

  // OD-17 — a wrong question's card shows the question's context: the passage,
  // the stem, and the options with both answers marked, clearly distinguished
  // (the student picked A; the key is B on this fixture).
  for (const n of READING_WRONG) {
    const card = page.getByTestId(`wrong-${n}`)
    await expect(card.getByTestId('question-stimulus')).toContainText(`Synthetic passage for e2e question ${n}.`)
    await expect(card.getByTestId('question-stem')).toContainText(STEM_BY_NUMBER[n]!)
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

  await expect(page.getByTestId('correct-list')).toContainText('Question 6')
  // OD-19 — the correct group holds only reading questions: grammar Q22 sits
  // in the excluded group and graph-stem Q11 in the quarantined group.
  await expect(page.getByTestId('correct-list')).not.toContainText('Question 22')
  await expect(page.getByTestId('correct-list')).not.toContainText('Question 11')
  // Correct questions offer no reflection form — only wrong reading ones do.
  expect(await page.locator('[data-testid^="reflection-input-"]').count()).toBe(READING_WRONG.length)

  // OD-19 — the amber underline-missing flag: Q7's stem references an
  // underlined sentence the synthetic passage does not mark up.
  await expect(page.getByTestId('underline-missing-line')).toContainText(`question ${UNDERLINE_FLAGGED.join(', ')}`)
  await expect(page.getByTestId('underline-missing-line')).toContainText('no underline markup')

  // OD-19 — the quarantined group: the graph-stem question, graded but never
  // reflected on or analyzed, no reflection box on it.
  await expect(page.getByTestId('quarantined-list')).toBeVisible()
  await expect(page.locator('li[data-testid^="quarantined-"]')).toHaveCount(QUARANTINED.length)
  await expect(page.getByTestId('quarantined-11')).toContainText('source incomplete')
  await expect(page.getByTestId('quarantined-11')).toContainText('correct')
  for (const n of QUARANTINED) {
    await expect(page.getByTestId(`reflection-input-${n}`)).toHaveCount(0)
    await expect(page.getByTestId(`analyze-${n}`)).toHaveCount(0)
  }

  // OD-18 — the fourth group: the wrong non-reading questions, with number,
  // domain, and the matched label as the reason. No reflection box on an
  // excluded question, and it never blocks the all-answered gate.
  await expect(page.getByTestId('not-reading-list')).toBeVisible()
  // Every non-reading question lands here, wrong or correct — 14 of the 26
  // captured: 2 wrong (17, 20) and 12 correct.
  await expect(page.locator('li[data-testid^="excluded-"]')).toHaveCount(EXCLUDED_TOTAL)
  await expect(page.getByTestId('excluded-17')).toContainText('Vocabulary')
  await expect(page.getByTestId('excluded-17')).toContainText('wrong')
  await expect(page.getByTestId('excluded-20')).toContainText('Misplaced Modifiers')
  for (const n of EXCLUDED_WRONG) {
    await expect(page.getByTestId(`reflection-input-${n}`)).toHaveCount(0)
    await expect(page.getByTestId(`analyze-${n}`)).toHaveCount(0)
  }

  // Reflect per wrong reading question.
  for (const n of READING_WRONG) {
    await page.getByTestId(`reflection-input-${n}`).fill(`I chose A on question ${n} because I misread the stem.`)
    await page.getByTestId(`save-reflection-${n}`).click()
    await expect(page.getByTestId(`stored-reflection-${n}`)).toBeVisible()
  }
  // The last save re-renders the page with every reflection stored and
  // analysis unlocked — no per-question lock line remains.
  await expect(page.locator('[data-testid^="analysis-locked-"]')).toHaveCount(0)

  // Analyze per wrong reading question — the run count must equal the
  // reading-wrong count (OD-18: excluded questions never enter analysis).
  // Regression (dead Analyze button, 2026-12-05): the click's server action
  // must hand off to the analyze screen, whose AutoRun owns run minting with
  // its in-flight feedback and OD-15 retry — never run the analysis inline,
  // which blocked the POST (and the whole UI) for the provider run's length.
  // While AutoRun's run-minting POST is held, the URL cannot gain a run
  // param: if the action still ran the analysis inline, the redirect itself
  // would arrive already carrying ?run=.
  let releaseRunPost: () => void = () => {}
  const runPostReleased = new Promise<void>((resolve) => { releaseRunPost = resolve })
  let heldRunPost = false
  await page.route('**/analyze/**', (route) => {
    if (!heldRunPost && route.request().method() === 'POST') {
      heldRunPost = true
      return runPostReleased.then(() => route.continue())
    }
    return route.continue()
  })

  const runIds: string[] = []
  for (const n of READING_WRONG) {
    const analyzePost = page.waitForResponse((r) => r.request().method() === 'POST')
    await page.getByTestId(`analyze-${n}`).click()
    await analyzePost
    // The handoff navigates to /analyze/{reflectionId} — and while AutoRun's
    // run-minting POST is held, the URL cannot gain a run param. If the
    // action had run the analysis inline (the dead-button bug), the redirect
    // itself would arrive already carrying ?run=.
    await expect(page).toHaveURL(/\/analyze\/[^?]*$/)
    expect(new URL(page.url()).searchParams.get('run')).toBeNull()

    if (n === READING_WRONG[0]) {
      // AutoRun is minting the run (its POST is held): the in-flight state is
      // visible. Releasing it lets the run complete and the URL swap to ?run=.
      await expect(page.getByTestId('autorun-pending')).toBeVisible()
      releaseRunPost()
    }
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
  expect(new Set(runIds).size).toBe(READING_WRONG.length)
})
