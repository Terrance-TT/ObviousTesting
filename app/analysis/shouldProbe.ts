/**
 * The decision-first probe rule, as a pure function (locked decision).
 * A probe appears only when the run holds two or more live hypotheses whose
 * decision-if-supported differ — never as a routine follow-up. Lives in one
 * tested module so the rule can never silently drift into "always ask".
 */
import type { HypothesisDraft, RunDraft } from './types'

export function liveHypotheses(run: RunDraft): HypothesisDraft[] {
  return run.hypotheses.filter((h) => h.status === 'live')
}

export function nextActions(run: RunDraft): string[] {
  return liveHypotheses(run).map((h) => h.decisionIfSupported)
}

export function shouldProbe(run: RunDraft): boolean {
  const actions = nextActions(run)
  const distinct = new Set(actions)
  return actions.length >= 2 && distinct.size >= 2
}
