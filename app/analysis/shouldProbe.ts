/**
 * The decision-first probe rule, as a pure function (locked decision).
 * A probe appears only when the run holds two or more live hypotheses whose
 * decision-if-supported differ — never as a routine follow-up. Lives in one
 * tested module so the rule can never silently drift into "always ask".
 */
import type { HypothesisDraft, RunDraft } from './types'

/**
 * All three take the minimal shape they read — any run view with hypotheses
 * (a stored run row's view included) gates the same way as a fresh RunDraft.
 */
export function liveHypotheses(run: Pick<RunDraft, 'hypotheses'>): HypothesisDraft[] {
  return run.hypotheses.filter((h) => h.status === 'live')
}

export function nextActions(run: Pick<RunDraft, 'hypotheses'>): string[] {
  return liveHypotheses(run).map((h) => h.decisionIfSupported)
}

export function shouldProbe(run: Pick<RunDraft, 'hypotheses'>): boolean {
  const actions = nextActions(run)
  const distinct = new Set(actions)
  return actions.length >= 2 && distinct.size >= 2
}
