/**
 * The analysis adapter interface. The app depends only on these shapes; a live
 * LLM provider later slots in behind the same contract (the fixture adapter
 * exists so the loop runs end to end without any API key).
 */
import type { ProbeTemplate, TaxonomyRelease } from '../../src/export/types'
import type { ItemRow } from '../db/schema'
import type { AnalysisRunStatus, HypothesisStatus } from '../db/enums'

/** Evidence span: where in the reflection a step grounds its claim. */
export interface EvidenceSpan {
  id: string
  /** Exact substring of the student's reflection text. */
  quote: string
  basis: string
}

export interface TraceStep {
  stepId: string
  description: string
  evidenceSpanIds: string[]
}

export interface HypothesisDraft {
  /** A CAUSE codebook id from the release ontology. */
  causeId: string
  status: HypothesisStatus
  evidenceSpanIds: string[]
  /** What tutoring would do next if this hypothesis were confirmed. */
  decisionIfSupported: string
}

/** What an adapter produces — the content of one immutable analysis run. */
export interface RunDraft {
  status: Extract<AnalysisRunStatus, 'complete' | 'failed'>
  modelId: string
  promptVersion: string
  evidenceSpans: EvidenceSpan[]
  steps: TraceStep[]
  hypotheses: HypothesisDraft[]
  /**
   * The mismatch type the adapter observed in the chosen-vs-key comparison,
   * classified against the release's ERR codebook — null for a correct answer
   * or a mismatch the adapter could not classify.
   */
  observedErr: ObservedErrDraft | null
  /** Feedback composed for the student; null on a failed run. */
  feedback: FeedbackDraft | null
  scopeLimit: string | null
  error: string | null
}

export interface ObservedErrDraft {
  /** An ERR codebook id from the release ontology. */
  errId: string
  /** Spans grounding the observation, when the adapter cited any. */
  evidenceSpanIds?: string[]
}

/** Feedback content per TRACE_Feedback's shape: valid-reasoning acknowledgement first. */
export interface FeedbackDraft {
  acknowledgement: string
  repair: string
  transfer: string
}

export interface AnalyzeInput {
  reflectionText: string
  item: ItemRow
  selected: string
  isCorrect: boolean
  release: TaxonomyRelease
  probeTemplates: ProbeTemplate[]
}

export interface AnalysisAdapter {
  analyze(input: AnalyzeInput): Promise<RunDraft>
}
