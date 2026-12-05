/**
 * OD-18 — the reading-relevance classification. Everything still uploads and
 * grades exactly as before; this decides only which questions require
 * reflection and enter analysis. Classification happens once, at import,
 * from the exporter's verbatim domain field against this labeled table —
 * the verbatim-domain decision's pattern: the label is stored (here, as the
 * reason), never remapped or rewritten. The table's rows are grounded in the
 * sample export (fl_TG7jVYbg: 26 captured Reading-and-Writing questions,
 * 12 distinct domain labels). A future export with a new domain needs one
 * table row; anything unlisted classifies as 'unknown' — included in the
 * reading scope (the section gate already excludes non-R&W sections) and
 * flagged for review.
 */

/** 'reading' = in scope; 'excluded' = not reading; 'unknown' = not in the table: included, flagged. */
export type ReadingRelevanceStatus = 'reading' | 'excluded' | 'unknown'

export interface ReadingRelevance {
  status: ReadingRelevanceStatus
  /** The verbatim domain label this classification matched — the reason. */
  matchedLabel: string
  /** A student-visible explanation, shown on the results screen's excluded group. */
  reason: string
}

/** The reading scope's single question: does this question require reflection and enter analysis? */
export function isReadingScope(relevance: ReadingRelevance): boolean {
  return relevance.status !== 'excluded'
}

const READING_REASON = 'passage-based reading comprehension'

/**
 * The READING rows — passage-based comprehension requiring analysis.
 */
const READING_DOMAINS: Readonly<Record<string, string>> = {
  Evidence: READING_REASON,
  'Passage As A Whole': READING_REASON,
  'Detail & Inference': READING_REASON,
  'Sentence Function': READING_REASON,
}

/**
 * The EXCLUDED rows — why each verbatim label is not reading:
 * Vocabulary is Adam's explicit exclusion; Logical Completion and Transitions
 * carry the word-choice-in-context stem ('most logical and precise word')
 * the Vocabulary exclusion covers; the rest are grammar, conventions, and
 * synthesis, not passage comprehension.
 */
const EXCLUDED_DOMAINS: Readonly<Record<string, string>> = {
  Vocabulary: 'vocabulary — word-in-context, not passage comprehension',
  'Logical Completion': 'word-choice-in-context — the same "most logical and precise word" stem as vocabulary',
  Transitions: 'word-choice-in-context — the same "most logical and precise word" stem as vocabulary',
  'Grammar All': 'grammar and conventions, not passage comprehension',
  'Misplaced Modifiers': 'grammar and conventions, not passage comprehension',
  'Verb Tense': 'grammar and conventions, not passage comprehension',
  'Restrictive Vs Nonrestrictive': 'grammar and conventions, not passage comprehension',
  'Bulleted Points': 'bullet-point synthesis, not passage comprehension',
}

/**
 * Classifies one question from its verbatim domain label. Unknown domains
 * (not in the table) are included in the reading scope and flagged for
 * review — never silently dropped, never guessed into a bucket.
 */
export function classifyReadingRelevance(domain: string): ReadingRelevance {
  const readingReason = READING_DOMAINS[domain]
  if (readingReason !== undefined) {
    return { status: 'reading', matchedLabel: domain, reason: readingReason }
  }
  const excludedReason = EXCLUDED_DOMAINS[domain]
  if (excludedReason !== undefined) {
    return { status: 'excluded', matchedLabel: domain, reason: excludedReason }
  }
  return {
    status: 'unknown',
    matchedLabel: domain,
    reason: `"${domain}" is not in the domain table — included in the reading scope and flagged for review`,
  }
}

/**
 * A stored question's relevance, reading it off the import-time decision.
 * Uploads imported before OD-18 carry no readingRelevance field; they are
 * classified on read from their stored verbatim domain — the same table,
 * the same result, no migration.
 */
export function readingRelevanceOf(meta: { domain: string; readingRelevance?: ReadingRelevance }): ReadingRelevance {
  return meta.readingRelevance ?? classifyReadingRelevance(meta.domain)
}
