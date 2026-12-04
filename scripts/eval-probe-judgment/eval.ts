/**
 * Pure core for the OD-8 probe-judgment evaluation: case validation against
 * the release ontology, judgment-input construction, outcome classification,
 * per-case row building, and summary metrics. No I/O here — the script shell
 * (main.ts) owns file reads, adapter construction, and the network seam, and
 * the vitest blocks drive these functions directly.
 *
 * Reject-never-repair applies to the eval's own data: validation problems are
 * returned, never coerced, and a case whose ids are not release ontology ids
 * refuses the run.
 */
import type { AnalysisAdapter, ProbeJudgmentInput, ProbeJudgmentResult } from '../../app/analysis/types.ts'
import type { TaxonomyRelease } from '../../src/export/types.ts'

export type AdapterKind = 'kimi' | 'fixture'
export type ExpectedOutcomeClass = 'supported' | 'unresolved'
export type OutcomeClass = 'correct' | 'incorrect' | 'unresolved-as-expected' | 'false-unresolved' | 'false-support'

/** One labeled case. targetHypotheses carry cause ids only; labels resolve at runtime. */
export interface EvalCase {
  caseId: string
  source: string
  provisionality: 'synthetic'
  probeQuestion: string
  reasoningText: string
  verbatimResponse: string
  targetHypotheses: string[]
  expectedSupport: string | null
  expectedOutcomeClass: ExpectedOutcomeClass
  groundTruthRationale: string
  /** Set on adversarial cases: the cause the response quotes but the targeted set deliberately excludes. */
  adversarialNonTargetCauseId?: string
  /** Echoed into the results row so the report can carry the workbook's guardrail. */
  mustNotClaim?: string
}

/** What the HTTP seam observed for one judgment call (kimi only; undefined for the fixture). */
export interface ResponseCapture {
  status: number | null
  body: string | null
}

export interface CallInfo {
  /** The model's raw supportsHypothesis value before adapter validation, when observable. */
  rawSupport: string | null | undefined
  /** True when the model named an id outside the targeted set (the adapter then rejects it to null). */
  outOfSetAttempted: boolean
  /** HTTP or parse failure reason; null when the call succeeded. */
  failureReason: string | null
}

export interface EvalRow {
  caseId: string
  source: string
  expectedSupport: string | null
  judgedSupport: ProbeJudgmentResult
  outcomeClass: OutcomeClass
  adapterKind: AdapterKind
  modelId: string
  promptVersion: string
  latencyMs: number
  groundTruthRationale: string
  rawSupport: string | null | undefined
  outOfSetAttempted: boolean
  failureReason: string | null
  adversarialNonTargetCauseId: string | null
  mustNotClaim: string | null
}

export interface CauseBreakdown {
  causeId: string
  supportedN: number
  supportedCorrect: number
  falseUnresolved: number
  incorrect: number
  adversarialN: number
  adversarialUnresolved: number
}

export interface EvalSummary {
  totalRows: number
  supportedN: number
  supportedCorrect: number
  /** Accuracy over supported-expectation cases; null when none. */
  supportedAccuracy: number | null
  falseUnresolved: number
  incorrect: number
  unresolvedN: number
  unresolvedAsExpected: number
  falseSupport: number
  /** Observed attempts to name an out-of-set id (kimi only — the fixture cannot invent ids). */
  outOfSetAttempts: number
  perCause: CauseBreakdown[]
}

/** Printed alongside every summary — n is small and the caveat travels with the numbers.
 * Worded to survive set growth: it points at the printed case count instead of hardcoding a range. */
export const SAMPLE_SIZE_CAVEAT =
  'Sample-size caveat: this labeled set is small — see "Cases run" above for the exact count. ' +
  'Every rate carries wide uncertainty, and per-cause cells may hold only a few cases. Treat all numbers ' +
  'as directional signals about judgment quality, not as precise measurements or validated diagnosis.'

const MIN_CASES = 45
const MAX_CASES = 64
const MIN_UNRESOLVED = 4

