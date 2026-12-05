/**
 * Deletion-path redaction for stored analysis runs. Two kinds of content in a
 * run can carry the student's own words after deletion: the evidence spans,
 * which quote the reflection verbatim, and the adapter's generated prose —
 * step descriptions, hypothesis next-actions, feedback, the scope limit —
 * which can echo the reflection's phrasing. Both are replaced with markers in
 * full: no substring or n-gram scrubbing, because a full-field replacement
 * trivially guarantees that no verbatim or near-verbatim reflection text stays
 * retrievable. Structural fields — run ids, taxonomy/model/prompt versions,
 * span ids and basis, statuses — stay, so steps and hypotheses still resolve
 * and runs remain queryable and structurally comparable. The verbatim text
 * itself survives only encrypted, in reflections.text_encrypted — re-encrypting
 * it elsewhere would duplicate ciphertext for no additional recovery.
 */

import type { EvidenceSpan, HypothesisDraft, TraceStep, FeedbackDraft } from './types'
import type { GuidedFeedbackStepPayload } from '../guided/types'

export const EVIDENCE_QUOTE_REDACTED = '[quote removed by account deletion]'
export const RUN_FREE_TEXT_REDACTED = '[analysis text removed by account deletion]'

/**
 * Pure: takes the stored evidence_spans JSON of one analysis run and returns
 * the redacted JSON to write back. Throws on anything it cannot parse — a
 * malformed record is never silently passed through unredacted.
 */
export function redactEvidenceSpansJson(evidenceSpansJson: string): string {
  const spans = parseStoredArray<EvidenceSpan>(evidenceSpansJson, 'evidence_spans')
  return JSON.stringify(spans.map((span) => ({ ...span, quote: EVIDENCE_QUOTE_REDACTED })))
}

/** Pure: redacts each step's generated description; step ids and span refs stay. */
export function redactStepsJson(stepsJson: string): string {
  const steps = parseStoredArray<TraceStep>(stepsJson, 'steps')
  return JSON.stringify(steps.map((step) => ({ ...step, description: RUN_FREE_TEXT_REDACTED })))
}

/** Pure: redacts each hypothesis's generated next action; cause ids, statuses and span refs stay. */
export function redactHypothesesJson(hypothesesJson: string): string {
  const hypotheses = parseStoredArray<HypothesisDraft>(hypothesesJson, 'hypotheses')
  return JSON.stringify(hypotheses.map((h) => ({ ...h, decisionIfSupported: RUN_FREE_TEXT_REDACTED })))
}

/** Pure: redacts the generated feedback prose; null stays null (failed runs carry no feedback).
 * OD-12: breakdown is redacted explicitly, all four sub-fields — the spread below preserves
 * unknown fields, so a breakdown added to the shape without being named here would survive
 * deletion carrying verbatim reflection quotes and passage citations (the PR #5/#8 leak class). */
export function redactFeedbackJson(feedbackJson: string | null): string | null {
  if (feedbackJson === null) {
    return null
  }
  const feedback = parseStoredObject<FeedbackDraft>(feedbackJson, 'feedback')
  return JSON.stringify({
    ...feedback,
    acknowledgement: RUN_FREE_TEXT_REDACTED,
    repair: RUN_FREE_TEXT_REDACTED,
    transfer: RUN_FREE_TEXT_REDACTED,
    breakdown: feedback.breakdown
      ? {
          location: RUN_FREE_TEXT_REDACTED,
          why: RUN_FREE_TEXT_REDACTED,
          reflectionQuote: EVIDENCE_QUOTE_REDACTED,
          passageCitation: RUN_FREE_TEXT_REDACTED,
        }
      : null,
  })
}

/** Pure: the scope limit is adapter-generated prose on the run row, so it is redacted too. */
export function redactScopeLimit(scopeLimit: string | null): string | null {
  return scopeLimit === null ? null : RUN_FREE_TEXT_REDACTED
}

/**
 * Pure: redacts each step's generated coaching in a guided feedback payload
 * (OD-13) — title and body can echo the student's reflection or the passage;
 * ids, evidence references, allowed actions and the correction target are
 * structural and stay, so a redacted payload remains inspectable. The same
 * leak-class rule as the run feedback above: a prose field added to the
 * guided payload shape must be named here or it survives deletion.
 */
export function redactGuidedFeedbackPayloadJson(payloadJson: string): string {
  const step = parseStoredObject<GuidedFeedbackStepPayload>(payloadJson, 'guided feedback payload')
  if (Array.isArray(step)) {
    throw new Error('Stored guided feedback payload is an array where a step object was expected; refusing to redact a record we cannot parse')
  }
  return JSON.stringify({ ...step, title: RUN_FREE_TEXT_REDACTED, body: RUN_FREE_TEXT_REDACTED })
}

function parseStoredObject<T>(json: string, column: string): T {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (error) {
    throw new Error(`Stored ${column} is not valid JSON; refusing to redact a record we cannot parse: ${
      error instanceof Error ? error.message : String(error)
    }`)
  }
  if (parsed === null || typeof parsed !== 'object') {
    throw new Error(`Stored ${column} is not an object; refusing to redact a record we cannot parse`)
  }
  return parsed as T
}

function parseStoredArray<T>(json: string, column: string): T[] {
  const parsed = parseStoredObject<unknown>(json, column)
  if (!Array.isArray(parsed)) {
    throw new Error(`Stored ${column} is not an array; refusing to redact a record we cannot parse`)
  }
  return parsed as T[]
}
