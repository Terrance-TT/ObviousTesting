/**
 * Shared e2e helpers for the upload specs: the synthetic DragonPrep-1.0 export
 * (the sample fixture's shape — 26 captured of 27 summarized, Q25 timed out,
 * four wrong: 5, 15, 17, 20) and the consent step every upload test needs.
 * Third-party DragonPrep passages stay out of the repo.
 *
 * OD-19 — the fixture carries realistic per-type stems in the real export's
 * shapes (a synthetic stem like "Which choice completes e2e question 5?"
 * matches no real pattern and would classify unrecognized_stem). The wrong
 * reading questions (5, 15) sit in the reflection and analysis gates; the
 * wrong non-reading questions (17 vocabulary, 20 grammar) land in the
 * "Not reading — excluded" group; Q7's underlined-sentence stem flags
 * underline-missing; Q11's graph stem quarantines (source incomplete) while
 * still grading normally.
 */
import { expect, type Page } from '@playwright/test'

export const WRONG = [5, 15, 17, 20]
export const READING_WRONG = [5, 15]
export const EXCLUDED_WRONG = [17, 20]
/** Every non-reading question (vocabulary, grammar, transitions, notes) — wrong or correct. */
export const EXCLUDED_TOTAL = 14
/** Graph-stem question with no data in the export — quarantined, never analyzed. */
export const QUARANTINED = [11]
/** Reading question whose stem references an underlined sentence the passage does not mark up. */
export const UNDERLINE_FLAGGED = [7]

const DOMAIN_BY_NUMBER: Record<number, string> = {
  5: 'Evidence',
  15: 'Detail & Inference',
  17: 'Vocabulary',
  20: 'Misplaced Modifiers',
}

/** Realistic per-type stems in the real export's shapes, keyed by question number (OD-19). */
const STEM_BY_NUMBER: Record<number, string> = {
  1: 'Which choice completes the text with the most logical and precise word or phrase?',
  2: 'As used in the text, what does "migration" most nearly mean?',
  3: 'Which choice best states the main purpose of the text?',
  4: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  5: 'Which choice best states the main purpose of the text?',
  6: 'According to the text, what change has the organization undergone?',
  7: 'Which choice best describes the function of the underlined sentence in the text as a whole?',
  8: 'Which finding, if true, would most directly weaken the student\u2019s claim?',
  9: 'Which choice completes the text with the most logical transition?',
  10: 'Which choice most effectively uses relevant information from the notes to accomplish this goal?',
  11: 'Which choice most effectively uses data from the graph to complete the text?',
  12: 'Which choice most logically completes the text?',
  13: 'Which choice most logically completes the text?',
  14: 'Which choice best describes the overall structure of the text?',
  15: 'Which choice most logically completes the text?',
  16: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  17: 'Which choice completes the text with the most logical and precise word or phrase?',
  18: 'Which quotation from the text most effectively illustrates the claim?',
  19: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  20: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  21: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  22: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  23: 'Which choice completes the text with the most logical and precise word or phrase?',
  24: 'Based on the text, why did the civilization collapse?',
  26: 'Which choice most effectively uses relevant information from the notes to accomplish this goal?',
  27: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
}

/** The vocabulary-stemmed questions carry single-word options, as the real export's do. */
const SINGLE_WORD_OPTION_NUMBERS = new Set([1, 2, 17, 23])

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
      stem: STEM_BY_NUMBER[n] ?? `Which choice answers synthetic question ${n}?`,
      options: SINGLE_WORD_OPTION_NUMBERS.has(n)
        ? [
            { label: 'A', text: 'adjustment' },
            { label: 'B', text: 'acclaim' },
            { label: 'C', text: 'notion' },
            { label: 'D', text: 'innovation' },
          ]
        : [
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
