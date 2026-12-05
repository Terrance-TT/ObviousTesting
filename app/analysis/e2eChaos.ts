/**
 * Test-only chaos adapter for e2e (OD-15): simulates a hung-then-recovering
 * provider so the failed-run auto-resume flow can be exercised end to end.
 *
 * Active only when BOTH hold: the e2e webServer sets
 * ORBIT_E2E_ANALYSIS_CHAOS_FAIL_DELAY_MS (parsed in resolve.ts), and the
 * reflection text carries an `[e2e-fail:N]` marker — so ordinary analyses
 * (every other spec, every real deployment) never touch this. The first N
 * analyze calls for a marked reflection hang for the configured delay and
 * then die exactly the way the per-call 90s ceiling kills a hung provider
 * call; every later call delegates to the real (fixture) adapter — hung,
 * then recovering.
 *
 * The decision is stateless on purpose: the failure count is the number of
 * failed runs already recorded for the reflection, read from the database —
 * the same record the retry loop reads. No in-memory counter can be trusted
 * here: Next keeps module state per request bundle and render worker, so a
 * Map keyed in memory resets between calls and the provider never recovers.
 */
import { and, eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import { analysisRuns } from '../db/schema'
import type { AnalysisAdapter, AnalyzeInput, ProbeJudgmentInput, ProbeJudgmentResult, RunDraft } from './types'

const CHAOS_MARKER = /\[e2e-fail:(\d+)\]/

export class E2eHangThenRecoverAdapter implements AnalysisAdapter {
  constructor(
    private readonly inner: AnalysisAdapter,
    private readonly delayMs: number,
  ) {}

  async analyze(input: AnalyzeInput): Promise<RunDraft> {
    const failure = await e2eChaosFailureFor(input, this.delayMs)
    if (failure) {
      throw failure
    }
    return this.inner.analyze(input)
  }

  judgeProbeSupport(input: ProbeJudgmentInput): Promise<ProbeJudgmentResult> {
    // Probe judgment is out of scope for the chaos flow; straight delegation.
    return this.inner.judgeProbeSupport(input)
  }
}

/** The timeout error to record for this analyze call, or null when the call
 * should go to the real adapter. Stateless: fails while fewer than N failed
 * runs exist for the reflection, so the call that recovers is exactly the
 * one after the Nth failure is on the record. */
async function e2eChaosFailureFor(input: AnalyzeInput, delayMs: number): Promise<Error | null> {
  const marker = CHAOS_MARKER.exec(input.reflectionText)
  if (!marker || input.reflectionId === undefined) {
    return null
  }
  const failedSoFar = getDb()
    .select({ id: analysisRuns.id })
    .from(analysisRuns)
    .where(and(eq(analysisRuns.inputId, input.reflectionId), eq(analysisRuns.status, 'failed')))
    .all().length
  if (failedSoFar >= Number(marker[1])) {
    return null
  }
  await new Promise((resolve) => setTimeout(resolve, delayMs))
  return new Error('The operation was aborted due to timeout')
}
