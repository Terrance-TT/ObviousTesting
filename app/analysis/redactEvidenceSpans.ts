/**
 * Deletion-path redaction for evidence spans. A span's quote is a verbatim
 * substring of the student's reflection — student content, so after account
 * deletion it must not be retrievable from any stored run. Each quote is
 * replaced with a marker; span ids and basis stay, so steps and hypotheses
 * still resolve and the run remains queryable. The verbatim text itself
 * survives only encrypted, in reflections.text_encrypted — re-encrypting the
 * quote would duplicate ciphertext for no additional recovery.
 */

import type { EvidenceSpan } from './types'

export const EVIDENCE_QUOTE_REDACTED = '[quote removed by account deletion]'

/**
 * Pure: takes the stored evidence_spans JSON of one analysis run and returns
 * the redacted JSON to write back. Throws on anything it cannot parse — a
 * malformed record is never silently passed through unredacted.
 */
export function redactEvidenceSpansJson(evidenceSpansJson: string): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(evidenceSpansJson)
  } catch (error) {
    throw new Error(`Stored evidence_spans is not valid JSON; refusing to redact a record we cannot parse: ${
      error instanceof Error ? error.message : String(error)
    }`)
  }
  if (!Array.isArray(parsed)) {
    throw new Error('Stored evidence_spans is not an array; refusing to redact a record we cannot parse')
  }
  const spans = parsed as EvidenceSpan[]
  return JSON.stringify(spans.map((span) => ({ ...span, quote: EVIDENCE_QUOTE_REDACTED })))
}
