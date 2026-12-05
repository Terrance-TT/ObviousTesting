/**
 * OD-18 unit tests — the reading-relevance mapping table and its UNKNOWN
 * default. The table's ground truth is the sample export (fl_TG7jVYbg: 26
 * captured Reading-and-Writing questions carrying 12 distinct verbatim domain
 * labels); every one of those labels must classify as reading or excluded —
 * never as unknown — and the UNKNOWN default must include and flag.
 */
import { describe, expect, it } from 'vitest'
import { classifyReadingRelevance, isReadingScope, readingRelevanceOf } from '../app/upload/readingRelevance'

/** Every verbatim domain label in the sample export, from inspection. */
const SAMPLE_DOMAINS = [
  'Vocabulary',
  'Evidence',
  'Restrictive Vs Nonrestrictive',
  'Logical Completion',
  'Grammar All',
  'Bulleted Points',
  'Passage As A Whole',
  'Sentence Function',
  'Detail & Inference',
  'Misplaced Modifiers',
  'Verb Tense',
  'Transitions',
]

const READING_DOMAINS = ['Evidence', 'Passage As A Whole', 'Detail & Inference', 'Sentence Function']

const EXCLUDED_DOMAINS = [
  'Vocabulary',
  'Logical Completion',
  'Transitions',
  'Grammar All',
  'Misplaced Modifiers',
  'Verb Tense',
  'Restrictive Vs Nonrestrictive',
  'Bulleted Points',
]

describe('the reading-relevance mapping table', () => {
  it.each(READING_DOMAINS)('classifies verbatim label "%s" as reading', (domain) => {
    const relevance = classifyReadingRelevance(domain)
    expect(relevance.status).toBe('reading')
    expect(relevance.matchedLabel).toBe(domain)
    expect(relevance.reason).toBeTruthy()
    expect(isReadingScope(relevance)).toBe(true)
  })

  it.each(EXCLUDED_DOMAINS)('classifies verbatim label "%s" as excluded with the matched label as reason', (domain) => {
    const relevance = classifyReadingRelevance(domain)
    expect(relevance.status).toBe('excluded')
    expect(relevance.matchedLabel).toBe(domain)
    expect(relevance.reason).toBeTruthy()
    expect(isReadingScope(relevance)).toBe(false)
  })

  it('covers every domain label the sample export carries — none can fall through to unknown', () => {
    for (const domain of SAMPLE_DOMAINS) {
      expect(classifyReadingRelevance(domain).status, domain).not.toBe('unknown')
    }
  })

  it('classifies exactly the sample split: 4 reading, 8 excluded', () => {
    const statuses = SAMPLE_DOMAINS.map((d) => classifyReadingRelevance(d).status)
    expect(statuses.filter((s) => s === 'reading')).toHaveLength(4)
    expect(statuses.filter((s) => s === 'excluded')).toHaveLength(8)
  })

  it('matches labels exactly — a near-miss casing is unknown, not a silent remap', () => {
    expect(classifyReadingRelevance('vocabulary').status).toBe('unknown')
    expect(classifyReadingRelevance('EVIDENCE').status).toBe('unknown')
  })
})

describe('the UNKNOWN default', () => {
  it('includes an unlisted domain in the reading scope and flags it for review', () => {
    const relevance = classifyReadingRelevance('Rhetorical Synthesis')
    expect(relevance.status).toBe('unknown')
    expect(relevance.matchedLabel).toBe('Rhetorical Synthesis')
    expect(relevance.reason).toMatch(/not in the domain table/)
    expect(relevance.reason).toMatch(/flagged for review/)
    // Include: the section gate already keeps non-R&W sections out.
    expect(isReadingScope(relevance)).toBe(true)
  })
})

describe('readingRelevanceOf — the stored decision and its legacy fallback', () => {
  it('returns the stored import-time decision when present', () => {
    const stored = { status: 'excluded' as const, matchedLabel: 'Vocabulary', reason: 'vocabulary — word-in-context, not passage comprehension' }
    expect(readingRelevanceOf({ domain: 'Evidence', readingRelevance: stored })).toBe(stored)
  })

  it('classifies on read for legacy rows with no stored decision — same table, no migration', () => {
    expect(readingRelevanceOf({ domain: 'Transitions' }).status).toBe('excluded')
    expect(readingRelevanceOf({ domain: 'Evidence' }).status).toBe('reading')
  })
})
