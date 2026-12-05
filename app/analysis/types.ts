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

/** OD-12: where the student's reasoning began to diverge, with quotes verified against their sources. */
export interface FeedbackBreakdown {
  /** What the student was doing at the point of divergence. */
  location: string
  /** Why that step fails: why the keyed answer is right and the selection is wrong. */
  why: string
  /** Verbatim reflection quote, verified by substring match; null when unverified. */
  reflectionQuote: string | null
  /** Decisive passage wording, verified by substring match; null when unverified. */
  passageCitation: string | null
}

/** Feedback content per TRACE_Feedback's shape: valid-reasoning acknowledgement first. */
export interface FeedbackDraft {
  acknowledgement: string
  repair: string
  transfer: string
  /** OD-12: where reasoning began to diverge; absent on legacy drafts. */
  breakdown?: FeedbackBreakdown | null
}

export interface AnalyzeInput {
  /** Set by runAnalysis; the e2e chaos adapter uses it to count failed runs
   * for this reflection from the database (see app/analysis/e2eChaos.ts).
   * Optional metadata — real adapters never read it. */
  reflectionId?: string
  reflectionText: string
  item: ItemRow
  selected: string
  isCorrect: boolean
  release: TaxonomyRelease
  probeTemplates: ProbeTemplate[]
}

export interface AnalysisAdapter {
  analyze(input: AnalyzeInput): Promise<RunDraft>
  /**
   * OD-7: judge which ONE targeted hypothesis (if any) the probe response and
   * the student's reasoning support. This is the app's interpretation, never
   * the student's own choice — and the judgment's accuracy is unmeasured, so
   * every result is provisional research data. Output is one targeted cause id
   * or null (unresolved) — nothing else; adapters normalize every failure
   * (HTTP, parse, out-of-set id) to null rather than throwing.
   */
  judgeProbeSupport(input: ProbeJudgmentInput): Promise<ProbeJudgmentResult>
}

/** What a probe-judgment call carries: the probe turn's question and verbatim response, the reasoning text the run analyzed, and the targeted hypotheses (with student-facing labels) the judgment may pick from. */
export interface ProbeJudgmentInput {
  probeQuestion: string
  verbatimResponse: string
  reasoningText: string
  targetHypotheses: Array<{ causeId: string; label: string }>
  release: TaxonomyRelease
}

/** One targeted cause id, or null when the response stays unresolved. */
export type ProbeJudgmentResult = string | null
