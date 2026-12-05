/**
 * Pure replay of a guided session's append-only history into the walkthrough
 * state machine (OD-13 S3). Persisted events are the record; the machine is
 * the flow logic — the server never reimplements a transition, it replays the
 * events and applies the next one through the machine. Resume (A07, S4 routes)
 * and every action's flow validation are built on this function.
 *
 * Ordering: events are replayed in (createdAt, id) order — the same order the
 * store reads back. A history written by these actions is always consistent
 * with the machine's rules; a corrupt or tampered history surfaces as
 * GuidedFlowError, never silently rendered.
 */
import type { GuidedStepId } from './types'
import { GuidedFlowError } from './errors'
import { EvidenceRegistry, GuidedValidationError } from './validators'
import { evidenceSourcesFor, GuidedActionError } from './walkthrough'
import { GuidedWalkthrough } from './walkthrough'
import type { GuidedWalkthroughConfig } from './walkthrough'

/** A step event as replay sees it (the persisted row's shape). */
export interface GuidedStepEventInput {
  stepId: string
  eventKind: string
  selectedOption: string | null
  answerText: string | null
  createdAt: string
  id: string
}

/** A stored feedback event as replay sees it. */
export interface GuidedFeedbackEventInput {
  stepId: string
  payload: string
  createdAt: string
  id: string
}

/** A stored revision row (one half of an original/revised pair) as replay sees it. */
export interface GuidedRevisionEventInput {
  revisionId: string
  role: string
  recordedAt: string
  id: string
}

export type GuidedExposure = { state: 'known'; firstDisplayedAt: string } | { state: 'unknown'; firstDisplayedAt: null }

type MergedEntry =
  | { kind: 'step'; at: string; id: string; event: GuidedStepEventInput }
  | { kind: 'feedback'; at: string; id: string; event: GuidedFeedbackEventInput }

/**
 * Replays step events, delivered feedback, and revision history, in merged
 * chronological order, into a machine positioned exactly where the session
 * stands — including a completed session (replayed through confirmRevision
 * to 'completion').
 */
export function replayGuidedWalkthrough(
  config: GuidedWalkthroughConfig,
  stepEvents: readonly GuidedStepEventInput[],
  feedbackEvents: readonly GuidedFeedbackEventInput[],
  revisionEvents: readonly GuidedRevisionEventInput[] = [],
): GuidedWalkthrough {
  const machine = new GuidedWalkthrough(config)
  machine.start()

  const merged: MergedEntry[] = [
    ...stepEvents.map((event) => ({ kind: 'step', at: event.createdAt, id: event.id, event }) as MergedEntry),
    ...feedbackEvents.map((event) => ({ kind: 'feedback', at: event.createdAt, id: event.id, event }) as MergedEntry),
  ].sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1))

  for (const entry of merged) {
    try {
      if (entry.kind === 'feedback') {
        machine.deliverFeedback(entry.event.stepId as GuidedStepId, JSON.parse(entry.event.payload))
        continue
      }
      replayStepEvent(machine, config, entry.event)
    } catch (error) {
      if (error instanceof GuidedActionError || error instanceof GuidedValidationError) {
        throw new GuidedFlowError(`Guided history is inconsistent with the walkthrough rules: ${error.message}`)
      }
      throw error
    }
  }

  // A completed revision replays once, after everything else: the pair is
  // written atomically as the session's final act, and the two rows share a
  // timestamp whose ids do not sort by role. A lone half (impossible under
  // the atomic write) leaves the machine mid-confirmation, which the
  // caller's position check turns into a typed flow error.
  if (revisionEvents.length > 0) {
    try {
      machine.requestRevision()
      machine.confirmRevision()
    } catch (error) {
      if (error instanceof GuidedActionError || error instanceof GuidedValidationError) {
        throw new GuidedFlowError(`Guided history is inconsistent with the walkthrough rules: ${error.message}`)
      }
      throw error
    }
  }
  return machine
}

function replayStepEvent(machine: GuidedWalkthrough, config: GuidedWalkthroughConfig, event: GuidedStepEventInput): void {
  const stepId = event.stepId as GuidedStepId
  switch (event.eventKind) {
    case 'visited': {
      // Arrival at a step (other than the entry step's own first display)
      // means the previous position completed — the machine's Continue rule.
      if (machine.getState().position === stepId) {
        return
      }
      machine.continue()
      if (machine.getState().position !== stepId) {
        throw new GuidedActionError(`History jumps from "${machine.getState().position}" to "${stepId}"`)
      }
      return
    }
    case 'answered': {
      const step = config.steps.find((entry) => entry.id === stepId)
      if (!step) {
        throw new GuidedActionError(`History carries an answer for unknown step "${stepId}"`)
      }
      // A choice-less step's answered event carries the student's own prose
      // (e.g. the preserved reflection) — display data, not a transition.
      if (step.choices.length === 0) {
        return
      }
      machine.answer(event.selectedOption ?? '')
      return
    }
    case 'hint_served':
      machine.notSure()
      return
    case 'skipped':
      machine.skip()
      return
    case 'revisited':
      machine.back(stepId)
      return
    default:
      throw new GuidedActionError(`Unknown event kind "${event.eventKind}"`)
  }
}

/**
 * D6 exposure for one step, derived from the store — never client-supplied:
 * the server wrote a 'visited' event at the step's first display, so exposure
 * is KNOWN at that event's server timestamp and UNKNOWN before it.
 */
export function exposureForStep(stepId: GuidedStepId, stepEvents: readonly GuidedStepEventInput[]): GuidedExposure {
  const first = stepEvents.find((event) => event.stepId === stepId && event.eventKind === 'visited')
  return first ? { state: 'known', firstDisplayedAt: first.createdAt } : { state: 'unknown', firstDisplayedAt: null }
}

/** Convenience: a registry over the same sources the machine validates against. */
export function registryFor(config: GuidedWalkthroughConfig): EvidenceRegistry {
  return new EvidenceRegistry(evidenceSourcesFor(config))
}