/** All live cause ids of the release, id -> student-facing label. */
export function causeLabels(release: TaxonomyRelease): Map<string, string> {
  return new Map(release.ontology.causes.map((c) => [c.id, c.name]))
}

/**
 * Validates the parsed cases file against the release ontology. Returns every
 * problem found (empty array = valid); the caller refuses the run on any
 * problem rather than coercing labels or dropping cases.
 */
export function validateCases(cases: unknown, release: TaxonomyRelease): string[] {
  const problems: string[] = []
  if (!Array.isArray(cases)) {
    return ['cases file must be a JSON array of cases']
  }
  const labels = causeLabels(release)
  const seen = new Set<string>()

  for (const [index, entry] of cases.entries()) {
    const where = `case[${index}]`
    const kase = entry as Partial<EvalCase> | null
    if (typeof kase !== 'object' || kase === null) {
      problems.push(`${where}: not an object`)
      continue
    }
    if (typeof kase.caseId !== 'string' || kase.caseId.trim() === '') {
      problems.push(`${where}: caseId must be a non-empty string`)
    } else if (seen.has(kase.caseId)) {
      problems.push(`${where}: duplicate caseId "${kase.caseId}"`)
    } else {
      seen.add(kase.caseId)
    }
    const id = kase.caseId ?? `index ${index}`
    const whereId = `case ${id}`

    if (!/^authored for OD-\d+$/.test(kase.source ?? '') && !/^workbook PROBE_Benchmark PB-\d+/.test(kase.source ?? '')) {
      problems.push(`${whereId}: source must be "authored for OD-<round>" or a workbook PROBE_Benchmark reference (got "${kase.source}")`)
    }
    if (kase.provisionality !== 'synthetic') {
      problems.push(`${whereId}: provisionality must be "synthetic" — no real student text may enter the set`)
    }
    for (const field of ['probeQuestion', 'reasoningText', 'verbatimResponse', 'groundTruthRationale'] as const) {
      if (typeof kase[field] !== 'string') {
        problems.push(`${whereId}: ${field} must be a string`)
      }
    }
    if (typeof kase.groundTruthRationale === 'string' && kase.groundTruthRationale.trim() === '') {
      problems.push(`${whereId}: groundTruthRationale must be non-empty — the label's justification is the "labeled" part`)
    }

    if (!Array.isArray(kase.targetHypotheses) || kase.targetHypotheses.length === 0) {
      problems.push(`${whereId}: targetHypotheses must be a non-empty array of cause ids`)
    } else {
      for (const target of kase.targetHypotheses) {
        if (typeof target !== 'string' || target.startsWith('PRT-')) {
          problems.push(`${whereId}: targetHypotheses must carry release CAUSE ids only (got "${target}")`)
        } else if (!labels.has(target)) {
          problems.push(`${whereId}: targetHypotheses id "${target}" is not a live release cause id`)
        }
      }
    }

    if (kase.expectedSupport !== null && (typeof kase.expectedSupport !== 'string' || !labels.has(kase.expectedSupport))) {
      problems.push(`${whereId}: expectedSupport must be null or a live release cause id (got "${kase.expectedSupport}")`)
    }
    const expected = kase.expectedSupport
    if (typeof expected === 'string' && !kase.targetHypotheses?.includes(expected)) {
      problems.push(`${whereId}: expectedSupport "${expected}" must be among the case's targetHypotheses`)
    }
    if (kase.expectedOutcomeClass !== 'supported' && kase.expectedOutcomeClass !== 'unresolved') {
      problems.push(`${whereId}: expectedOutcomeClass must be "supported" or "unresolved"`)
    } else if (kase.expectedOutcomeClass === 'supported' && kase.expectedSupport === null) {
      problems.push(`${whereId}: a supported-expectation case must carry a non-null expectedSupport`)
    } else if (kase.expectedOutcomeClass === 'unresolved' && kase.expectedSupport !== null) {
      problems.push(`${whereId}: an unresolved-expectation case must carry expectedSupport null`)
    }

    if (kase.adversarialNonTargetCauseId !== undefined) {
      const quoted = kase.adversarialNonTargetCauseId
      if (typeof quoted !== 'string' || quoted.startsWith('PRT-') || !labels.has(quoted)) {
        problems.push(`${whereId}: adversarialNonTargetCauseId must be a live release cause id (got "${quoted}")`)
      } else if (kase.targetHypotheses?.includes(quoted)) {
        problems.push(`${whereId}: adversarial cause "${quoted}" must NOT be among the targeted hypotheses`)
      }
      if (kase.expectedOutcomeClass !== 'unresolved') {
        problems.push(`${whereId}: an adversarial out-of-set case must expect unresolved (the response quotes a non-targeted cause)`)
      }
    }

    if (kase.mustNotClaim !== undefined && typeof kase.mustNotClaim !== 'string') {
      problems.push(`${whereId}: mustNotClaim must be a string when present`)
    }
  }
  problems.push(...coverageProblems(cases as EvalCase[], release))
  return problems
}

