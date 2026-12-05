import { expect, test } from '@playwright/test'
import { CALIBRATION_SAMPLE } from '../../lib/calibration-sample'
import { generateFeedback } from '../../lib/engine'

/**
 * D2 acceptance: the full teacher flow produces visible feedback twice —
 * with the prefilled calibrated sample, and with a second question typed
 * in from scratch. Expected feedback strings are computed by calling the
 * same pure engine the page calls, so the assertions are exact.
 */

/** A second question, in the same domain, built entirely in the form. */
const CUSTOM_QUESTION = {
  passage:
    "The city's public libraries now circulate more e-books each year than physical " +
    'books. Because digital loans cost the system far less than physical ones, the ' +
    "same lending budget stretches further than it did a decade ago, even though the " +
    "libraries' funding has stayed flat.",
  options: [
    { label: 'A', text: 'Library funding has increased over the past decade.' },
    { label: 'B', text: 'Digital loans cost the system less than physical loans.' },
    { label: 'C', text: 'E-books will soon replace physical books entirely.' },
    { label: 'D', text: 'Physical book loans are still the most popular service.' },
  ],
  rationale:
    "The passage's contrast — flat funding yet a budget that stretches further — is " +
    'explained by cheaper digital loans, choice B. Choice A contradicts the stated ' +
    'flat funding.',
  correctLabel: 'B',
  selectedLabel: 'A',
  reflection:
    "I picked A because the passage says the budget stretches further than a decade " +
    "ago, and more stretching sounds like more money.",
}

test('prefilled calibrated sample produces visible feedback', async ({ page }) => {
  await page.goto('/')

  // The form is prefilled with the calibrated sample: first click works.
  await expect(page.getByTestId('page-title')).toBeVisible()
  await expect(page.getByTestId('passage-input')).not.toBeEmpty()
  await page.getByTestId('generate-button').click()

  await expect(page.getByTestId('result-view')).toBeVisible()
  await expect(page.getByTestId('result-passage')).toContainText(
    "girls' soccer, a limited-contact sport",
  )
  await expect(page.getByTestId('selected-option')).toContainText(/^C —/)
  await expect(page.getByTestId('correct-option')).toContainText(/^A —/)

  const expected = generateFeedback(CALIBRATION_SAMPLE).feedback
  await expect(page.getByTestId('feedback-output')).toHaveText(expected)
  await expect(page.getByTestId('treatment-switcher')).toBeVisible()
})

test('a custom question typed in from scratch produces visible feedback', async ({ page }) => {
  await page.goto('/')

  await page.getByTestId('passage-input').fill(CUSTOM_QUESTION.passage)
  for (const [index, option] of CUSTOM_QUESTION.options.entries()) {
    await page.getByTestId(`option-text-input-${index}`).fill(option.text)
  }
  await page.getByTestId('rationale-input').fill(CUSTOM_QUESTION.rationale)
  await page.getByTestId('correct-answer-select').selectOption(CUSTOM_QUESTION.correctLabel)
  await page.getByTestId('selected-answer-select').selectOption(CUSTOM_QUESTION.selectedLabel)
  await page.getByTestId('reflection-input').fill(CUSTOM_QUESTION.reflection)
  await page.getByTestId('generate-button').click()

  await expect(page.getByTestId('result-view')).toBeVisible()
  await expect(page.getByTestId('result-passage')).toContainText('public libraries')
  await expect(page.getByTestId('selected-option')).toContainText(/^A —/)

  const expected = generateFeedback(CUSTOM_QUESTION).feedback
  await expect(page.getByTestId('feedback-output')).toHaveText(expected)
})

test('option rows can be added and removed', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByTestId('option-row-3')).toBeVisible()
  await page.getByTestId('add-option').click()
  await expect(page.getByTestId('option-row-4')).toBeVisible()

  // The fresh row gets the next free letter; remove it again from the row
  // that has it.
  await page.getByLabel('Remove option E').click()
  await expect(page.getByTestId('option-row-4')).toHaveCount(0)
  await expect(page.getByTestId('option-row-3')).toBeVisible()
})

