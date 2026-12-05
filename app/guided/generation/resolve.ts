/**
 * Provider resolution for the guided flow (OD-13 S3). Unlike the legacy loop's
 * resolver (app/analysis/resolve.ts, deliberately untouched), mode is an
 * explicit entry choice (D2) and there is NO fallback branch: a live session
 * without a configured key is a typed configuration error — never a silent
 * substitution of scripted demo feedback (A15).
 */
import { kimiApiKeyFromEnv } from '../../analysis/kimi'
import type { GuidedMode } from '../types'
import { GuidedConfigurationError } from '../errors'
import type { GuidedWalkthroughConfig } from '../walkthrough'
import { FixtureGuidedProvider } from './fixture'
import { KimiGuidedProvider } from './kimi'
import type { GuidedStepProvider } from './provider'

export interface GuidedProviderOverrides {
  /** Test seam: replaces the Kimi adapter's HTTP call. */
  fetchImpl?: typeof fetch
}

/**
 * Resolves the provider for one guided session's mode and walkthrough config.
 * Demo always resolves to the fixture provider — even when a key is configured
 * — because mode, not key availability, is the decision (D2).
 */
export function resolveGuidedStepProvider(
  mode: GuidedMode,
  config: GuidedWalkthroughConfig,
  env: Record<string, string | undefined> = process.env,
  overrides: GuidedProviderOverrides = {},
): GuidedStepProvider {
  if (mode === 'demo') {
    return new FixtureGuidedProvider(config)
  }
  const apiKey = kimiApiKeyFromEnv(env)
  if (!apiKey) {
    throw new GuidedConfigurationError('Live AI mode requires a configured Kimi API key; no fallback is attempted')
  }
  return new KimiGuidedProvider({ apiKey, fetchImpl: overrides.fetchImpl })
}
