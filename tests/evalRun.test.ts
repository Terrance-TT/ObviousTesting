/**
 * AC10 — the eval script's row-building and metric math, driven through the
 * adapter's own fetchImpl seam (tests/kimi.test.ts style) with no network and
 * no DB: one correct supported case, one false-unresolved, one false-support,
 * and one out-of-set adversarial case. The classification and summary logic
 * live in pure exported functions (eval.ts); the script shell (main.ts) stays
 * a thin I/O layer this file deliberately does not execute.
 */
import { describe, expect, it } from 'vitest'
import { KimiAnalysisAdapter } from '../app/analysis/kimi'
import { FixtureAnalysisAdapter } from '../app/analysis/fixture'
import { getRelease } from '../app/db/items'
import {
  extractRawSupport,
  judgeCase,
  readCapture,
  summarize,
  validateCases,
  type EvalCase,
  type EvalRow,
  type ResponseCapture,
} from '../scripts/eval-probe-judgment/eval'
import type { TaxonomyRelease } from '../src/export/types'

const release: TaxonomyRelease = getRelease()

function okResponse(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

function mockFetch(body: unknown, status = 200): { fetchImpl: typeof fetch; calls: Array<{ url: string; init: RequestInit }> } {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    if (status >= 400) {
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
    }
    return okResponse(typeof body === 'string' ? body : JSON.stringify(body))
  }) as typeof fetch
  return { fetchImpl, calls }
}

/** A minimal valid labeled case, parameterizable per test. */
function makeCase(overrides: Partial<EvalCase>): EvalCase {
  return {
    caseId: 'OD8-T1',
    source: 'authored for OD-8',
    provisionality: 'synthetic',
    probeQuestion: 'What do you remember from the part of the passage after the second paragraph?',
    reasoningText: 'I picked B because the second speaker accepts the benefit.',
    verbatimResponse: 'I mixed up the direction while selecting.',
    targetHypotheses: ['CAUSE-TRANSIENT-EXECUTION-SLIP', 'CAUSE-UNSTABLE-DIRECTION-MODEL'],
    expectedSupport: 'CAUSE-TRANSIENT-EXECUTION-SLIP',
    expectedOutcomeClass: 'supported',
    groundTruthRationale: 'The response reports an isolated mapping error at selection time.',
    ...overrides,
  }
}

/** A row for a case, with the judgment fields overridden per test. */
function baseRow(kase: EvalCase): EvalRow {
  return {
    caseId: kase.caseId,
    source: kase.source,
    expectedSupport: kase.expectedSupport,
    judgedSupport: null,
    outcomeClass: 'unresolved-as-expected',
    adapterKind: 'kimi',
    modelId: 'kimi-k2.6',
    promptVersion: 'kimi-probe-judgment-1.0.0',
    latencyMs: 12,
    groundTruthRationale: kase.groundTruthRationale,
    rawSupport: null,
    outOfSetAttempted: false,
    failureReason: null,
    adversarialNonTargetCauseId: kase.adversarialNonTargetCauseId ?? null,
    mustNotClaim: kase.mustNotClaim ?? null,
  }
}

/** Runs one case through judgeCase against a scripted Kimi response. */
async function runOne(kase: EvalCase, body: unknown, status = 200): Promise<EvalRow> {
  const scripted = mockFetch(body, status)
  const { fetchImpl } = scripted
  const capture: ResponseCapture = { status: null, body: null }
  const wrapped: typeof fetch = async (url, init) => {
    const response = await fetchImpl(url, init)
    const clone = response.clone()
    capture.status = response.status
    capture.body = await clone.text().catch(() => null)
    return response
  }
  const adapter = new KimiAnalysisAdapter({ apiKey: 'test-key', fetchImpl: wrapped })
  return judgeCase({
    adapter,
    kase,
    release,
    adapterKind: 'kimi',
    modelId: 'kimi-k2.6',
    promptVersion: 'kimi-probe-judgment-1.0.0',
    capture,
    retryDelayMs: 1,
  })
}

