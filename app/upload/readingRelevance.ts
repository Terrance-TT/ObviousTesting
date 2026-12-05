/**
 * OD-19 — the stem-driven reading-relevance classifier. Everything still
 * uploads and grades exactly as before; this decides only which questions
 * require reflection and enter analysis.
 *
 * Eligibility follows what a question ASKS, not what the exporter labels it:
 * a question is in reading scope when getting it wrong signals a failure of
 * reasoning about a text. A question whose failure mode is a memorizable word
 * or rule is out of scope even when a passage is attached. Classification
 * matches the stem (and where needed the options and passage) case-
 * insensitively; the exporter's domain label is demoted to a secondary signal
 * — stored verbatim for display and audit, but never deciding a match.
 *
 * Four states, not three: 'reading' (in scope), the same 'reading' with an
 * underlineMissing flag (the stem references an underlined sentence the
 * passage does not mark up), 'quarantined' (a chart/table item whose data did
 * not survive the export — nothing to reason from), and 'excluded'
 * (vocabulary, grammar, transitions, synthesis, or an unrecognized stem).
 * The safe failure mode is silence, not false accusation: an unrecognized
 * stem is excluded quietly, never analyzed and never shown as a reading
 * mistake. This reverses OD-18, which included unknown stems.
 *
 * There is no DB migration: the classification is a JSON blob inside
 * uploads.questionMetadata, stored at import as an audit trail and
 * re-derived from the question's stored content on every read — a stored
 * decision can never shadow the current logic (re-uploading the same file
 * is deduped by the content hash, so re-derivation is the only way pre-OD-19
 * rows can ever see newer rules).
 */

export type ReadingRelevanceStatus = 'reading' | 'quarantined' | 'excluded'

export interface ReadingRelevance {
  status: ReadingRelevanceStatus
  /** The verbatim exporter domain label — a secondary signal, kept for display. */
  matchedLabel: string
  /** A student-visible explanation, stored verbatim at classification time. */
  reason: string
  /** The classifier's own name for what matched — an in-scope task type or an exclusion class. */
  taskType: string
  /**
   * True when the question is in reading scope but the stem references an
   * underlined sentence and the passage carries no underline markup — the
   * student cannot see which sentence is at issue.
   */
  underlineMissing?: boolean
}

/** The question content the classifier reads. The exporter's `domain` never decides a match. */
export interface ClassifierQuestion {
  stem: string
  passageText: string
  /** The answer options — only their length is read (the vocabulary edge rule). */
  options: ReadonlyArray<{ text: string }>
  domain: string
}

/** The reading scope's single question: does this question require reflection and enter analysis? */
export function isReadingScope(relevance: ReadingRelevance): boolean {
  return relevance.status === 'reading'
}

/** The longest an option may be and still count as a single word or short phrase. */
const SHORT_OPTION_MAX_WORDS = 3

/**
 * The in-scope task types, in match order — the first pattern the stem hits
 * decides the type. Patterns are matched case-insensitively on the stem.
 */
const READING_TYPES: ReadonlyArray<{ taskType: string; pattern: RegExp; reason: string }> = [
  {
    taskType: 'main idea or purpose',
    pattern: /main idea|main purpose|central claim|main point|best states the main purpose/i,
    reason: 'passage comprehension — main idea, claim, or purpose',
  },
  {
    taskType: 'function',
    pattern: /function of the underlined/i,
    reason: 'passage comprehension — the function of an underlined sentence',
  },
  {
    taskType: 'text structure',
    pattern: /overall structure|structure of the text/i,
    reason: 'passage comprehension — text structure',
  },
  {
    taskType: 'paired texts',
    pattern: /\btext 2\b/i,
    reason: 'passage comprehension — paired-text viewpoint',
  },
  {
    taskType: 'inference',
    pattern: /most logically completes the text|most reasonably inferred|reasonable inference|most strongly supported by the text/i,
    reason: 'passage comprehension — inference',
  },
  {
    // Checked before evidence: the weaken/undermine/challenge verbs decide a
    // claim-evaluation read even when the stem starts "which finding" — the
    // two types share that opener, and the verb is what the student reasons
    // about.
    taskType: 'claim evaluation',
    pattern: /\b(weakens?|undermines?|challenges?)\b/i,
    reason: 'passage comprehension — evaluating a claim',
  },
  {
    taskType: 'evidence',
    pattern: /which finding|which quotation|most (directly |strongly )?(weaken|support|strengthen)s?|illustrates the claim|supports or weakens/i,
    reason: 'passage comprehension — evidence for or against a claim',
  },
  {
    taskType: 'detail or summary',
    pattern: /according to the text|best summarizes|based on the text/i,
    reason: 'passage comprehension — detail and summary',
  },
]

/**
 * The excluded task types whose stems name themselves. Checked before the
 * in-scope patterns and before the vocabulary edge rule, so a grammar or
 * transitions stem that also says "completes the text" keeps its own reason.
 */
