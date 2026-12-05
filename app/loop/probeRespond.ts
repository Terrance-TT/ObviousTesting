/**
 * The probe submit path, one step above the server action (OD-7). It owns the
 * server-side judgment wiring: the targeted set is derived here from the run's
 * live hypotheses — the same source the feedback page rendered from — and the
 * selected adapter (the same resolution path as run analysis) judges which
 * targeted explanation, if any, the response supports. Nothing
 * probe-support-related is trusted from the client: the student's verbatim
 * response is the only client-carried probe content, and there is no student
 * support choice. An unresolved judgment — adapter failure, omission, an
 * out-of-set id the adapter rejected — stores null; the verbatim response
 * always persists.
 */
import { eq } from 'drizzle-orm'
import type { AnalysisAdapter } from '../analysis/types'
import { resolveAnalysisAdapter } from '../analysis/resolve'
import { ActionError, expectString } from '../actions/validate'
import { recordProbeTurn } from '../actions/probes'
import { getDb } from '../db/client'
import { analysisRuns, reflections } from '../db/schema'
import { getRelease } from '../db/items'
import { runDraftFromRow, getRunOwnerUserId } from './queries'

export interface RespondToProbeInput {
  runId: string
  /** The acting student — the probe turn can only land on their own run. */
  userId: string
  probeId: string
  exactQuestion: string
  skipped: boolean
  /** Verbatim response when captured; omit when the student skipped. */
  exactResponse?: string
  /** Test seam: defaults to the resolved adapter (same path as run analysis). */
  adapter?: AnalysisAdapter
}

export async function respondToProbe(input: RespondToProbeInput): Promise<string> {
  const runId = expectString(input.runId, 'runId')
  const userId = expectString(input.userId, 'userId')
  const probeId = expectString(input.probeId, 'probeId')
  const exactQuestion = expectString(input.exactQuestion, 'exactQuestion')
  const db = getDb()
  const runRow = db.select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
  if (!runRow) {
    throw new ActionError(`Unknown run "${runId}"`)
  }
  if (getRunOwnerUserId(runId) !== userId) {
    throw new ActionError(`Run "${runId}" does not belong to this student`)
  }

  const run = runDraftFromRow(runRow)
  const causeNames = new Map(getRelease().ontology.causes.map((c) => [c.id, c.name]))
  const targets = run.hypotheses
    .filter((h) => h.status === 'live')
    .map((h) => ({ causeId: h.causeId, label: causeNames.get(h.causeId) ?? h.causeId }))
  if (targets.length === 0) {
    throw new ActionError(`Run "${runId}" has no live hypotheses to probe`)
  }

  let exactResponse: string | undefined
  let supportsHypothesis: string | undefined
  if (!input.skipped) {
    if (typeof input.exactResponse !== 'string' || input.exactResponse.trim().length === 0) {
      throw new ActionError('A captured probe response requires exactResponse')
    }
    exactResponse = input.exactResponse
    const adapter = input.adapter ?? resolveAnalysisAdapter().adapter
    let judged: string | null
    try {
      judged = await adapter.judgeProbeSupport({
        probeQuestion: exactQuestion,
        verbatimResponse: exactResponse,
        reasoningText: reasoningTextOf(db, runRow.inputId),
        targetHypotheses: targets,
        release: getRelease(),
      })
    } catch (error) {
      // The adapters promise never to throw; this boundary must not depend on
      // that promise — the student's submit and their verbatim response come
      // first, and a broken judgment degrades to unresolved, diagnosable in
      // the server log.
      console.error('[probeRespond] judgment failed — storing unresolved:', error instanceof Error ? error.message : String(error))
      judged = null
    }
    supportsHypothesis = judged ?? undefined
  }

  return recordProbeTurn({
    runId,
    probeId,
    templateUsed: 'primary',
    exactQuestion,
    targetHypotheses: targets.map((t) => t.causeId),
    responseState: input.skipped ? 'skipped' : 'captured',
    exactResponse,
    supportsHypothesis,
    // The probe text itself was displayed — an exposure event, captured here.
    exposure: 'SEEN',
  })
}

/** The reasoning text the run analyzed. A deleted reflection reads back as empty — the judgment then works from the response alone. */
function reasoningTextOf(db: ReturnType<typeof getDb>, inputId: string): string {
  const reflection = db.select().from(reflections).where(eq(reflections.id, inputId)).get()
  return reflection?.text ?? ''
}
