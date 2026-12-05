/**
 * Shared e2e helpers for the upload specs: the synthetic DragonPrep-1.0 export
 * (the sample fixture's shape — 26 captured of 27 summarized, Q25 timed out,
 * four wrong: 5, 15, 17, 20) and the consent step every upload test needs.
 * Third-party DragonPrep passages stay out of the repo.
 *
 * OD-18 — the fixture carries the sample export's domain mix: the wrong
 * reading questions (5, 15) sit in the reflection and analysis gates; the
 * wrong non-reading questions (17 Vocabulary, 20 Misplaced Modifiers) land in
 * the "Not reading — excluded" group with no reflection box.
 */
import { expect, type Page } from '@playwright/test'

export const WRONG = [5, 15, 17, 20]
export const READING_WRONG = [5, 15]
export const EXCLUDED_WRONG = [17, 20]

const DOMAIN_BY_NUMBER: Record<number, string> = {
  5: 'Evidence',
  15: 'Detail & Inference',
  17: 'Vocabulary',
  20: 'Misplaced Modifiers',
}

/** A DragonPrep-1.0-shaped export with the fixture adapter's answer key. */
export function fixtureExport(): string {
  const numbers = Array.from({ length: 27 }, (_, i) => i + 1).filter((n) => n !== 25)
  const questions = numbers.map((n) => {
    const correctAnswer = 'B'
    const studentAnswer = WRONG.includes(n) ? 'A' : 'B'
    return {
      section: 'Reading and Writing',
      moduleIndex: 1,
      questionNumber: n,
      domain: DOMAIN_BY_NUMBER[n] ?? 'Passage As A Whole',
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

export async function consentAs(page: Page, alias: string): Promise<void> {
  await page.goto('/')
  await page.getByTestId('begin-link').click()
  await expect(page.getByTestId('consent-form')).toBeVisible()
  await page.getByTestId('consent-alias').fill(alias)
  await page.getByTestId('age-18-plus').check()
  await page.getByTestId('consent-checkbox').check()
  await page.getByTestId('consent-submit').click()
  await expect(page).toHaveURL(/\/begin$/)
}