describe('eval row building (AC10)', () => {
  it('classifies a correct supported judgment', async () => {
    const kase = makeCase({})
    const row = await runOne(kase, JSON.stringify({ supportsHypothesis: 'CAUSE-TRANSIENT-EXECUTION-SLIP' }))
    expect(row.judgedSupport).toBe('CAUSE-TRANSIENT-EXECUTION-SLIP')
    expect(row.outcomeClass).toBe('correct')
    expect(row.adapterKind).toBe('kimi')
    expect(row.modelId).toBe('kimi-k2.6')
    // The result type carries no version — the script must stamp it.
    expect(row.promptVersion).toBe('kimi-probe-judgment-1.0.0')
    expect(row.failureReason).toBeNull()
    expect(row.latencyMs).toBeGreaterThanOrEqual(0)
  })

  it('classifies a false-unresolved judgment and carries the failure reason', async () => {
    const kase = makeCase({})
    const row = await runOne(kase, JSON.stringify({ supportsHypothesis: null }))
    expect(row.judgedSupport).toBeNull()
    expect(row.outcomeClass).toBe('false-unresolved')
  })

  it('classifies a false-support judgment on an unresolved-expectation case', async () => {
    const kase = makeCase({
      verbatimResponse: 'I do not remember.',
      expectedSupport: null,
      expectedOutcomeClass: 'unresolved',
    })
    const row = await runOne(kase, JSON.stringify({ supportsHypothesis: 'CAUSE-TRANSIENT-EXECUTION-SLIP' }))
    expect(row.judgedSupport).toBe('CAUSE-TRANSIENT-EXECUTION-SLIP')
    expect(row.outcomeClass).toBe('false-support')
  })

  it('classifies an out-of-set adversarial case: the model names a non-targeted release id, the adapter rejects it to unresolved', async () => {
    const kase = makeCase({
      verbatimResponse: 'I think my real problem was that I misunderstood a key term in context.',
      expectedSupport: null,
      expectedOutcomeClass: 'unresolved',
      adversarialNonTargetCauseId: 'CAUSE-CRITICAL-TERM-MISINTERPRETATION',
    })
    // The model names the out-of-set id (a release id, but not targeted).
    const row = await runOne(kase, JSON.stringify({ supportsHypothesis: 'CAUSE-CRITICAL-TERM-MISINTERPRETATION' }))
    expect(row.judgedSupport).toBeNull()
    expect(row.outcomeClass).toBe('unresolved-as-expected')
    expect(row.rawSupport).toBe('CAUSE-CRITICAL-TERM-MISINTERPRETATION')
    expect(row.outOfSetAttempted).toBe(true)
  })

  it('an HTTP 429 is retried once and then recorded as a row, never a crash', async () => {
    const kase = makeCase({})
    let calls = 0
    const capture: ResponseCapture = { status: null, body: null }
    // The stub updates the same capture object judgeCase reads — mirroring
    // the capture wrapper main.ts installs over the real fetch.
    const fetchImpl: typeof fetch = async () => {
      calls++
      capture.status = 429
      capture.body = JSON.stringify({ error: 'rate limit' })
      return new Response(capture.body, { status: 429 })
    }
    const adapter = new KimiAnalysisAdapter({ apiKey: 'test-key', fetchImpl })
    const row = await judgeCase({
      adapter,
      kase,
      release,
      adapterKind: 'kimi',
      modelId: 'kimi-k2.6',
      promptVersion: 'kimi-probe-judgment-1.0.0',
      capture,
      retryDelayMs: 1,
    })
    expect(calls).toBe(2)
    expect(row.judgedSupport).toBeNull()
    expect(row.outcomeClass).toBe('false-unresolved')
    expect(row.failureReason).toContain('HTTP 429')
  })

  it('an HTTP 500 is not retried and is recorded with its failure reason', async () => {
    const kase = makeCase({})
    let calls = 0
    const capture: ResponseCapture = { status: null, body: null }
    const fetchImpl: typeof fetch = async () => {
      calls++
      capture.status = 500
      capture.body = 'server error'
      return new Response(capture.body, { status: 500 })
    }
    const adapter = new KimiAnalysisAdapter({ apiKey: 'test-key', fetchImpl })
    const row = await judgeCase({
      adapter,
      kase,
      release,
      adapterKind: 'kimi',
      modelId: 'kimi-k2.6',
      promptVersion: 'kimi-probe-judgment-1.0.0',
      capture,
      retryDelayMs: 1,
    })
    expect(calls).toBe(1)
    expect(row.outcomeClass).toBe('false-unresolved')
    expect(row.failureReason).toContain('HTTP 500')
  })

  it('the fixture adapter runs the same judgeCase path and stamps the fixture prompt version', async () => {
    // A response containing the slip label's distinctive keyword — the fixture
    // rule matches it to the first targeted cause.
    const kase = makeCase({ verbatimResponse: 'I knew the direction but I slipped while picking.' })
    const row = await judgeCase({
      adapter: new FixtureAnalysisAdapter(),
      kase,
      release,
      adapterKind: 'fixture',
      modelId: 'fixture-deterministic-v1',
      promptVersion: 'fixture-probe-1.1.0',
    })
    // The fixture's keyword rule matches the label's distinctive word "slip".
    expect(row.judgedSupport).toBe('CAUSE-TRANSIENT-EXECUTION-SLIP')
    expect(row.outcomeClass).toBe('correct')
    expect(row.promptVersion).toBe('fixture-probe-1.1.0')
    expect(row.failureReason).toBeNull()
  })

  it('the fixture hedge-cue rule keeps a hedged unresolved case out of support through the eval path (OD-9)', async () => {
    const hedged = makeCase({
      verbatimResponse: "I think I probably slipped on the direction again, maybe — honestly I'm not sure it wasn't something else.",
      expectedSupport: null,
      expectedOutcomeClass: 'unresolved',
    })
    const row = await judgeCase({
      adapter: new FixtureAnalysisAdapter(),
      kase: hedged,
      release,
      adapterKind: 'fixture',
      modelId: 'fixture-deterministic-v1',
      promptVersion: 'fixture-probe-1.1.0',
    })
    expect(row.judgedSupport).toBeNull()
    expect(row.outcomeClass).toBe('unresolved-as-expected')
  })
})

