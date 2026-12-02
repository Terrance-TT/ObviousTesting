/**
 * Closed enums for every status/state column. Nothing else may be written to
 * these columns — free text never substitutes for an enum.
 *
 * Wherever "we don't know" is representable, exactly three distinct values
 * apply (locked decision, never merged):
 *   UNKNOWN        — asked or inferable, but could not be determined
 *   NOT_COLLECTED  — the app failed to capture it; a fixable defect
 *   NOT_APPLICABLE — the field does not apply in this context
 */

export const MISSING_DATA_STATES = ['UNKNOWN', 'NOT_COLLECTED', 'NOT_APPLICABLE'] as const
export type MissingDataState = (typeof MISSING_DATA_STATES)[number]

/** Whether a student was exposed to content — captured at the source, never reconstructed. */
export const EXPOSURE_STATES = ['SEEN', 'NOT_SEEN', ...MISSING_DATA_STATES] as const
export type ExposureState = (typeof EXPOSURE_STATES)[number]

export const ANALYSIS_RUN_STATUSES = ['running', 'complete', 'failed'] as const
export type AnalysisRunStatus = (typeof ANALYSIS_RUN_STATUSES)[number]

export const HYPOTHESIS_STATUSES = ['live', 'eliminated'] as const
export type HypothesisStatus = (typeof HYPOTHESIS_STATUSES)[number]

export const PROBE_TEMPLATE_VARIANTS = ['primary', 'optional'] as const
export type ProbeTemplateVariant = (typeof PROBE_TEMPLATE_VARIANTS)[number]

// 'deleted': captured, then plaintext destroyed by the deletion path (ciphertext
// retained). Distinct from NOT_COLLECTED, which would claim it was never captured.
export const PROBE_RESPONSE_STATES = ['captured', 'skipped', 'deleted', ...MISSING_DATA_STATES] as const
export type ProbeResponseState = (typeof PROBE_RESPONSE_STATES)[number]

export const AGE_BANDS = ['under-13', '13-17', '18-plus'] as const
export type AgeBand = (typeof AGE_BANDS)[number]