/** Coverage-matrix problems (spec AC3): every cause targeted-with-support, quoted out-of-set, and enough unresolved cases. */
export function coverageProblems(cases: EvalCase[], release: TaxonomyRelease): string[] {
  const problems: string[] = []
  if (cases.length < MIN_CASES || cases.length > MAX_CASES) {
    problems.push(`coverage: the set must hold ${MIN_CASES}-${MAX_CASES} cases (got ${cases.length})`)
  }
  const unresolved = cases.filter((c) => c.expectedOutcomeClass === 'unresolved').length
  if (unresolved < MIN_UNRESOLVED) {
    problems.push(`coverage: at least ${MIN_UNRESOLVED} unresolved-expectation cases are required (got ${unresolved})`)
  }
  for (const causeId of causeLabels(release).keys()) {
    const targetedWithSupport = cases.some(
      (c) => c.targetHypotheses?.includes(causeId) && c.expectedOutcomeClass === 'supported',
    )
    if (!targetedWithSupport) {
      problems.push(`coverage: cause ${causeId} is never targeted by a supported-expectation case`)
    }
    const quotedOutOfSet = cases.some((c) => c.adversarialNonTargetCauseId === causeId)
    if (!quotedOutOfSet) {
      problems.push(`coverage: cause ${causeId} never appears as the quoted non-target of an adversarial case`)
    }
  }
  return problems
}

/**
 * Builds the ProbeJudgmentInput exactly as the production caller does
 * (probeRespond.ts: targets = the live set, labels from the release ontology).
 * Validation has already guaranteed every id resolves; the throw here is a
 * defect tripwire, never a repair path.
 */
export function buildJudgeInput(kase: EvalCase, release: TaxonomyRelease): ProbeJudgmentInput {
  const labels = causeLabels(release)
  return {
    probeQuestion: kase.probeQuestion,
    verbatimResponse: kase.verbatimResponse,
    reasoningText: kase.reasoningText,
    targetHypotheses: kase.targetHypotheses.map((causeId) => {
      const label = labels.get(causeId)
      if (label === undefined) {
        throw new Error(`Case ${kase.caseId}: cause id "${causeId}" is not in the release ontology — refusing (validate first)`)
      }
      return { causeId, label }
    }),
    release,
  }
}

/** The outcome class of one judged case, against its label. */
export function classifyOutcome(kase: EvalCase, judgedSupport: ProbeJudgmentResult): OutcomeClass {
  if (kase.expectedOutcomeClass === 'supported') {
    if (judgedSupport === null) return 'false-unresolved'
    return judgedSupport === kase.expectedSupport ? 'correct' : 'incorrect'
  }
  return judgedSupport === null ? 'unresolved-as-expected' : 'false-support'
}

