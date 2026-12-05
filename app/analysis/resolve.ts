/**
 * Adapter resolution: which AnalysisAdapter serves a run.
 *
 * Graceful degradation (build spec §4): with no KIMI_API_KEY configured the
 * app falls back to the deterministic fixture adapter — the loop never blocks
 * on a missing key. The run record's modelId field carries which adapter
 * produced it ('kimi-k2.6' vs 'fixture-deterministic-v1'), so the two are
 * never confused in the run inspector or in like-for-like rerun comparisons.
 */
import type { AnalysisAdapter } from './types'
import { FixtureAnalysisAdapter } from './fixture'
import { KimiAnalysisAdapter, kimiApiKeyFromEnv } from './kimi'
import { E2eHangThenRecoverAdapter } from './e2eChaos'

export type AdapterKind = 'kimi' | 'fixture'

/** Test-only chaos delay for e2e, in milliseconds; null when unset (or logged and ignored when invalid). */
function e2eChaosDelayMsFromEnv(env: Record<string, string | undefined>): number | null {
  const raw = env.ORBIT_E2E_ANALYSIS_CHAOS_FAIL_DELAY_MS
  if (raw === undefined || raw.trim() === '') return null
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.warn(`[analysis] ignoring invalid ORBIT_E2E_ANALYSIS_CHAOS_FAIL_DELAY_MS "${raw}" — no chaos adapter`)
    return null
  }
  return parsed
}

export function resolveAnalysisAdapter(env: Record<string, string | undefined> = process.env): { adapter: AnalysisAdapter; kind: AdapterKind } {
  const apiKey = kimiApiKeyFromEnv(env)
  let resolved: { adapter: AnalysisAdapter; kind: AdapterKind }
  if (!apiKey) {
    resolved = { adapter: new FixtureAnalysisAdapter(), kind: 'fixture' }
  } else {
    resolved = { adapter: new KimiAnalysisAdapter({ apiKey }), kind: 'kimi' }
  }
  // e2e-only chaos wrapper (OD-15): no real deployment sets this env var, and
  // the wrapper itself only acts on reflections whose text carries the
  // [e2e-fail:N] marker.
  const chaosDelayMs = e2eChaosDelayMsFromEnv(env)
  if (chaosDelayMs !== null) {
    resolved = { adapter: new E2eHangThenRecoverAdapter(resolved.adapter, chaosDelayMs), kind: resolved.kind }
  }
  return resolved
}
