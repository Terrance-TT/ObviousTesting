/**
 * Strict validators for the U04 guided flow (OD-13 S2), following the
 * parseModelDraft precedent (app/analysis/kimi.ts:268+): hand-rolled, throws
 * on any shape violation, rejects invented ids, never repairs. A rejected
 * payload is a typed failure the caller records — raw model output and raw
 * parse errors never reach the student (A08). No schema library.
 */
import { GUIDED_PROVENANCES, GUIDED_STEP_IDS } from './types'
import type { GuidedFeedbackStepPayload, GuidedSelectionProvenance, GuidedStepId } from './types'

/** Typed rejection: carries the failing field so logs stay useful and student-facing copy stays plain. */
export class GuidedValidationError extends Error {
  constructor(
    message: string,
    public readonly field: string,
  ) {
    super(message)
    this.name = 'GuidedValidationError'
  }
}

function expectObject(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new GuidedValidationError(`${field} must be an object`, field)
  }
  return value as Record<string, unknown>
}

function expectNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new GuidedValidationError(`${field} must be a non-empty string`, field)
  }
  return value
}

function expectStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) {
    throw new GuidedValidationError(`${field} must be an array`, field)
  }
  return value.map((entry, i) => expectNonEmptyString(entry, `${field}[${i}]`))
}

function expectEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new GuidedValidationError(`${field} must be one of: ${allowed.join(', ')}`, field)
  }
  return value as T
}

/**
 * Parses a generated step payload from raw JSON text. A malformed JSON body
 * becomes a typed GuidedValidationError — never a raw SyntaxError (A08).
 */
export function parseGeneratedStepPayloadJson(content: string): GuidedFeedbackStepPayload {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    throw new GuidedValidationError('Generated feedback is not valid JSON', 'payload')
  }
  return validateStepPayload(parsed)
}

/**
 * Validates one step's generated coaching payload against the brief's §8
 * steps[] contract. Invented step ids are rejected, not repaired — a payload
 * for an unknown step would show content no step asked for.
 */
export function validateStepPayload(raw: unknown): GuidedFeedbackStepPayload {
  const parsed = expectObject(raw, 'payload')
  const id = expectEnum(parsed.id, GUIDED_STEP_IDS, 'payload.id') as GuidedStepId
  const title = expectNonEmptyString(parsed.title, 'payload.title')
  const body = expectNonEmptyString(parsed.body, 'payload.body')
  const evidenceIds = expectStringArray(parsed.evidence_ids, 'payload.evidence_ids')
  const allowedActions = expectStringArray(parsed.allowed_actions, 'payload.allowed_actions')
  const correctTarget =
    parsed.correct_target === null || parsed.correct_target === undefined
      ? null
      : expectNonEmptyString(parsed.correct_target, 'payload.correct_target')
  return { id, title, body, evidence_ids: evidenceIds, allowed_actions: allowedActions, correct_target: correctTarget }
}

/** The brief's §8 reflection-provenance values. */
export const REFLECTION_PROVENANCES = ['original', 'retrospective', 'paraphrase'] as const
export type GuidedReflectionProvenance = (typeof REFLECTION_PROVENANCES)[number]

/** The brief's §8 generation request. Timestamps are absent by design (D6):
 * the server stamps exposure, and any `*At` key is a rejected contract violation. */
export interface GuidedGenerationRequest {
  schema_version: string
  item_id: string
  item_version: string
  attempt_id: string
  passageText: string
  stem: string
  options: { label: string; text: string }[]
  correctAnswer: string
  selectedAnswer: string
  selectionProvenance: GuidedSelectionProvenance
  studentReflection: string
  reflectionProvenance: GuidedReflectionProvenance
  policy_version: string
}

/**
 * Validates the brief's §8 generation request. Option keys are checked against
 * the request's own labels — an invalid option key (invented or mis-cased) is
 * rejected here, before any provider call.
 */
