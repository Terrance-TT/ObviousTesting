/**
 * The guided-flow provider contract (OD-13 S3) — the brief's §10
 * FeedbackService. The fixture adapter (scripted demo content) and the live
 * Kimi adapter both live behind this one shape: a provider NEVER throws.
 * Every result — including a failure — carries the exact model id and prompt
 * version that produced it (the KimiAnalysisAdapter precedent), so records
 * stay like-for-like comparable and failures are diagnosable without exposing
 * raw model output to the student (A08).
 *
 * There is no fallback branch anywhere behind this contract: a demo session
 * is served by the fixture provider because the student chose demo at entry
 * (D2), a live session by the Kimi provider or by nothing (A15).
 */
import type { GuidedFeedbackStepPayload, GuidedSelectionProvenance, GuidedStepId } from '../types'
import { GuidedValidationError } from '../validators'
import type { GuidedGenerationRequest, GuidedReflectionProvenance } from '../validators'
import type { GuidedItemContent } from '../walkthrough'

/** The brief's §8 wire version for the generation contract. */
export const GUIDED_SCHEMA_VERSION = '1.0'

/** Why a generation did not produce a payload. Plain-language kinds — the UI maps each to its own copy. */
export type GuidedGenerationFailureKind = 'timeout' | 'service' | 'validation' | 'rate_limited' | 'configuration'

export interface GuidedGenerationFailure {
  kind: GuidedGenerationFailureKind
  /** Server-side diagnostic detail (truncated, credential-free); never rendered raw to the student. */
  message: string
  modelId: string
  promptVersion: string
  /** For rate_limited: when the session may retry, in milliseconds. */
  retryAfterMs?: number
}

export type GuidedProviderResult =
  | { ok: true; payload: GuidedFeedbackStepPayload }
  | { ok: false; failure: GuidedGenerationFailure }

/**
 * One step's generation: the request is the brief's §8 shape (S2's validated
 * contract); the step id names the single reasoning move being coached.
 */
export interface GuidedStepProvider {
  readonly modelId: string
  readonly promptVersion: string
  generate(request: GuidedGenerationRequest, stepId: GuidedStepId): Promise<GuidedProviderResult>
}

/**
 * Builds the brief's §8 generation request from the walkthrough's premise.
 * `attemptId` is the pseudonymous attempt id (the guided session's id — the
 * walkthrough is standalone and stores no attempt reference). No client
 * timestamps exist anywhere in this shape (D6): the server stamps exposure.
 */
export function buildGenerationRequest(input: {
  item: GuidedItemContent
  selectedAnswer: string
  selectionProvenance: GuidedSelectionProvenance
  studentReflection: string
  reflectionProvenance: GuidedReflectionProvenance
  attemptId: string
  policyVersion: string
}): GuidedGenerationRequest {
  return {
    schema_version: GUIDED_SCHEMA_VERSION,
    item_id: input.item.itemAlias,
    item_version: '1',
    attempt_id: input.attemptId,
    passageText: input.item.passage,
    stem: input.item.stem,
    options: input.item.options.map((option) => ({ label: option.label, text: option.text })),
    correctAnswer: input.item.correctAnswer,
    selectedAnswer: input.selectedAnswer,
    selectionProvenance: input.selectionProvenance,
    studentReflection: input.studentReflection,
    reflectionProvenance: input.reflectionProvenance,
    policy_version: input.policyVersion,
  }
}

/** Classifies a thrown error into the provider's typed failure shape, versions stamped. */
export function failureFrom(error: unknown, modelId: string, promptVersion: string): GuidedGenerationFailure {
  if (error instanceof GuidedValidationError) {
    return { kind: 'validation', message: error.message, modelId, promptVersion }
  }
  const name = error instanceof Error ? error.name : ''
  if (name === 'AbortError' || name === 'TimeoutError') {
    return { kind: 'timeout', message: 'The generation call was aborted at its time bound', modelId, promptVersion }
  }
  return { kind: 'service', message: error instanceof Error ? error.message : String(error), modelId, promptVersion }
}
