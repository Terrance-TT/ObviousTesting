/**
 * The pattern layer — a pure aggregation over one student's already-stored
 * rows (OD-6 D3). No writes anywhere: patterns are computed on read, so
 * deletion needs no new redaction path and the only schema change is the
 * observed-ERR column the adapters already populate.
 *
 * Two separate layers, never merged:
 *   - observed ERR types: what the adapter classified in the chosen-vs-key
 *     comparison (observed fact about the answer);
 *   - live CAUSE hypotheses: what the analysis still holds open, counted
 *     across ALL analyzed questions regardless of answer correctness.
 *     Eliminated hypotheses never count.
 *
 * Elevation is within-student co-occurrence, never a taxonomy edge: an ERR
 * type whose recurrence crosses the threshold elevates the CAUSEs hypothesized
 * live in the same runs, labeled "observed co-occurrence" with the release
 * version recorded. The release forbids ERR→CAUSE edges; nothing here asserts
 * one.
 *
 * Deletion safety: redacted runs keep their taxonomy ids, statuses and span
 * references — only the student-echoing prose becomes the redaction marker —
 * so aggregation over redacted runs degrades (marker prose surfaces) but
 * never breaks, and counts survive.
 */
import type { AnalysisRunRow, ItemRow, ProbeTurnRow } from '../db/schema'
import type { EvidenceSpan, HypothesisDraft, ObservedErrDraft } from './types'

export const DEFAULT_PATTERN_THRESHOLD = 2
export const PATTERN_THRESHOLD_ENV_VAR = 'ORBIT_PATTERN_THRESHOLD'

/** The threshold is adjustable down to 1 (every live CAUSE and every observed ERR type is a candidate). */
export function patternThresholdFromEnv(env: Record<string, string | undefined> = process.env): number {
  const raw = env[PATTERN_THRESHOLD_ENV_VAR]
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_PATTERN_THRESHOLD
  }
  const parsed = Number.parseInt(raw, 10)
  if (Number.isNaN(parsed)) {
    return DEFAULT_PATTERN_THRESHOLD
  }
  return Math.max(parsed, 1)
}

/** One recurrence instance's context: conditions on the pattern, never gates. */
export interface PatternInstance {
  runId: string
  /** OP ids parsed from the item's boundaryTested free text. */
  opIds: string[]
  /** The evidence spans' stated basis (adapter prose, redaction marker included). */
  evidenceBases: string[]
  /** The run's own statement of what it could not determine. */
  scopeLimit: string | null
}

export interface ProbeEvidence {
  /** Turns whose recorded support names this candidate's cause. */
  supported: number
  /** Turns that named a support, but a different targeted hypothesis. */
  eliminated: number
  /** Turns that recorded no support (omitted, skipped, or deleted). */
  unresolved: number
}

export interface ElevatedCause {
  causeId: string
  /** Live-hypothesis count within the ERR candidate's supporting runs. */
  liveCount: number
  /** Co-occurrence label — deliberately never a taxonomy-edge claim. */
  label: 'observed co-occurrence'
  /** Release version of the newest supporting run. */
  releaseVersion: string
}

export interface ErrPattern {
  layer: 'observed-err'
  /** Epistemic status: an ERR type is an observed fact about the answer. */
  status: 'observed'
  signalId: string
  count: number
  supportingRunIds: string[]
  instances: PatternInstance[]
  opBreakdown: Record<string, number>
  probeEvidence: ProbeEvidence
  /** CAUSEs hypothesized live in the same runs — the co-occurrence elevation. */
  elevatedCauses: ElevatedCause[]
}

export interface CausePattern {
  layer: 'live-cause'
  /** Epistemic status: a live hypothesis is a provisional inference. */
  status: 'provisional inference'
  signalId: string
  count: number
  supportingRunIds: string[]
  instances: PatternInstance[]
  opBreakdown: Record<string, number>
  probeEvidence: ProbeEvidence
  /** Union of the supporting hypotheses' decisionIfSupported actions. */
  decisionsIfSupported: string[]
  /** Pairs whose items produced this CAUSE in this student's runs — the
   * co-occurrence heuristic for practice; taxonomy-pair links would replace
   * it in a future release (deferred workbook decision). */
  practicePairIds: string[]
}

