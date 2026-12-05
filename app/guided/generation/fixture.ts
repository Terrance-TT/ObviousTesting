/**
 * The demo-mode provider (OD-13 S3): emits the walkthrough config's scripted
 * coaching for a step, deterministically, under fixture model/prompt versions
 * (the FixtureAnalysisAdapter precedent). Demo mode exists because the student
 * chose it at entry (D2) — this provider is never a fallback for a failed live
 * call (A15). Its payloads pass through the same server-side validation as
 * live output before anything is displayed.
 */
import type { GuidedWalkthroughConfig } from '../walkthrough'
import type { GuidedStepId } from '../types'
import type { GuidedProviderResult, GuidedStepProvider } from './provider'
import { failureFrom } from './provider'

/** Distinguishes scripted guided coaching from the loop's fixture adapter in every record. */
export const FIXTURE_GUIDED_MODEL_ID = 'fixture-guided-v1'
export const FIXTURE_GUIDED_PROMPT_VERSION = 'fixture-guided-1.0.0'

export class FixtureGuidedProvider implements GuidedStepProvider {
  readonly modelId = FIXTURE_GUIDED_MODEL_ID
  readonly promptVersion = FIXTURE_GUIDED_PROMPT_VERSION

  constructor(private readonly config: GuidedWalkthroughConfig) {}

  async generate(request: unknown, stepId: GuidedStepId): Promise<GuidedProviderResult> {
    try {
      const scripted = this.config.demoFeedback[stepId]
      if (!scripted) {
        throw new Error(`Walkthrough config has no scripted feedback for step "${stepId}"`)
      }
      // A copy, never the config object itself: callers may hold a payload
      // while the config serves another session.
      return { ok: true, payload: structuredClone(scripted) }
    } catch (error) {
      return { ok: false, failure: failureFrom(error, this.modelId, this.promptVersion) }
    }
  }
}