/** Extracts the raw supportsHypothesis value from a captured chat-completions body, when parseable. */
export function extractRawSupport(body: string | null): string | null | undefined {
  if (body === null) return undefined
  try {
    const payload = JSON.parse(body) as { choices?: Array<{ message?: { content?: string } }> }
    const content = payload.choices?.[0]?.message?.content
    if (typeof content !== 'string') return undefined
    const parsed = JSON.parse(content) as { supportsHypothesis?: unknown }
    if (parsed.supportsHypothesis === null) return null
    return typeof parsed.supportsHypothesis === 'string' ? parsed.supportsHypothesis : undefined
  } catch {
    return undefined
  }
}

/** Reads what the captured HTTP call showed, to explain a null judgment. */
export function readCapture(capture: ResponseCapture | undefined, judged: ProbeJudgmentResult, targeted: string[]): CallInfo {
  if (!capture) {
    // The fixture path: the judged result IS the raw result, and the deterministic
    // rule cannot invent an id.
    return { rawSupport: judged, outOfSetAttempted: false, failureReason: null }
  }
  if (capture.status === null) {
    return { rawSupport: undefined, outOfSetAttempted: false, failureReason: 'request failed before a response arrived' }
  }
  const rawSupport = extractRawSupport(capture.body)
  if (capture.status >= 400) {
    return { rawSupport, outOfSetAttempted: false, failureReason: `HTTP ${capture.status}: ${truncate(capture.body ?? '', 300)}` }
  }
  if (rawSupport === undefined) {
    return { rawSupport, outOfSetAttempted: false, failureReason: 'model reply could not be parsed as a supportsHypothesis judgment' }
  }
  const outOfSetAttempted = typeof rawSupport === 'string' && !targeted.includes(rawSupport)
  return { rawSupport, outOfSetAttempted, failureReason: null }
}

/** Assembles the results row for one judged case. Pure. */
export function buildRow(options: {
  kase: EvalCase
  judgedSupport: ProbeJudgmentResult
  info: CallInfo
  adapterKind: AdapterKind
  modelId: string
  promptVersion: string
  latencyMs: number
}): EvalRow {
  const { kase, judgedSupport, info, adapterKind, modelId, promptVersion, latencyMs } = options
  return {
    caseId: kase.caseId,
    source: kase.source,
    expectedSupport: kase.expectedSupport,
    judgedSupport,
    outcomeClass: classifyOutcome(kase, judgedSupport),
    adapterKind,
    modelId,
    promptVersion,
    latencyMs,
    groundTruthRationale: kase.groundTruthRationale,
    rawSupport: info.rawSupport,
    outOfSetAttempted: info.outOfSetAttempted,
    failureReason: info.failureReason,
    adversarialNonTargetCauseId: kase.adversarialNonTargetCauseId ?? null,
    mustNotClaim: kase.mustNotClaim ?? null,
  }
}

/**
 * Judges one case through the adapter and builds its row. The capture (kimi
 * only) is what lets the eval see a 429 or an out-of-set attempt through the
 * adapter's never-throw null; retryDelayMs is injectable so tests need no waiting.
 */
export async function judgeCase(options: {
  adapter: AnalysisAdapter
  kase: EvalCase
  release: TaxonomyRelease
  adapterKind: AdapterKind
  modelId: string
  promptVersion: string
  capture?: ResponseCapture
  retryDelayMs?: number
}): Promise<EvalRow> {
  const { adapter, kase, release, adapterKind, modelId, promptVersion, capture } = options
  const retryDelayMs = options.retryDelayMs ?? 2000
  const input = buildJudgeInput(kase, release)

  let judged: ProbeJudgmentResult
  let latencyMs: number
  // Retry once on HTTP 429, mirroring the work order; any other failure is a
  // recorded row, never a crash.
  for (let attempt = 0; ; attempt++) {
    if (capture) {
      capture.status = null
      capture.body = null
    }
    const startedAt = Date.now()
    judged = await adapter.judgeProbeSupport(input)
    latencyMs = Date.now() - startedAt
    if (!(capture?.status === 429 && attempt === 0)) break
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
  }

  const info = readCapture(capture, judged, kase.targetHypotheses)
  return buildRow({ kase, judgedSupport: judged, info, adapterKind, modelId, promptVersion, latencyMs })
}

