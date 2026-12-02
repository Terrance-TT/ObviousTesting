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

export type AdapterKind = 'kimi' | 'fixture'

export function resolveAnalysisAdapter(env: Record<string, string | undefined> = process.env): { adapter: AnalysisAdapter; kind: AdapterKind } {
  const apiKey = kimiApiKeyFromEnv(env)
  if (!apiKey) {
    return { adapter: new FixtureAnalysisAdapter(), kind: 'fixture' }
  }
  return { adapter: new KimiAnalysisAdapter({ apiKey }), kind: 'kimi' }
}