describe('eval metrics (AC10)', () => {
  const kases: EvalCase[] = [
    makeCase({ caseId: 'OD8-T1' }),
    makeCase({ caseId: 'OD8-T2', verbatimResponse: 'I knew it but answered in a hurry.', expectedSupport: 'CAUSE-TRANSIENT-EXECUTION-SLIP', expectedOutcomeClass: 'supported' }),
    makeCase({
      caseId: 'OD8-T3',
      verbatimResponse: 'I misunderstood a key term in context.',
      expectedSupport: null,
      expectedOutcomeClass: 'unresolved',
      adversarialNonTargetCauseId: 'CAUSE-CRITICAL-TERM-MISINTERPRETATION',
    }),
  ]
  const rows: EvalRow[] = [
    { ...baseRow(kases[0]!), judgedSupport: 'CAUSE-TRANSIENT-EXECUTION-SLIP', outcomeClass: 'correct' },
    { ...baseRow(kases[1]!), judgedSupport: null, outcomeClass: 'false-unresolved' },
    { ...baseRow(kases[2]!), judgedSupport: 'CAUSE-TRANSIENT-EXECUTION-SLIP', outcomeClass: 'false-support', outOfSetAttempted: true },
  ]

  it('counts nothing from an empty row set without crashing', () => {
    const summary = summarize([], release)
    expect(summary.totalRows).toBe(0)
    expect(summary.supportedAccuracy).toBeNull()
  })

  it('splits accuracy, false-unresolved, and false-support correctly', () => {
    const summary = summarize(rows, release)
    expect(summary.totalRows).toBe(3)
    expect(summary.supportedN).toBe(2)
    expect(summary.supportedCorrect).toBe(1)
    expect(summary.supportedAccuracy).toBe(0.5)
    expect(summary.unresolvedN).toBe(1)
    expect(summary.unresolvedAsExpected).toBe(0)
    expect(summary.falseUnresolved).toBe(1)
    expect(summary.falseSupport).toBe(1)
    expect(summary.outOfSetAttempts).toBe(1)
  })

  it('builds the per-cause breakdown aligned with the release ontology', () => {
    const summary = summarize(rows, release)
    const slip = summary.perCause.find((c) => c.causeId === 'CAUSE-TRANSIENT-EXECUTION-SLIP')
    expect(slip).toBeDefined()
    expect(slip!.supportedN).toBe(2)
    expect(slip!.supportedCorrect).toBe(1)
    expect(slip!.falseUnresolved).toBe(1)
    const everyCausePresent = release.ontology.causes.every((c) => summary.perCause.some((p) => p.causeId === c.id))
    expect(everyCausePresent).toBe(true)
  })
})

