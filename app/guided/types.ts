/**
 * Shared types for the U04 guided walkthrough (OD-13). The five steps and the
 * completion position are closed enums; the student-facing payload mirrors the
 * brief's generation-response `steps[]` verbatim (snake_case wire keys), so a
 * stored payload is exactly what was validated and shown — a record, not a
 * rendering decision. OP/ERR/CAUSE/TRACE/PROBE vocabulary stays internal and
 * never appears in anything stored here.
 */

/** The five reasoning moves, one per screen, in walkthrough order. */
export const GUIDED_STEP_IDS = ['passage', 'implication', 'reflection', 'shift', 'correction'] as const
export type GuidedStepId = (typeof GUIDED_STEP_IDS)[number]

/** A walkthrough position: one of the five steps, or the completed state. */
export type GuidedPosition = GuidedStepId | 'completion'

export const GUIDED_POSITIONS = [...GUIDED_STEP_IDS, 'completion'] as const

/** Demo (scripted fixture) or live (Kimi) — chosen explicitly at entry, never inferred. */
export const GUIDED_MODES = ['demo', 'live'] as const
export type GuidedMode = (typeof GUIDED_MODES)[number]

/** How a stored selection came to be: the original answer is inferred from the
 * student's reflection; the revised answer is confirmed by the student (brief §8). */
export const GUIDED_PROVENANCES = ['inferred_from_reflection', 'confirmed'] as const
export type GuidedSelectionProvenance = (typeof GUIDED_PROVENANCES)[number]

/** One validated, student-facing step payload (brief §8 generation response, `steps[]`). */
export interface GuidedFeedbackStepPayload {
  id: GuidedStepId
  title: string
  body: string
  /** Verified evidence references — every id must resolve against stored evidence. */
  evidence_ids: string[]
  allowed_actions: string[]
  correct_target: string | null
}
