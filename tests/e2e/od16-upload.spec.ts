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
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const WRONG = [5, 15, 17, 20]

/** A DragonPrep-1.0-shaped export with the fixture adapter's answer key. */
function fixtureExport(): string {
  const numbers = Array.from({ length: 27 }, (_, i) => i + 1).filter((n) => n !== 25)
  const questions = numbers.map((n) => {
    const correctAnswer = 'B'
    const studentAnswer = WRONG.includes(n) ? 'A' : 'B'
    return {
      section: 'Reading and Writing',
      moduleIndex: 1,
      questionNumber: n,
      domain: 'Vocabulary',
      studentAnswer,
      correctAnswer,
      isCorrect: studentAnswer === correctAnswer,
      passageText: `Synthetic passage for e2e question ${n}.`,
      stem: `Which choice completes e2e question ${n}?`,
      options: [
        { label: 'A', text: `first choice of e2e question ${n}` },
        { label: 'B', text: `second choice of e2e question ${n}` },
        { label: 'C', text: `third choice of e2e question ${n}` },
        { label: 'D', text: `fourth choice of e2e question ${n}` },
      ],
      captureStatus: 'ok',
      rationaleText: 'The synthetic passage states the opposite of the chosen option.',
      difficulty: 'Easy',
    }
  })
  return JSON.stringify({
    schemaVersion: '1.0',
    capturedAt: '2026-12-05T00:00:00.000Z',
    source: 'sat.dragonprep.com',
    test: {
      name: 'E2E DragonPrep practice test',
      takenAt: null,
      summary: { totalQuestions: 27, correct: 23, incorrect: 4 },
    },
    questions,
    errors: [{ questionNumber: 25, moduleIndex: 1, captureStatus: 'timeout' }],
  })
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