export interface StudentPatterns {
  threshold: number
  completeAnalyses: number
  /** Runs (complete) that triggered at least one probe turn. */
  probesTriggered: number
  /** probesTriggered / completeAnalyses; null when there are no complete analyses. */
  probeRate: number | null
  errPatterns: ErrPattern[]
  causePatterns: CausePattern[]
}

export interface PatternRunInput {
  run: AnalysisRunRow
  /** The item the run analyzed; null when the chain is broken. */
  item: Pick<ItemRow, 'itemId' | 'pairId' | 'boundaryTested'> | null
  probeTurns: ProbeTurnRow[]
}

/** OP ids from the item's `boundaryTested` free text ("OP-VOICE vs OP-STANCE"). */
export function parseOpIdsFromBoundary(boundaryTested: string): string[] {
  return [...boundaryTested.matchAll(/OP-[A-Z0-9]+(?:-[A-Z0-9]+)*/g)].map((m) => m[0])
}

function parseJson<T>(json: string, runId: string, column: string): T {
  try {
    return JSON.parse(json) as T
  } catch (error) {
    throw new Error(`Run ${runId}: stored ${column} is not valid JSON: ${
      error instanceof Error ? error.message : String(error)
    }`)
  }
}

function observedErrOf(run: AnalysisRunRow): ObservedErrDraft | null {
  if (run.observedErr === null) {
    return null
  }
  return parseJson<ObservedErrDraft>(run.observedErr, run.id, 'observed_err')
}

function hypothesesOf(run: AnalysisRunRow): HypothesisDraft[] {
  return parseJson<HypothesisDraft[]>(run.hypotheses, run.id, 'hypotheses')
}

function evidenceBasesOf(run: AnalysisRunRow): string[] {
  const spans = parseJson<EvidenceSpan[]>(run.evidenceSpans, run.id, 'evidence_spans')
  return spans.map((span) => span.basis)
}

function instanceFor(run: PatternRunInput, bases: string[]): PatternInstance {
  return {
    runId: run.run.id,
    opIds: run.item ? parseOpIdsFromBoundary(run.item.boundaryTested) : [],
    evidenceBases: bases,
    scopeLimit: run.run.scopeLimit,
  }
}

function tallyOpIds(instances: PatternInstance[]): Record<string, number> {
  const tally: Record<string, number> = {}
  for (const instance of instances) {
    for (const opId of instance.opIds) {
      tally[opId] = (tally[opId] ?? 0) + 1
    }
  }
  return tally
}

/**
 * Probe evidence for a CAUSE: turns whose targeted hypotheses include the
 * cause, classified by what the response recorded as supported. A null
 * supportsHypothesis (omitted, ambiguous, skipped, or deleted) is unresolved.
 */
function causeProbeEvidence(turns: ProbeTurnRow[], causeId: string): ProbeEvidence {
  const evidence: ProbeEvidence = { supported: 0, eliminated: 0, unresolved: 0 }
  for (const turn of turns) {
    const targets = parseJson<string[]>(turn.targetHypotheses, turn.id, 'target_hypotheses')
    if (!targets.includes(causeId)) {
      continue
    }
    if (turn.supportsHypothesis === null) {
      evidence.unresolved += 1
    } else if (turn.supportsHypothesis === causeId) {
      evidence.supported += 1
    } else {
      evidence.eliminated += 1
    }
  }
  return evidence
}

/**
 * Probe evidence for an ERR candidate: turns in its supporting runs, judged
 * against the co-occurring causes the candidate elevates — supporting one of
 * them supports the pattern; naming a different targeted hypothesis does not.
 */
function errProbeEvidence(turns: ProbeTurnRow[], elevatedCauseIds: Set<string>): ProbeEvidence {
  const evidence: ProbeEvidence = { supported: 0, eliminated: 0, unresolved: 0 }
  for (const turn of turns) {
    if (turn.supportsHypothesis === null) {
      evidence.unresolved += 1
    } else if (elevatedCauseIds.has(turn.supportsHypothesis)) {
      evidence.supported += 1
    } else {
      evidence.eliminated += 1
    }
  }
  return evidence
}

