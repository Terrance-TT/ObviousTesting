/**
 * The validation dashboard's derivation layer (OD-10 Deliverable 2): read-only
 * aggregation over the rows PR 1 made trustworthy. Pure — takes rows and a
 * threshold, returns view models, writes nothing, so deletion needs no new
 * redaction path here either.
 *
 * The per-student pattern judgment is NOT re-implemented: it delegates to the
 * same `aggregatePatterns` call the per-student pattern view renders (D8), so
 * the dashboard and the inspector can never disagree about what crossed the
 * threshold. What this layer adds is time — first support, most recent
 * support, and the gaps between consecutive supporting runs, derived at read
 * time from `analysis_runs.createdAt` — and the cohort rollup, which is
 * strictly aggregate: signal ids and counts, never student content.
 */
import { aggregatePatterns, type PatternRunInput, type StudentPatterns } from './patterns'

/** The two pattern layers, mirroring ErrPattern/CausePattern's discriminant. */
export type PatternLayer = 'observed-err' | 'live-cause'

/**
 * Time-to-recurrence for one at-threshold pattern: derived from the stored
 * run timestamps, ordered oldest first. No write-time bookkeeping — the
 * inspector's runs already carry everything this needs.
 */
export interface PatternRecurrence {
  layer: PatternLayer
  signalId: string
  count: number
  /** Supporting run ids ordered by createdAt ascending. */
  supportingRunIds: string[]
  firstSupportAt: string
  mostRecentSupportAt: string
  /** Milliseconds between each pair of consecutive supporting runs. */
  gapsMs: number[]
  /** mostRecentSupportAt − firstSupportAt, in milliseconds. */
  spanMs: number
}

/** One student's validation view: evidence accumulation plus at-threshold patterns. */
export interface StudentValidation {
  studentId: string
  /** Null for a deleted student — renders redacted, never the alias. */
  alias: string | null
  deleted: boolean
  attemptsCompleted: number
  /** The shared judgment: exactly what aggregatePatterns returns for these rows. */
  patterns: StudentPatterns
  recurrence: PatternRecurrence[]
}

/** One cohort rollup row: how many students crossed the threshold on a pattern. */
export interface CohortPatternRow {
  layer: PatternLayer
  signalId: string
  studentsAtThreshold: number
}

function runTimestampsById(inputs: PatternRunInput[]): Map<string, string> {
  return new Map(inputs.map((input) => [input.run.id, input.run.createdAt]))
}

/**
 * Derives one pattern's recurrence from its supporting runs' stored
 * timestamps. Returns null only if a supporting run's row is unreachable
 * (cannot happen for rows aggregatePatterns itself grouped) — never guesses.
 */
export function recurrenceForPattern(
  layer: PatternLayer,
  signalId: string,
  supportingRunIds: string[],
  createdAtById: Map<string, string>,
): PatternRecurrence | null {
  const ordered = supportingRunIds
    .map((runId) => ({ runId, createdAt: createdAtById.get(runId) }))
    .filter((entry): entry is { runId: string; createdAt: string } => entry.createdAt !== undefined)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  if (ordered.length === 0) {
    return null
  }
  const times = ordered.map((entry) => new Date(entry.createdAt).getTime())
  const gapsMs: number[] = []
  for (let i = 1; i < times.length; i += 1) {
    gapsMs.push(times[i]! - times[i - 1]!)
  }
  return {
    layer,
    signalId,
    count: ordered.length,
    supportingRunIds: ordered.map((entry) => entry.runId),
    firstSupportAt: ordered[0]!.createdAt,
    mostRecentSupportAt: ordered[ordered.length - 1]!.createdAt,
    gapsMs,
    spanMs: times[times.length - 1]! - times[0]!,
  }
}

/**
 * Builds one student's validation view. The pattern judgment is the shared
 * aggregatePatterns call, verbatim — the dashboard's per-student numbers are
 * the inspector's by construction.
 */
export function buildStudentValidation(args: {
  studentId: string
  alias: string | null
  deleted: boolean
  attemptsCompleted: number
  inputs: PatternRunInput[]
  threshold: number
}): StudentValidation {
  const patterns = aggregatePatterns(args.inputs, args.threshold)
  const createdAtById = runTimestampsById(args.inputs)
  const recurrence = [
    ...patterns.errPatterns.map((p) => recurrenceForPattern('observed-err', p.signalId, p.supportingRunIds, createdAtById)),
    ...patterns.causePatterns.map((p) => recurrenceForPattern('live-cause', p.signalId, p.supportingRunIds, createdAtById)),
  ].filter((entry): entry is PatternRecurrence => entry !== null)
  return {
    studentId: args.studentId,
    alias: args.alias,
    deleted: args.deleted,
    attemptsCompleted: args.attemptsCompleted,
    patterns,
    recurrence,
  }
}

/**
 * The cohort rollup: per pattern family, how many students have crossed the
 * threshold. Each student counts at most once per pattern, whatever their run
 * volume. Strictly aggregate — the row shape admits no student content, and
 * deleted students keep counting exactly as the inspector's read-time
 * aggregation already shows them, with their identity redacted upstream.
 */
export function cohortRollup(validations: StudentValidation[]): CohortPatternRow[] {
  const counts = new Map<string, number>()
  for (const validation of validations) {
    const counted = new Set<string>()
    for (const recurrence of validation.recurrence) {
      const key = `${recurrence.layer}:${recurrence.signalId}`
      if (counted.has(key)) {
        continue
      }
      counted.add(key)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([key, studentsAtThreshold]) => {
      const separator = key.indexOf(':')
      return {
        layer: key.slice(0, separator) as PatternLayer,
        signalId: key.slice(separator + 1),
        studentsAtThreshold,
      }
    })
    .sort((a, b) => a.layer.localeCompare(b.layer) || a.signalId.localeCompare(b.signalId))
}

/** Human-readable millisecond span for the dashboard ("2d 3h", "45m", "<1m"). Floors to the minute: a 59s span is not a minute. */
export function formatDurationMs(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000)
  if (totalMinutes < 1) {
    return '<1m'
  }
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  const parts = [days > 0 ? `${days}d` : null, hours > 0 ? `${hours}h` : null, minutes > 0 ? `${minutes}m` : null].filter(
    (part): part is string => part !== null,
  )
  return parts.length > 0 ? parts.join(' ') : '<1m'
}