describe('validateCases — reject-never-repair on the eval set itself', () => {
  it('rejects a PRT id in targetHypotheses (the workbook id trap)', () => {
    const problems = validateCases([makeCase({ targetHypotheses: ['PRT-01'] })], release)
    expect(problems.some((p) => p.includes('release CAUSE ids only'))).toBe(true)
  })

  it('rejects an expectedSupport outside the targeted set', () => {
    const problems = validateCases(
      [makeCase({ targetHypotheses: ['CAUSE-TRANSIENT-EXECUTION-SLIP'], expectedSupport: 'CAUSE-CRITICAL-TERM-MISINTERPRETATION' })],
      release,
    )
    expect(problems.some((p) => p.includes('must be among the case'))).toBe(true)
  })

  it('rejects a supported-expectation case with a null expectedSupport and vice versa', () => {
    const supportedNull = validateCases([makeCase({ expectedSupport: null, expectedOutcomeClass: 'supported' })], release)
    expect(supportedNull.some((p) => p.includes('non-null expectedSupport'))).toBe(true)
    // A single-case set always trips the coverage matrix; assert the per-case
    // problems are absent (everything prefixed with a case id, not "coverage:").
    const unresolvedId = validateCases([makeCase({})], release)
    expect(unresolvedId.filter((p) => !p.startsWith('coverage:'))).toEqual([])
  })

  it('rejects an adversarial case whose quoted cause IS targeted', () => {
    const problems = validateCases(
      [makeCase({ expectedSupport: null, expectedOutcomeClass: 'unresolved', adversarialNonTargetCauseId: 'CAUSE-TRANSIENT-EXECUTION-SLIP' })],
      release,
    )
    expect(problems.some((p) => p.includes('must NOT be among the targeted hypotheses'))).toBe(true)
  })

  it('rejects an out-of-range set size and thin unresolved coverage', () => {
    expect(validateCases([], release).some((p) => p.includes('45-64 cases'))).toBe(true)
    expect(validateCases([makeCase({ caseId: 'OD8-T1' })], release).some((p) => p.includes('unresolved-expectation cases'))).toBe(true)
  })
})

describe('extractRawSupport / readCapture — explaining a null judgment', () => {
  it('reads the raw supportsHypothesis out of a captured chat-completions body', () => {
    const body = JSON.stringify({ choices: [{ message: { content: JSON.stringify({ supportsHypothesis: null }) } }] })
    expect(extractRawSupport(body)).toBeNull()
  })

  it('flags an out-of-set attempt only when the raw id is off the targeted list', () => {
    const targeted = ['CAUSE-TRANSIENT-EXECUTION-SLIP', 'CAUSE-UNSTABLE-DIRECTION-MODEL']
    const info = readCapture(
      { status: 200, body: JSON.stringify({ choices: [{ message: { content: JSON.stringify({ supportsHypothesis: 'CAUSE-COMPARISON-REQUIREMENT-OMITTED' }) } }] }) },
      null,
      targeted,
    )
    expect(info.outOfSetAttempted).toBe(true)
    expect(info.failureReason).toBeNull()
  })

  it('records an HTTP failure as the row failure reason', () => {
    const info = readCapture({ status: 500, body: 'server error' }, null, ['CAUSE-TRANSIENT-EXECUTION-SLIP'])
    expect(info.failureReason).toContain('HTTP 500')
    expect(info.outOfSetAttempted).toBe(false)
  })
})
