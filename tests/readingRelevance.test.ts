/**
 * OD-19 unit tests — the stem-driven classifier. Ground truth is the real
 * Dragon Prep export (fl_gJ6eFb0i: 26 captured Reading-and-Writing questions
 * whose stems classify 10 reading / 1 quarantined / 16 excluded — the file
 * itself stays out of the repo; third-party passages). The fixtures here are
 * synthetic stems in the real ones' shapes. Premises that died with OD-18:
 * the 4/8 domain split, "no sample label falls through", and "unknown stems
 * are included + flagged" — the v2 safe failure mode is the opposite: an
 * unrecognized stem is excluded quietly, never analyzed, never accused.
 */
import { describe, expect, it } from 'vitest'
import { classifyReadingRelevance, isReadingScope, readingRelevanceOf } from '../app/upload/readingRelevance'

/** The classifier input minus the fields a case doesn't vary. */
function question(overrides: Partial<{ stem: string; passageText: string; options: string[]; domain: string }> = {}) {
  return {
    stem: overrides.stem ?? 'Which choice best states the main purpose of the text?',
    passageText: overrides.passageText ?? 'A synthetic passage with no markup of any kind.',
    options: (overrides.options ?? ['A sentence-length first option.', 'A sentence-length second option.']).map((text) => ({ text })),
    domain: overrides.domain ?? 'Passage As A Whole',
  }
}

describe('the eight in-scope task types', () => {
  it.each([
    ['main idea or purpose', 'Which choice best states the main purpose of the text?'],
    ['main idea or purpose', 'What is the main idea of the text?'],
    ['main idea or purpose', 'Which choice best states the central claim of the argument?'],
    ['function', 'Which choice best describes the function of the underlined sentence in the text as a whole?'],
    ['text structure', 'Which choice best describes the overall structure of the text?'],
    ['paired texts', 'How does the author of Text 2 most respond to the claim made in Text 1?'],
    ['inference', 'Which choice most logically completes the text?'],
    ['inference', 'Which choice is most reasonably inferred from the text?'],
    ['inference', 'Which choice is most strongly supported by the text?'],
    ['claim evaluation', 'Which finding, if true, would most directly weaken the student\u2019s claim?'],
    ['claim evaluation', 'Which finding, if true, would most undermine the historian\u2019s argument?'],
    ['evidence', 'Which finding, if true, would most strongly support the researcher\u2019s hypothesis?'],
    ['evidence', 'Which quotation from the text most effectively illustrates the claim?'],
    ['detail or summary', 'According to the text, what change has the organization undergone?'],
    ['detail or summary', 'Which choice best summarizes the text?'],
    ['detail or summary', 'Based on the text, why did the civilization collapse?'],
  ])('classifies "%s" as reading (task type: %s)', (taskType, stem) => {
    const relevance = classifyReadingRelevance(question({ stem }))
    expect(relevance.status).toBe('reading')
    expect(relevance.taskType).toBe(taskType)
    expect(relevance.reason).toBeTruthy()
    expect(isReadingScope(relevance)).toBe(true)
  })

  it('matches stems case-insensitively', () => {
    const relevance = classifyReadingRelevance(question({ stem: 'ACCORDING TO THE TEXT, what happened?' }))
    expect(relevance.status).toBe('reading')
    expect(relevance.taskType).toBe('detail or summary')
  })

  it('keeps the exporter\u2019s domain label verbatim as a secondary signal, never deciding the match', () => {
    // A vocabulary-labelled question whose stem is a pure reading task is
    // reading; a reading-labelled question with an unrecognized stem is not.
    const reading = classifyReadingRelevance(question({ stem: 'Which choice best states the main purpose of the text?', domain: 'Vocabulary' }))
    expect(reading.status).toBe('reading')
    expect(reading.matchedLabel).toBe('Vocabulary')
    const excluded = classifyReadingRelevance(question({ stem: 'Which choice answers synthetic question 7?', domain: 'Evidence' }))
    expect(excluded.status).toBe('excluded')
    expect(excluded.matchedLabel).toBe('Evidence')
  })
})

describe('the excluded stems', () => {
  it.each([
    ['vocabulary', 'Which choice completes the text with the most logical and precise word or phrase?'],
    ['vocabulary', 'As used in the text, what does "ambitious" most nearly mean?'],
    ['grammar', 'Which choice completes the text so that it conforms to the conventions of Standard English?'],
    ['transitions', 'Which choice completes the text with the most logical transition?'],
    ['rhetorical synthesis', 'Which choice most effectively uses relevant information from the notes to accomplish this goal?'],
  ])('classifies "%s" as excluded with a student-visible reason', (taskType, stem) => {
    const relevance = classifyReadingRelevance(question({ stem }))
    expect(relevance.status).toBe('excluded')
    expect(relevance.taskType).toBe(taskType)
    expect(relevance.reason).toBeTruthy()
    expect(isReadingScope(relevance)).toBe(false)
  })

  it('excludes an unrecognized stem \u2014 the safe failure mode is silence, never a false accusation', () => {
    const relevance = classifyReadingRelevance(question({ stem: 'Which choice answers synthetic question 7?' }))
    expect(relevance.status).toBe('excluded')
    expect(relevance.taskType).toBe('unrecognized_stem')
    expect(relevance.reason).toMatch(/unrecognized_stem/)
    expect(isReadingScope(relevance)).toBe(false)
  })
})

