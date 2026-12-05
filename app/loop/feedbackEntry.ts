/**
 * OD-14 S2 — the post-analysis entry into the run-keyed walkthrough. This is
 * the record-level body of deliverFeedbackAction (app/loop/actions.ts), split
 * out so the loop's invariants are testable without cookies or redirects: the
 * action wrapper resolves the session and maps the returned kind to a
 * redirect; everything below is plain data in, records + kind out.
 *
 * Semantics (spec OD-14, Decision 1):
 *  - feedback_shown is composed and stored verbatim, exactly once, before
 *    anything is displayed — on BOTH branches, unchanged delivery semantics
 *    (the probe/handoff screen anchors on it either way).
 *  - With a breakdown, the walkthrough IS the feedback experience: a
 *    run-keyed guided session is created (run_id set at insert, policy
 *    'OD14-1.0') and the student is sent into it. Zero AI calls — every step
 *    is derived from the stored run (W02/W03).
 *  - With no breakdown, nothing to coach: straight to /feedback/{runId} (W06).
 *  - A foreign or missing run id is a mistyped URL: 404, before any write (D3).
 */
import { and, desc, eq } from 'drizzle-orm'
import { recordFeedbackShown } from '../actions/feedback'
import { forbidClientTimestamps } from '../actions/validate'
import { getDb } from '../db/client'
import { guidedSessions } from '../db/schema'
import { createGuidedSession } from '../guided/sessionStore'
import { deriveRunWalkthroughConfig, guidedModeForRun, itemContentFromRow } from '../guided/derive/deriveConfig'
import { GUIDED_RUN_KEYED_POLICY_VERSION } from '../guided/config'
import { requireOwnedRun, requireOwnedRunChain } from './guards'
import { runDraftFromRow } from './queries'

/** Where the student goes after the analysis: into the walkthrough, or straight to the gate. */
export type FeedbackDelivery =
  | { kind: 'walkthrough'; guidedSessionId: string }
  | { kind: 'feedback' }

export async function deliverFeedbackForRun(input: { runId: string; userId: string; sessionId: string }): Promise<FeedbackDelivery> {
  // Server-clock only (W08): the entry door rejects timestamp-shaped input
  // before anything else — times are stamped at write time, never carried in.
  forbidClientTimestamps(input, 'deliverFeedbackForRun')

  // Ownership first, before any write: a foreign run id 404s (D3 — the page
  // guard alone is not a boundary, and this action-level guard is the second).
  requireOwnedRun(input.runId, input.userId)

  // Delivered exactly once before display, dedupe-safe on the one-row-per-run
  // index — identical semantics to the pre-OD-14 flow (W04).
  await recordFeedbackShown({ runId: input.runId, userId: input.userId })

  const entry = walkthroughEntryForRun(input.runId, input.userId)
  if (!entry) {
    // No breakdown (or nothing derivable): skip the walkthrough entirely (W06).
    return { kind: 'feedback' }
  }

  // Dedupe on the run link: an entry retry (double-click, refresh) rejoins the
  // walkthrough already open for this run instead of minting a second row.
  const existing = getRunKeyedSessionForRun(input.runId, input.userId)
  if (existing) {
    return { kind: 'walkthrough', guidedSessionId: existing.id }
  }

  const chain = requireOwnedRunChain(input.runId, input.userId)
  const guidedSession = createGuidedSession({
    userId: input.userId,
    sessionId: input.sessionId,
    mode: guidedModeForRun(entry.run),
    policyVersion: GUIDED_RUN_KEYED_POLICY_VERSION,
    item: itemContentFromRow(chain.item),
    runId: input.runId,
  })
  return { kind: 'walkthrough', guidedSessionId: guidedSession.id }
}

/**
 * The derived walkthrough entry for a complete, owned run — or null when the
 * walkthrough is skipped (no breakdown to coach, or the student's reflection
 * or selection is gone after deletion). Wraps the pure derivation with the
 * owned chain; the derivation itself never throws (W03: pure and total).
 */
function walkthroughEntryForRun(runId: string, userId: string) {
  const chain = requireOwnedRunChain(runId, userId)
  const run = runDraftFromRow(chain.run)
  if (chain.reflection.text === null || chain.attempt.selected === null) {
    return null
  }
  // A complete run without a breakdown derives null — nothing to coach (W06).
  const config = deriveRunWalkthroughConfig({
    run,
    item: itemContentFromRow(chain.item),
    reflectionText: chain.reflection.text,
    selectedOption: chain.attempt.selected,
  })
  if (!config) {
    return null
  }
  return { run, config }
}

/** The newest guided session open for this run, if the entry ran before. */
function getRunKeyedSessionForRun(runId: string, userId: string) {
  return (
    getDb()
      .select()
      .from(guidedSessions)
      .where(and(eq(guidedSessions.runId, runId), eq(guidedSessions.userId, userId)))
      .orderBy(desc(guidedSessions.createdAt), desc(guidedSessions.id))
      .get() ?? null
  )
}