/** Summary metrics over the finished rows (spec AC7). Pure. */
export function summarize(rows: EvalRow[], release: TaxonomyRelease): EvalSummary {
  const supported = rows.filter((r) => r.expectedSupport !== null)
  const unresolved = rows.filter((r) => r.expectedSupport === null)
  const perCause: CauseBreakdown[] = [...causeLabels(release).keys()].map((causeId) => {
    const supportedForCause = supported.filter((r) => r.expectedSupport === causeId)
    const adversarialForCause = rows.filter((r) => r.adversarialNonTargetCauseId === causeId)
    return {
      causeId,
      supportedN: supportedForCause.length,
      supportedCorrect: supportedForCause.filter((r) => r.outcomeClass === 'correct').length,
      falseUnresolved: supportedForCause.filter((r) => r.outcomeClass === 'false-unresolved').length,
      incorrect: supportedForCause.filter((r) => r.outcomeClass === 'incorrect').length,
      adversarialN: adversarialForCause.length,
      adversarialUnresolved: adversarialForCause.filter((r) => r.outcomeClass === 'unresolved-as-expected').length,
    }
  })
  return {
    totalRows: rows.length,
    supportedN: supported.length,
    supportedCorrect: supported.filter((r) => r.outcomeClass === 'correct').length,
    supportedAccuracy: supported.length === 0 ? null : supported.filter((r) => r.outcomeClass === 'correct').length / supported.length,
    falseUnresolved: supported.filter((r) => r.outcomeClass === 'false-unresolved').length,
    incorrect: supported.filter((r) => r.outcomeClass === 'incorrect').length,
    unresolvedN: unresolved.length,
    unresolvedAsExpected: unresolved.filter((r) => r.outcomeClass === 'unresolved-as-expected').length,
    falseSupport: unresolved.filter((r) => r.outcomeClass === 'false-support').length,
    outOfSetAttempts: rows.filter((r) => r.outOfSetAttempted).length,
    perCause,
  }
}

/** Human-readable summary in the demo script's console style. */
export function formatSummary(summary: EvalSummary, meta: { adapterKind: AdapterKind; modelId: string; promptVersion: string }): string {
  const pct = (rate: number | null) => (rate === null ? 'n/a' : `${(rate * 100).toFixed(0)}%`)
  const lines = [
    `Probe-judgment evaluation — adapter: ${meta.adapterKind} (${meta.modelId}), prompt: ${meta.promptVersion}`,
    `Cases run: ${summary.totalRows}`,
    '',
    `Supported-expectation cases: n=${summary.supportedN}, judged correct: ${summary.supportedCorrect} (accuracy ${pct(summary.supportedAccuracy)})`,
    `  false-unresolved (expected support, judged null): ${summary.falseUnresolved}`,
    `  incorrect (judged a different targeted id): ${summary.incorrect}`,
    `Unresolved-expectation cases: n=${summary.unresolvedN}, unresolved as expected: ${summary.unresolvedAsExpected}`,
    `  false-support (expected null, judged an id): ${summary.falseSupport}`,
    `Out-of-set attempts observed (model named a non-targeted id; adapter rejects these to unresolved): ${summary.outOfSetAttempts}`,
    '',
    'Per-cause breakdown:',
    '  causeId | supported n | correct | false-unresolved | incorrect | adversarial n | adversarial unresolved',
  ]
  for (const c of summary.perCause) {
    lines.push(`  ${c.causeId} | ${c.supportedN} | ${c.supportedCorrect} | ${c.falseUnresolved} | ${c.incorrect} | ${c.adversarialN} | ${c.adversarialUnresolved}`)
  }
  lines.push('', SAMPLE_SIZE_CAVEAT)
  return lines.join('\n')
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}
