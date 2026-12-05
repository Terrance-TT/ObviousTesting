'use server'

/**
 * Probe turns. The stored probe carries its template variant, the verbatim
 * question and response, and which hypothesis the response supports. A probe
 * turn is itself an exposure event, so the exposure flag is captured here.
 * Skipping is recorded as responseState 'skipped'.
 */
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { ActionError, expectEnum, expectOptionalString, expectString, forbidClientTimestamps } from './validate'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { analysisRuns, probeTurns } from '../db/schema'
import { EXPOSURE_STATES, PROBE_RESPONSE_STATES, PROBE_TEMPLATE_VARIANTS, type ExposureState, type ProbeResponseState, type ProbeTemplateVariant } from '../db/enums'

export interface RecordProbeTurnInput {
  runId: string
  probeId: string
  templateUsed: ProbeTemplateVariant
  exactQuestion: string
  /** Verbatim response when captured; omit when the student skipped. */
  exactResponse?: string
  responseState: ProbeResponseState
  targetHypotheses: string[]
  supportsHypothesis?: string
  exposure: ExposureState
}

export async function recordProbeTurn(input: RecordProbeTurnInput): Promise<string> {
  forbidClientTimestamps(input, 'recordProbeTurn')
  const runId = expectString(input.runId, 'runId')
  const probeId = expectString(input.probeId, 'probeId')
  const templateUsed = expectEnum(input.templateUsed, PROBE_TEMPLATE_VARIANTS, 'templateUsed')
  const exactQuestion = expectString(input.exactQuestion, 'exactQuestion')
  const exactResponse = expectOptionalString(input.exactResponse, 'exactResponse')
  const responseState = expectEnum(input.responseState, PROBE_RESPONSE_STATES, 'responseState')
  const supportsHypothesis = expectOptionalString(input.supportsHypothesis, 'supportsHypothesis')
  const exposure = expectEnum(input.exposure, EXPOSURE_STATES, 'exposure')
  if (!Array.isArray(input.targetHypotheses) || input.targetHypotheses.length === 0) {
    throw new ActionError('targetHypotheses must list at least one hypothesis id')
  }

  const db = getDb()
  const run = db.select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
  if (!run) {
    throw new ActionError(`Unknown run "${runId}"`)
  }
  if (responseState === 'captured' && exactResponse === undefined) {
    throw new ActionError('A captured probe response requires exactResponse')
  }
  if (responseState !== 'captured' && exactResponse !== undefined) {
    throw new ActionError(`exactResponse is only stored when responseState is 'captured'`)
  }
  // A recorded support outside the targeted set would corrupt pattern
  // evidence downstream (it would read as "eliminated" for a cause the turn
  // never posed) — reject it; the UI action normalizes ambiguity to null
  // before ever reaching here.
  if (supportsHypothesis !== undefined && !input.targetHypotheses.includes(supportsHypothesis)) {
    throw new ActionError('supportsHypothesis must be one of the targeted hypotheses')
  }

  const id = randomUUID()
  const askedAt = nowIso()
  db.insert(probeTurns)
    .values({
      id,
      runId,
      probeId,
      templateUsed,
      exactQuestion,
      exactResponse: exactResponse ?? null,
      responseState,
      targetHypotheses: JSON.stringify(input.targetHypotheses),
      supportsHypothesis: supportsHypothesis ?? null,
      exposure,
      askedAt,
      // A skip happens at ask time; nothing was responded afterwards.
      respondedAt: responseState === 'captured' ? nowIso() : null,
    })
    .run()
  return id
}
