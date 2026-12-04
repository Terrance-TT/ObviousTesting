/**
 * Demo data for the pattern layer (OD-6 D5): drives the REAL loop at the
 * action layer — consent → attempt → answer → reflection → analysis run →
 * feedback shown → probe turn → fresh attempt → outcome — for one
 * multi-question student whose runs cross the default threshold, so every
 * invariant (immutable runs, probe turns, matched-pair outcomes) holds.
 *
 * OD-7: the demo never picks a support. Each captured probe response is
 * judged by the selected adapter (fixture-deterministic without a key), so
 * the evidence — supported, eliminated, skipped — is app-judged.
 *
 * Deterministic and idempotent: the demo student is found by alias, and a
 * re-run prints the existing student's summary without writing anything.
 *
 * Usage: npm run demo:student   (set ORBIT_DB_PATH to target a specific store;
 * items are loaded from the release file automatically if the store is empty)
 */
import { eq } from 'drizzle-orm'
import { createUser, createSession } from '../../app/actions/consent'
import { startAttempt, answerAttempt } from '../../app/actions/attempts'
import { submitReflection } from '../../app/actions/reflections'
import { runAnalysis } from '../../app/actions/runs'
import { recordFeedbackShown } from '../../app/actions/feedback'
import { respondToProbe } from '../../app/loop/probeRespond'
import { recordOutcome } from '../../app/actions/outcomes'
import { getDb, closeDb } from '../../app/db/client'
import { analysisRuns as runs, attempts, items, probeTurns, reflections, users, type AnalysisRunRow, type ItemRow, type ProbeTurnRow } from '../../app/db/schema'
import { getRelease, loadItemsIntoStore, canDisplay, parseOptions, optionLetters } from '../../app/db/items'
import { getRunsForUser, runDraftFromRow } from '../../app/loop/queries'
import { shouldProbe } from '../../app/analysis/shouldProbe'
import { selectProbeTemplate, renderProbeQuestion } from '../../app/loop/probeRender'
import { aggregatePatterns, patternThresholdFromEnv, type PatternRunInput } from '../../app/analysis/patterns'
import { CONSENT_VERSION } from '../../app/loop/constants'

const DEMO_ALIAS = 'Demo Pattern Student'
/** A deliberately wrong letter — the real wrong pick is computed per item (its key may be B). */
const WRONG_PICK_FALLBACK = 'B'
const WRONG_PICK_ALTERNATE = 'C'
const LOOP_COUNT = 3
const REFLECTIONS = [
  'I picked B because the second speaker accepts the produce benefit. The first speaker only implies it.',
  'B seemed right since the argument was about gardens. I was unsure what the second part added.',
  'I chose B because it matched the main claim. The distinction between the speakers felt irrelevant.',
]
/**
 * Captured probe responses, keyed to the fixture judgment's keyword rule
 * (fixture-probe-1.0.0): the first names the direction of the relationship
 * (the unstable-direction cause is judged supported), the second a slip in
 * the moment (the execution-slip cause), and the third probe is skipped —
 * supported, eliminated and unresolved all land in the demo evidence,
 * app-judged, never student-picked. Any further loop would be skipped.
 */
const PROBE_RESPONSES = [
  'Reading it again, I think I had the direction of the relationship backwards — I mapped the claims the wrong way round.',
  'Honestly it was a slip in the moment; I knew how the two speakers related but picked the wrong option.',
]