const EXCLUDED_PATTERNS: ReadonlyArray<{ taskType: string; pattern: RegExp; reason: string }> = [
  {
    taskType: 'vocabulary',
    pattern: /most logical and precise word or phrase|most nearly (mean|suggests)|as used in the text/i,
    reason: 'vocabulary — word-in-context or word choice, not passage comprehension',
  },
  {
    taskType: 'grammar',
    pattern: /conventions of Standard English/i,
    reason: 'grammar and conventions, not passage comprehension',
  },
  {
    taskType: 'transitions',
    pattern: /most logical transition/i,
    reason: 'transitions — word choice, not passage comprehension',
  },
  {
    taskType: 'rhetorical synthesis',
    pattern: /information from the notes/i,
    reason: 'rhetorical synthesis from notes, not passage comprehension',
  },
]

/**
 * A stem pointing at a graph, table, chart, or figure. The export schema has
 * no structured chart field (verified against the real export), so detection
 * is text-level inference — and today no export carries flattened data
 * values, so every such stem quarantines. When a future export carries the
 * data, a structured field arrives with it and this check lifts for that
 * export's items.
 */
const SOURCE_INCOMPLETE_PATTERN = /\b(graph|chart|table|figure)\b/i

const SOURCE_INCOMPLETE_REASON =
  'source incomplete — the stem references a graph, table, chart, or figure, and the export carries no data for it, so there is nothing to reason from (source_incomplete)'

/**
 * The vocabulary edge rule: a stem can say "completes the text" and still be
 * vocabulary. Single-word or short-phrase options completing a blank are a
 * word choice; sentence-length options completing an argument are inference.
 * Deliberately never keyed on `_______` runs in the passage — those are
 * fill-in-the-blank stems on most real questions, not underline markup.
 */
const COMPLETES_THE_TEXT_PATTERN = /completes? the text/i

function optionsAreShortPhrases(options: ClassifierQuestion['options']): boolean {
  return options.every(
    (option) => option.text.trim().split(/\s+/).length <= SHORT_OPTION_MAX_WORDS,
  )
}

/**
 * The underline flag keys on the STEM referencing underlined text, then
 * checks the passage for markup (`<u>` tags). It is never keyed on
 * `_______` runs in the passage — those are fill-in-the-blank stems, not
 * underline markup, and would false-positive on most real questions.
 */
const STEM_REFERENCES_UNDERLINE = /underlin/i
const PASSAGE_HAS_UNDERLINE_MARKUP = /<u[\s>]/

/**
 * Classifies one question from its stem, passage, and options — the
 * exporter's domain label rides along as a secondary signal only.
 */
export function classifyReadingRelevance(question: ClassifierQuestion): ReadingRelevance {
  const { stem, passageText, options, domain } = question

  // Quarantine before any task-type read: a chart/table stem with no
  // flattened data is missing its source, whatever task it would have been.
  if (SOURCE_INCOMPLETE_PATTERN.test(stem)) {
    return { status: 'quarantined', matchedLabel: domain, reason: SOURCE_INCOMPLETE_REASON, taskType: 'source_incomplete' }
  }

  // The self-naming exclusions, before the reading patterns and the edge
  // rule — a grammar stem that says "completes the text" stays grammar.
  for (const excluded of EXCLUDED_PATTERNS) {
    if (excluded.pattern.test(stem)) {
      return { status: 'excluded', matchedLabel: domain, reason: excluded.reason, taskType: excluded.taskType }
    }
  }

  // The vocabulary edge rule: a "completes the text" stem over short-phrase
  // options is word choice, not argument completion.
  if (COMPLETES_THE_TEXT_PATTERN.test(stem) && optionsAreShortPhrases(options)) {
    return {
      status: 'excluded',
      matchedLabel: domain,
      reason: 'vocabulary — short-phrase options completing a blank, not passage comprehension',
      taskType: 'vocabulary',
    }
  }

  // The in-scope task types: the first pattern the stem hits decides.
  for (const reading of READING_TYPES) {
    if (reading.pattern.test(stem)) {
      const underlineMissing = STEM_REFERENCES_UNDERLINE.test(stem) && !PASSAGE_HAS_UNDERLINE_MARKUP.test(passageText)
      return {
        status: 'reading',
        matchedLabel: domain,
        reason: reading.reason,
        taskType: reading.taskType,
        ...(underlineMissing ? { underlineMissing } : {}),
      }
    }
  }

  // The safe failure mode: an unmatched stem is excluded quietly, never
  // analyzed and never shown to the student as a reading mistake.
  return {
    status: 'excluded',
    matchedLabel: domain,
    reason: 'the stem matches no known reading pattern (unrecognized_stem) — excluded rather than guessed into the reading scope',
    taskType: 'unrecognized_stem',
  }
}

/**
 * A stored question's relevance, re-classified on read from the question's
 * stored content — the item rows carry the stem, passage, and options, so
 * the current logic always decides. The import-time decision in the
 * questionMetadata JSON is an audit trail only: it is never consulted here,
 * which is what keeps pre-OD-19 rows (frozen under the content-hash re-upload
 * dedupe, with no migration) from shadowing newer rules.
 */
export function readingRelevanceOf(row: { stem: string; stimulus: string; options: string; domain: string }): ReadingRelevance {
  const optionTexts = JSON.parse(row.options) as string[]
  return classifyReadingRelevance({
    stem: row.stem,
    passageText: row.stimulus,
    options: optionTexts.map((text) => ({ text })),
    domain: row.domain,
  })
}