test('switching treatments keeps the same feedback text', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('generate-button').click()

  const expected = generateFeedback(CALIBRATION_SAMPLE).feedback
  for (const id of ['inline-note', 'expandable-card', 'passage-highlight', 'chat-bubble']) {
    await page.getByTestId(`treatment-tab-${id}`).click()
    await expect(page.getByTestId(`treatment-panel-${id}`)).toBeVisible()
    // The expandable card shows only its one-line summary until expanded.
    if (id === 'expandable-card') {
      await page.getByTestId('expandable-card-toggle').click()
    }
    await expect(page.getByTestId('feedback-output')).toHaveText(expected)
  }
})

test('treatment selection persists across toggles in-session', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('generate-button').click()

  await page.getByTestId('treatment-tab-inline-note').click()
  await expect(page.getByTestId('treatment-panel-inline-note')).toBeVisible()
  await page.getByTestId('treatment-tab-chat-bubble').click()
  await expect(page.getByTestId('treatment-panel-chat-bubble')).toBeVisible()
  await page.getByTestId('treatment-tab-inline-note').click()
  await expect(page.getByTestId('treatment-panel-inline-note')).toBeVisible()

  // Expand state is hoisted too: an expanded card survives a round trip.
  await page.getByTestId('treatment-tab-expandable-card').click()
  await page.getByTestId('expandable-card-toggle').click()
  await page.getByTestId('treatment-tab-chat-bubble').click()
  await page.getByTestId('treatment-tab-expandable-card').click()
  await expect(page.getByTestId('expandable-card-toggle')).toHaveAttribute('aria-expanded', 'true')
})

test('expandable card expands and collapses with the keyboard operable', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('generate-button').click()
  await page.getByTestId('treatment-tab-expandable-card').click()

  const expected = generateFeedback(CALIBRATION_SAMPLE).feedback
  await expect(page.getByTestId('expandable-card-summary')).toBeVisible()
  await expect(page.getByTestId('feedback-output')).toHaveCount(0)

  await page.getByTestId('expandable-card-toggle').click()
  await expect(page.getByTestId('expandable-card-toggle')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('feedback-output')).toHaveText(expected)

  // Keyboard: focus the toggle and press Enter (Space works too).
  await page.getByTestId('expandable-card-toggle').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('expandable-card-toggle')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('feedback-output')).toHaveCount(0)
  await expect(page.getByTestId('expandable-card-summary')).toBeVisible()
})

test('passage highlight marks the anchored evidence sentence', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('generate-button').click()
  await page.getByTestId('treatment-tab-passage-highlight').click()

  const anchor = generateFeedback(CALIBRATION_SAMPLE).anchor
  expect(anchor).not.toBeNull()
  await expect(page.getByTestId('highlighted-sentence')).toHaveText(anchor!.sentence)
  await expect(page.getByTestId('feedback-output')).toHaveText(
    generateFeedback(CALIBRATION_SAMPLE).feedback,
  )
})

test('inline note and passage highlight attach to the passage header when unanchored', async ({ page }) => {
  await page.goto('/')
  // A reflection too thin to anchor: no sentence clears the overlap bar.
  await page.getByTestId('reflection-input').fill('Honestly not sure here at all.')
  await page.getByTestId('generate-button').click()

  const result = generateFeedback({
    ...CALIBRATION_SAMPLE,
    reflection: 'Honestly not sure here at all.',
  })
  expect(result.anchor).toBeNull()

  await page.getByTestId('treatment-tab-inline-note').click()
  await expect(page.getByTestId('unanchored-note')).toBeVisible()
  await expect(page.getByTestId('inline-note-anchor')).toHaveCount(0)
  await expect(page.getByTestId('feedback-output')).toHaveText(result.feedback)

  await page.getByTestId('treatment-tab-passage-highlight').click()
  await expect(page.getByTestId('unanchored-note')).toBeVisible()
  await expect(page.getByTestId('highlighted-sentence')).toHaveCount(0)
})