export function parseGenerationRequest(raw: unknown): GuidedGenerationRequest {
  const parsed = expectObject(raw, 'request')
  for (const key of Object.keys(parsed)) {
    if (/At$/.test(key)) {
      throw new GuidedValidationError(`request does not accept client-supplied timestamps ("${key}"); the server stamps all times`, key)
    }
  }
  const options = parseOptions(parsed.options)
  const labels = new Set(options.map((o) => o.label))
  const selectedAnswer = expectEnum(parsed.selectedAnswer, [...labels], 'request.selectedAnswer')
  const correctAnswer = expectEnum(parsed.correctAnswer, [...labels], 'request.correctAnswer')
  return {
    schema_version: expectNonEmptyString(parsed.schema_version, 'request.schema_version'),
    item_id: expectNonEmptyString(parsed.item_id, 'request.item_id'),
    item_version: expectNonEmptyString(parsed.item_version, 'request.item_version'),
    attempt_id: expectNonEmptyString(parsed.attempt_id, 'request.attempt_id'),
    passageText: expectNonEmptyString(parsed.passageText, 'request.passageText'),
    stem: expectNonEmptyString(parsed.stem, 'request.stem'),
    options,
    correctAnswer,
    selectedAnswer,
    selectionProvenance: expectEnum(parsed.selectionProvenance, GUIDED_PROVENANCES, 'request.selectionProvenance'),
    studentReflection: expectNonEmptyString(parsed.studentReflection, 'request.studentReflection'),
    reflectionProvenance: expectEnum(parsed.reflectionProvenance, REFLECTION_PROVENANCES, 'request.reflectionProvenance'),
    policy_version: expectNonEmptyString(parsed.policy_version, 'request.policy_version'),
  }
}

function parseOptions(value: unknown): { label: string; text: string }[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new GuidedValidationError('request.options must be a non-empty array', 'request.options')
  }
  return value.map((entry, i) => {
    const option = expectObject(entry, `request.options[${i}]`)
    return {
      label: expectNonEmptyString(option.label, `request.options[${i}].label`),
      text: expectNonEmptyString(option.text, `request.options[${i}].text`),
    }
  })
}

/** One immutable evidence source: a stored id and the text quotes may verify against. */
export interface GuidedEvidenceSource {
  id: string
  text: string
}

/**
 * EvidenceRegistry (brief §10): the immutable item and reflection versions
 * with their quote ids/spans. Blocks any generated reference that does not
 * resolve against stored evidence (A08) — an unverified reference never
 * reaches the display layer.
 */
export class EvidenceRegistry {
  private readonly sources: ReadonlyMap<string, string>

  constructor(sources: readonly GuidedEvidenceSource[]) {
    if (sources.length === 0) {
      throw new GuidedValidationError('EvidenceRegistry needs at least one evidence source', 'evidence')
    }
    const map = new Map<string, string>()
    for (const source of sources) {
      expectNonEmptyString(source.id, 'evidence.id')
      expectNonEmptyString(source.text, `evidence[${source.id}].text`)
      if (map.has(source.id)) {
        throw new GuidedValidationError(`Duplicate evidence id "${source.id}"`, 'evidence.id')
      }
      map.set(source.id, source.text)
    }
    this.sources = map
  }

  /** The stored text behind an evidence id; an invented id is rejected (A08). */
  requireEvidence(id: string): string {
    const text = this.sources.get(id)
    if (text === undefined) {
      throw new GuidedValidationError(`Unknown evidence id "${id}" — not in the stored evidence`, 'evidence_ids')
    }
    return text
  }

  /**
   * Verifies a generated quotation against one stored source. Case-folds and
   * collapses whitespace (the normalizeForQuoteMatch precedent) so a quote
   * still verifies across line-wrapping differences; anything else is
   * rejected, never silently displayed (A08). Unlike the OD-12 drop-and-replace
   * exception, guided demo payloads have no cosmetic-quote slack: a mismatch
   * here is a rejected payload.
   */
  verifyQuote(quote: string, sourceId: string): string {
    const source = this.requireEvidence(sourceId)
    const normalized = quote.toLowerCase().replace(/\s+/g, ' ').trim()
    if (normalized === '' || !source.toLowerCase().replace(/\s+/g, ' ').includes(normalized)) {
      throw new GuidedValidationError(`Quote does not verify against evidence "${sourceId}"`, 'quote')
    }
    return quote
  }

  /** Validates that every evidence id in a payload resolves. */
  validatePayloadReferences(payload: GuidedFeedbackStepPayload): void {
    for (const id of payload.evidence_ids) {
      this.requireEvidence(id)
    }
  }

  /**
   * Verifies every double-quoted span in generated prose against the stored
   * sources (A08): a quotation the model wrapped in quote marks must be exact
   * stored text — an invented or altered quote is a rejected payload, never
   * displayed. Single quotes/apostrophes are prose, not quotations, and are
   * not scanned.
   */
  verifyPayloadQuotes(body: string): void {
    const spans = body.match(/[“"][^“”"]+[”"]/g) ?? []
    for (const span of spans) {
      const normalized = span.slice(1, -1).toLowerCase().replace(/\s+/g, ' ').trim()
      const verified = [...this.sources.values()].some(
        (text) => normalized !== '' && text.toLowerCase().replace(/\s+/g, ' ').includes(normalized),
      )
      if (!verified) {
        throw new GuidedValidationError('Generated prose quotes text that does not verify against stored evidence', 'quote')
      }
    }
  }
}