async function main(): Promise<void> {
  const release = getRelease()
  loadItemsIntoStore(release)

  const db = getDb()
  const existing = db.select().from(users).where(eq(users.alias, DEMO_ALIAS)).get()
  if (existing) {
    console.log(`Demo student already exists (${existing.id}) — nothing written.`)
    summarize(existing.id)
    return
  }

  const userId = await createUser({ alias: DEMO_ALIAS, ageBand: '18-plus', consentVersion: CONSENT_VERSION })
  const sessionId = await createSession({ userId, aliasDisplay: DEMO_ALIAS })

  // Baseline item of the first LOOP_COUNT distinct displayable pairs — deterministic serving order.
  const baselines: ItemRow[] = []
  for (const stored of db.select().from(items).all()) {
    if (baselines.length >= LOOP_COUNT) {
      break
    }
    if (!canDisplay(stored) || !stored) {
      continue
    }
    if (baselines.some((baseline) => baseline.pairId === stored.pairId)) {
      continue
    }
    baselines.push(stored)
  }
  if (baselines.length < LOOP_COUNT) {
    throw new Error(`Release has only ${baselines.length} displayable pairs; the demo needs ${LOOP_COUNT}`)
  }

  for (const [index, storedItem] of baselines.entries()) {
    const partner = db
      .select()
      .from(items)
      .all()
      .find((candidate) => candidate.pairId === storedItem.pairId && candidate.itemId !== storedItem.itemId && canDisplay(candidate))
    if (!partner) {
      throw new Error(`Pair ${storedItem.pairId} has no displayable partner for the fresh attempt`)
    }

    const attemptId = await startAttempt({ userId, sessionId, itemId: storedItem.itemId })
    // A wrong pick the fixture's option→ERR map classifies: never the item's own key.
    const wrongPick = storedItem.answerKey === WRONG_PICK_FALLBACK ? WRONG_PICK_ALTERNATE : WRONG_PICK_FALLBACK
    await answerAttempt({ attemptId, selected: wrongPick, userId })
    const reflectionId = await submitReflection({
      attemptId,
      userId,
      text: REFLECTIONS[index] ?? REFLECTIONS[0]!,
      exposures: { answer: 'SEEN', feedback: 'NOT_SEEN', instruction: 'NOT_SEEN' },
    })
    const runId = await runAnalysis({ reflectionId })
    await recordFeedbackShown({ runId, userId })

    const run = getRunRow(runId)
    const draft = runDraftFromRow(run)
    if (!shouldProbe(draft)) {
      throw new Error(`Demo loop ${index}: expected the probe gate to fire for a wrong pick`)
    }
    const template = selectProbeTemplate(draft, release.probeTemplates)
    if (!template) {
      throw new Error('Demo: no probe template available from the release')
    }
    const options = parseOptions(storedItem)
    const skipped = index >= PROBE_RESPONSES.length
    await respondToProbe({
      runId,
      userId,
      probeId: template.probeId,
      exactQuestion: renderProbeQuestion(template, {
        itemStimulus: storedItem.stimulus,
        selectedOptionText: options[optionLetters(options).indexOf(wrongPick)] ?? '',
        evidenceQuotes: draft.evidenceSpans.map((span) => span.quote),
      }),
      skipped,
      ...(skipped ? {} : { exactResponse: PROBE_RESPONSES[index] }),
    })

    const freshAttemptId = await startAttempt({ userId, sessionId, itemId: partner.itemId })
    await answerAttempt({ attemptId: freshAttemptId, selected: partner.answerKey, userId })
    await recordOutcome({ baselineAttemptId: attemptId, freshAttemptId, userId })
  }

  console.log(`Demo student created (${userId}) across ${baselines.length} matched pairs.`)
  verifyJudgedEvidence(userId)
  summarize(userId)
}

/**
 * The demo's documented outcome must hold: three probe turns — two
 * adapter-judged, each naming a different targeted cause (so each cause reads
 * as one supported and one eliminated in aggregation), and one skipped. Any
 * drift here would silently change what the pattern-view E2E asserts.
 */
function verifyJudgedEvidence(userId: string): void {
  const db = getDb()
  const turns = getRunsForUser(userId).flatMap((run) =>
    db.select().from(probeTurns).where(eq(probeTurns.runId, run.id)).all(),
  )
  const skipped = turns.filter((t) => t.responseState === 'skipped')
  const judged = turns.filter((t) => t.supportsHypothesis !== null)
  const distinctSupports = new Set(judged.map((t) => t.supportsHypothesis))
  if (turns.length !== LOOP_COUNT || skipped.length !== 1 || judged.length !== 2 || distinctSupports.size !== 2) {
    throw new Error(
      `Demo probe evidence drifted: ${judged.length} judged (${[...distinctSupports].join(', ')}), ${skipped.length} skipped of ${turns.length} turns`,
    )
  }
}

// --- read-back helpers (summarize from the same rows the pattern view reads) ---

function getRunRow(runId: string): AnalysisRunRow {
  const row = getDb().select().from(runs).where(eq(runs.id, runId)).get()
  if (!row) {
    throw new Error(`Run ${runId} missing after analysis`)
  }
  return row
}

function summarize(userId: string): void {
  const db = getDb()
  const threshold = patternThresholdFromEnv()
  const inputs: PatternRunInput[] = getRunsForUser(userId).map((run) => {
    const reflection = db.select().from(reflections).where(eq(reflections.id, run.inputId)).get()
    const attempt = reflection ? db.select().from(attempts).where(eq(attempts.id, reflection.attemptId)).get() : undefined
    const item = attempt ? db.select().from(items).where(eq(items.itemId, attempt.itemId)).get() ?? null : null
    const turns: ProbeTurnRow[] = db.select().from(probeTurns).where(eq(probeTurns.runId, run.id)).all()
    return { run, item, probeTurns: turns }
  })
  const patterns = aggregatePatterns(inputs, threshold)
  console.log(
    `  threshold ${threshold} · complete analyses ${patterns.completeAnalyses} · probe rate ${
      patterns.probeRate === null ? 'n/a' : `${patterns.probesTriggered}/${patterns.completeAnalyses}`
    }`,
  )
  for (const pattern of patterns.errPatterns) {
    console.log(
      `  observed ERR ${pattern.signalId}: ${pattern.count} recurrences, elevates ${
        pattern.elevatedCauses.map((c) => c.causeId).join(', ') || 'nothing'
      }`,
    )
  }
  for (const pattern of patterns.causePatterns) {
    console.log(`  live CAUSE ${pattern.signalId}: ${pattern.count} recurrences (${pattern.status})`)
  }
  if (patterns.errPatterns.length === 0 && patterns.causePatterns.length === 0) {
    console.log('  no candidate patterns crossed the threshold')
  }
}

main()
  .then(() => closeDb())
  .catch((error) => {
    console.error(error)
    closeDb()
    process.exit(1)
  })