describe('the vocabulary edge rule — a "completes the text" stem can still be vocabulary', () => {
  const completesStem = 'Which choice completes the text?'
  const blankPassage = 'The passage ends on a blank: _______'

  it('excludes single-word options completing a blank as vocabulary, even with a passage attached', () => {
    const relevance = classifyReadingRelevance(question({
      stem: completesStem,
      passageText: blankPassage,
      options: ['adjustment', 'acclaim', 'notion', 'innovation'],
    }))
    expect(relevance.status).toBe('excluded')
    expect(relevance.taskType).toBe('vocabulary')
    expect(isReadingScope(relevance)).toBe(false)
  })

  it('classifies sentence-length options completing an argument as inference', () => {
    const relevance = classifyReadingRelevance(question({
      stem: 'Which choice most logically completes the text?',
      passageText: blankPassage,
      options: [
        'high-contact sports are uniquely dangerous compared with other activities',
        'concussion rates are higher in tackle football than in soccer',
        'limiting participation in high-contact sports reduces injury rates overall',
        'soccer poses a more significant threat to long-term brain health',
      ],
    }))
    expect(relevance.status).toBe('reading')
    expect(relevance.taskType).toBe('inference')
  })

  it('keeps grammar\u2019s own reason when a grammar stem also says "completes the text" over short options', () => {
    const relevance = classifyReadingRelevance(question({
      stem: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
      options: ['offering', 'to offer', 'offers', 'having offered'],
    }))
    expect(relevance.taskType).toBe('grammar')
  })
})

describe('the quarantined state — source_incomplete', () => {
  it.each([
    ['Which choice most effectively uses data from the graph to complete the text?'],
    ['Which choice best uses the data in the table to support the claim?'],
    ['Which choice describes the trend shown in the chart?'],
  ])('quarantines a graph/table stem: "%s"', (stem) => {
    const relevance = classifyReadingRelevance(question({ stem }))
    expect(relevance.status).toBe('quarantined')
    expect(relevance.taskType).toBe('source_incomplete')
    expect(relevance.reason).toMatch(/source_incomplete/)
    expect(isReadingScope(relevance)).toBe(false)
  })

  it('quarantines before any task-type read \u2014 even an inference-shaped "completes the text" stem', () => {
    const relevance = classifyReadingRelevance(question({
      stem: 'Which choice most effectively uses data from the graph to complete the text?',
      options: ['a long sentence-length option that would otherwise read as inference', 'another sentence-length option of the same shape', 'a third sentence-length option completing the argument', 'a fourth sentence-length option completing the argument'],
    }))
    expect(relevance.status).toBe('quarantined')
  })
})

describe('the underline-missing flag', () => {
  const underlinedStem = 'Which choice best describes the function of the underlined sentence in the text as a whole?'

  it('flags a reading question whose stem references underlined text the passage does not mark up', () => {
    const relevance = classifyReadingRelevance(question({ stem: underlinedStem }))
    expect(relevance.status).toBe('reading')
    expect(relevance.underlineMissing).toBe(true)
  })

  it('does not flag when the passage carries underline markup', () => {
    const relevance = classifyReadingRelevance(question({
      stem: underlinedStem,
      passageText: 'The first sentence stands. <u>The second sentence is underlined.</u> The third follows it.',
    }))
    expect(relevance.status).toBe('reading')
    expect(relevance.underlineMissing).toBeUndefined()
  })

  it('never flags from _______ runs in the passage — they are fill-in-the-blank stems, not underline markup', () => {
    // The OD-18 trap: most real passages carry _______ blanks. An underline
    // detector keyed on the passage's underscores would false-positive on
    // nearly every question in a real export.
    const relevance = classifyReadingRelevance(question({
      stem: 'Which choice best describes the function of the underlined sentence in the text as a whole?',
      passageText: 'The findings suggest that _______, and that the effect holds across cohorts _______ in later trials.',
    }))
    expect(relevance.underlineMissing).toBe(true)
    // And the reverse direction: a fill-in-the-blank stem over an unmarked
    // passage is not an underline question at all — no flag, correct scope.
    const blankStem = classifyReadingRelevance(question({
      stem: 'Which choice most logically completes the text?',
      passageText: 'The findings suggest that _______.',
    }))
    expect(blankStem.underlineMissing).toBeUndefined()
    expect(blankStem.status).toBe('reading')
  })
})

describe('readingRelevanceOf — re-classification on read from stored content', () => {
  const inferenceRow = {
    stem: 'Which choice most logically completes the text?',
    stimulus: 'These findings suggest that _______.',
    options: JSON.stringify([
      'high-contact sports are uniquely dangerous compared with other activities',
      'concussion rates are higher in tackle football than in soccer',
      'limiting participation in high-contact sports reduces injury rates overall',
      'soccer poses a more significant threat to long-term brain health',
    ]),
    domain: 'Logical Completion',
  }

  it('classifies from the stored question content, not the domain label', () => {
    const relevance = readingRelevanceOf(inferenceRow)
    expect(relevance.status).toBe('reading')
    expect(relevance.taskType).toBe('inference')
    expect(relevance.matchedLabel).toBe('Logical Completion')
  })

  it('ignores any stored decision \u2014 the import-time classification is an audit trail only', () => {
    // The v1 signature consulted a stored readingRelevance when present; v2
    // takes no stored field at all, so a row frozen under OD-18's domain-table
    // logic re-classifies from content on every read.
    const relevance = readingRelevanceOf({ ...inferenceRow, domain: 'Vocabulary' })
    expect(relevance.status).toBe('reading')
  })
})