/**
 * Aggregates one student's runs into candidate patterns. Pure: takes rows and
 * a threshold, returns a view model, writes nothing.
 */
export function aggregatePatterns(inputs: PatternRunInput[], threshold: number): StudentPatterns {
  const complete = inputs.filter((input) => input.run.status === 'complete')
  const probesTriggered = complete.filter((input) => input.probeTurns.length > 0).length

  // Layer 1 — observed ERR types. Failed runs carry no observation; every
  // complete run with a classification counts, deduped per run.
  const errRuns = new Map<string, PatternRunInput[]>()
  for (const input of complete) {
    const observed = observedErrOf(input.run)
    if (observed === null) {
      continue
    }
    const group = errRuns.get(observed.errId) ?? []
    if (!group.some((existing) => existing.run.id === input.run.id)) {
      group.push(input)
    }
    errRuns.set(observed.errId, group)
  }

  // Layer 2 — live CAUSE hypotheses across ALL analyzed questions, correct or
  // not; eliminated hypotheses never count. Deduped per run per cause.
  const causeRuns = new Map<string, PatternRunInput[]>()
  for (const input of complete) {
    for (const hypothesis of hypothesesOf(input.run)) {
      if (hypothesis.status !== 'live') {
        continue
      }
      const group = causeRuns.get(hypothesis.causeId) ?? []
      if (!group.some((existing) => existing.run.id === input.run.id)) {
        group.push(input)
      }
      causeRuns.set(hypothesis.causeId, group)
    }
  }

  const allTurns = inputs.flatMap((input) => input.probeTurns)

  const causePatterns: CausePattern[] = [...causeRuns.entries()]
    .filter(([, group]) => group.length >= threshold)
    .map(([causeId, group]) => {
      const instances = group.map((input) => instanceFor(input, evidenceBasesOf(input.run)))
      const decisions = [
        ...new Set(
          group.flatMap((input) =>
            hypothesesOf(input.run)
              .filter((h) => h.status === 'live' && h.causeId === causeId)
              .map((h) => h.decisionIfSupported),
          ),
        ),
      ]
      return {
        layer: 'live-cause' as const,
        status: 'provisional inference' as const,
        signalId: causeId,
        count: group.length,
        supportingRunIds: group.map((input) => input.run.id),
        instances,
        opBreakdown: tallyOpIds(instances),
        probeEvidence: causeProbeEvidence(allTurns, causeId),
        decisionsIfSupported: decisions,
        practicePairIds: [...new Set(group.flatMap((input) => (input.item ? [input.item.pairId] : [])))],
      }
    })

  const errPatterns: ErrPattern[] = [...errRuns.entries()]
    .filter(([, group]) => group.length >= threshold)
    .map(([errId, group]) => {
      const instances = group.map((input) => instanceFor(input, evidenceBasesOf(input.run)))
      // Elevation: the CAUSEs hypothesized live in these same runs, with the
      // newest supporting run's release version recorded on the label.
      const liveByCause = new Map<string, number>()
      for (const input of group) {
        for (const hypothesis of hypothesesOf(input.run)) {
          if (hypothesis.status !== 'live') {
            continue
          }
          liveByCause.set(hypothesis.causeId, (liveByCause.get(hypothesis.causeId) ?? 0) + 1)
        }
      }
      const releaseVersion = group[0]!.run.taxonomyRelease
      const elevatedCauseIds = new Set(liveByCause.keys())
      const turnsInSupportingRuns = group.flatMap((input) => input.probeTurns)
      return {
        layer: 'observed-err' as const,
        status: 'observed' as const,
        signalId: errId,
        count: group.length,
        supportingRunIds: group.map((input) => input.run.id),
        instances,
        opBreakdown: tallyOpIds(instances),
        probeEvidence: errProbeEvidence(turnsInSupportingRuns, elevatedCauseIds),
        elevatedCauses: [...liveByCause.entries()].map(([causeId, liveCount]) => ({
          causeId,
          liveCount,
          label: 'observed co-occurrence' as const,
          releaseVersion,
        })),
      }
    })

  return {
    threshold,
    completeAnalyses: complete.length,
    probesTriggered,
    probeRate: complete.length > 0 ? probesTriggered / complete.length : null,
    errPatterns,
    causePatterns,
  }
}
