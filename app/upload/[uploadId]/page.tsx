/**
 * OD-16 — the results screen: the uploaded test, graded. Captured questions
 * are grouped correct / wrong / not captured, with the reconciliation line
 * ("26 of 27 captured; 1 failed capture excluded") and any exporter-flag
 * mismatches shown. Each wrong question collects a short reflection; analysis
 * unlocks only when every wrong question holds one (the all-answered gate —
 * mirrored from uploadActions, which enforces it server-side). A test with
 * zero wrong questions says so and stops: no analysis step is offered.
 *
 * The loop for uploaded questions ends at feedback (D5): no probe, no
 * matched-fresh, and this screen renders no links that promise either.
 */
import { notFound } from 'next/navigation'
import { eq } from 'drizzle-orm'
import { requireSession } from '../../loop/guards'
import { getDb } from '../../db/client'
import { attempts, reflections } from '../../db/schema'
import { getUpload, getUploadItems } from '../uploadImport'
import { readingRelevanceOf, isReadingScope, type ReadingRelevance } from '../readingRelevance'
import { allWrongQuestionsReflected, unreflectedWrongQuestions } from '../uploadActions'
import { analyzeUploadAction, reflectUploadAction } from '../actions'
import { QuestionCard } from '../../components/QuestionCard'
import SessionBadge from '../../components/SessionBadge'

export const dynamic = 'force-dynamic'

interface QuestionMeta {
  itemId: string
  questionNumber: number
  domain: string
  difficulty: string | null
}

/** One classified question: the stored metadata plus the relevance re-derived
 * on read from the question's stored content (OD-19 — the import-time
 * decision in the metadata is an audit trail only). */
type ClassifiedMeta = QuestionMeta & { relevance: ReadingRelevance }

/**
 * OD-17 — the display context one wrong question renders alongside its
 * reflection form: what the student saw and did, off the stored item and
 * attempt rows (display-only; no schema or validator change).
 */
interface QuestionContext {
  stimulus: string
  stem: string
  options: string[]
  answerKey: string
  selected: string | null
  provenance: {
    itemVersion: string
    rightsStatus: string
    rightsStatusVerbatim: string
  }
}

export default async function UploadResults({
  params,
  searchParams,
}: {
  params: Promise<{ uploadId: string }>
  searchParams: Promise<{ error?: string }>
}) {
  const session = await requireSession()
  const { uploadId } = await params
  const { error } = await searchParams

  // A foreign upload id is a mistyped URL: 404, never a peek (D3).
  const upload = getUpload(uploadId)
  if (!upload || upload.userId !== session.userId) {
    notFound()
  }

  const metadata = JSON.parse(upload.questionMetadata) as QuestionMeta[]
  const captureErrors = JSON.parse(upload.captureErrors) as Array<{ questionNumber?: number }>
  const flagMismatches = JSON.parse(upload.flagMismatches) as number[]
  const itemsRows = getUploadItems(uploadId)

  // The groups, off the stored rows: an item's attempt holds the grade.
  // OD-19 — the classification is re-derived on read from the question's
  // stored content (the import-time decision is an audit trail only), and
  // questions split four ways: wrong reading, correct reading, excluded
  // (non-reading), and quarantined (source incomplete — never analyzed).
  const correct: Array<ClassifiedMeta> = []
  const wrong: Array<ClassifiedMeta> = []
  const excluded: Array<{ meta: ClassifiedMeta; wrong: boolean }> = []
  const quarantined: Array<{ meta: ClassifiedMeta; wrong: boolean }> = []
  const contextByItemId = new Map<string, QuestionContext>()
  for (const item of itemsRows) {
    const stored = metadata.find((m) => m.itemId === item.itemId)
    if (!stored) {
      continue
    }
    const relevance = readingRelevanceOf({ stem: item.stem, stimulus: item.stimulus, options: item.options, domain: stored.domain })
    const meta: ClassifiedMeta = { ...stored, relevance }
    const attempt = getDb().select().from(attempts).where(eq(attempts.itemId, item.itemId)).get()
    const isWrong = attempt?.isCorrect !== 1
    if (relevance.status === 'quarantined') {
      quarantined.push({ meta, wrong: isWrong })
    } else if (!isReadingScope(relevance)) {
      excluded.push({ meta, wrong: isWrong })
    } else {
      ;(isWrong ? wrong : correct).push(meta)
    }
    contextByItemId.set(meta.itemId, {
      stimulus: item.stimulus,
      stem: item.stem,
      options: JSON.parse(item.options) as string[],
      answerKey: item.answerKey,
      selected: attempt?.selected ?? null,
      provenance: {
        itemVersion: item.itemVersion,
        rightsStatus: item.rightsStatus,
        rightsStatusVerbatim: item.rightsStatusVerbatim,
      },
    })
  }
  const notCaptured = captureErrors
    .map((e) => e.questionNumber)
    .filter((n): n is number => typeof n === 'number')
    .sort((a, b) => a - b)
  wrong.sort((a, b) => a.questionNumber - b.questionNumber)
  correct.sort((a, b) => a.questionNumber - b.questionNumber)
  excluded.sort((a, b) => a.meta.questionNumber - b.meta.questionNumber)
  quarantined.sort((a, b) => a.meta.questionNumber - b.meta.questionNumber)
  // In-scope questions whose stem references underlined text the passage does
  // not mark up — the student cannot see which sentence is at issue. Analyzed
  // normally, but flagged amber (the unknown-domain-line pattern).
  const flaggedUnderline = [...wrong, ...correct]
    .filter((m) => m.relevance.underlineMissing)
    .sort((a, b) => a.questionNumber - b.questionNumber)

  // Reflection state per wrong question, for the forms and the gate display.
  const reflectionTextByItemId = new Map<string, string>()
  for (const meta of wrong) {
    const attempt = getDb().select().from(attempts).where(eq(attempts.itemId, meta.itemId)).get()
    const reflection = attempt
      ? getDb().select().from(reflections).where(eq(reflections.attemptId, attempt.id)).get()
      : undefined
    if (reflection?.text) {
      reflectionTextByItemId.set(meta.itemId, reflection.text)
    }
  }
  const missing = unreflectedWrongQuestions(uploadId)
  const allReflected = allWrongQuestionsReflected(uploadId)

  // OD-19 — three scope cases in the reconciliation line: excluded,
  // quarantined, and the all-reading case. Quarantined questions are counted
  // and described here rather than silently dropped.
  const scopeParts: string[] = []
  if (excluded.length > 0) {
    scopeParts.push(`${excluded.length} of ${metadata.length} not reading — excluded from reflection and analysis`)
  }
  if (quarantined.length > 0) {
    scopeParts.push(`${quarantined.length} of ${metadata.length} quarantined — source incomplete, shown but never reflected on or analyzed`)
  }
  const reconciliation = `Reconciliation: ${metadata.length} of ${upload.summaryTotalQuestions} questions captured${notCaptured.length > 0 ? `; ${notCaptured.length} failed capture${notCaptured.length === 1 ? '' : 's'} excluded` : ''}; ${scopeParts.length > 0 ? scopeParts.join('; ') : 'all captured questions are reading questions'}.`
  const mismatchLine =
    flagMismatches.length > 0
      ? `Note: the exporter's correct/incorrect flag disagreed with the re-derived grade on question${flagMismatches.length === 1 ? '' : 's'} ${flagMismatches.join(', ')} — the re-derived grade is used.`
      : null

  return (
    <main className="mx-auto max-w-content p-8">
      <SessionBadge />
      <h1 className="text-2xl font-semibold">{upload.testName} — results</h1>
      <p className="mt-2 text-sm text-stone-600" data-testid="reconciliation-line">
        {reconciliation}
      </p>
      {mismatchLine ? (
        <p className="mt-2 text-sm text-amber-800" data-testid="mismatch-line">
          {mismatchLine}
        </p>
      ) : null}
      {error ? (
        <p role="alert" data-testid="results-error" className="mt-4 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      ) : null}
      {flaggedUnderline.length > 0 ? (
        <p className="mt-2 text-sm text-amber-800" data-testid="underline-missing-line">
          Flagged for review: question{flaggedUnderline.length === 1 ? '' : 's'}{' '}
          {flaggedUnderline.map((m) => m.questionNumber).join(', ')} — the stem references an underlined sentence, but
          the passage carries no underline markup, so it is not visible which sentence is at issue.
        </p>
      ) : null}

      {/* Zero wrong READING questions: the honest stop — no analysis step offered. */}
      {wrong.length === 0 ? (
        <section className="mt-6">
          <h2 className="text-lg font-medium">No wrong reading questions</h2>
          <p className="mt-2 text-sm text-stone-600" data-testid="no-wrong">
            {excluded.some((e) => e.wrong)
              ? 'Nothing to analyze: every wrong answer was on a non-reading question, and non-reading questions are excluded from reflection and analysis.'
              : 'You got every captured question right. There is nothing to analyze.'}
            {quarantined.length > 0
              ? ` ${quarantined.length} quarantined question${quarantined.length === 1 ? ' is' : 's are'} shown below — the export carries no source for ${quarantined.length === 1 ? 'it' : 'them'}, so ${quarantined.length === 1 ? 'it is' : 'they are'} never reflected on or analyzed.`
              : ''}
          </p>
        </section>
      ) : (
        <>
          <section className="mt-6">
            <h2 className="text-lg font-medium">
              Wrong ({wrong.length}) — reflect on each, then analyze
            </h2>
            <ul className="mt-3 space-y-4" data-testid="wrong-list">
              {wrong.map((meta) => (
                <WrongQuestionRow
                  key={meta.itemId}
                  uploadId={uploadId}
                  meta={meta}
                  context={contextByItemId.get(meta.itemId)}
                  storedReflection={reflectionTextByItemId.get(meta.itemId)}
                  analysisLocked={!allReflected}
                  missingCount={missing.length}
                />
              ))}
            </ul>
          </section>

          {correct.length > 0 ? (
            <section className="mt-8">
              <h2 className="text-lg font-medium">Correct ({correct.length})</h2>
              <ul className="mt-2 space-y-1 text-sm text-stone-700" data-testid="correct-list">
                {correct.map((meta) => (
                  <li key={meta.itemId}>
                    Question {meta.questionNumber} — {meta.domain}
                    {meta.difficulty ? ` · ${meta.difficulty}` : ''}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {notCaptured.length > 0 ? (
            <section className="mt-8">
              <h2 className="text-lg font-medium">Not captured ({notCaptured.length})</h2>
              <p className="mt-2 text-sm text-stone-600" data-testid="not-captured-list">
                Question{notCaptured.length === 1 ? '' : 's'} {notCaptured.join(', ')} — the capture failed on
                the test page, so there is nothing to grade or analyze.
              </p>
            </section>
          ) : null}
        </>
      )}

      {/* OD-19 — the quarantined group: chart/table questions whose flattened
          data did not survive the export. Grade-independent and out of the
          tutoring scope, so like the excluded group this renders in both
          branches — counted and described, never silently dropped. */}
      {quarantined.length > 0 ? (
        <section className="mt-8">
          <h2 className="text-lg font-medium">Quarantined — source incomplete ({quarantined.length})</h2>
          <ul className="mt-2 space-y-1 text-sm text-stone-700" data-testid="quarantined-list">
            {quarantined.map(({ meta, wrong: isWrong }) => (
              <li key={meta.itemId} data-testid={`quarantined-${meta.questionNumber}`}>
                Question {meta.questionNumber} — {meta.domain} — {meta.relevance.reason}
                {isWrong ? ' · wrong' : ' · correct'}
                {meta.difficulty ? ` · ${meta.difficulty}` : ''}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* OD-18 — the fourth group: every excluded question, graded but out of
          the tutoring scope, with the matched label as the visible reason so a
          misclassification shows on first real use. Exclusion is
          grade-independent, so this renders in both branches. */}
      {excluded.length > 0 ? (
        <section className="mt-8">
          <h2 className="text-lg font-medium">Not reading — excluded ({excluded.length})</h2>
          <ul className="mt-2 space-y-1 text-sm text-stone-700" data-testid="not-reading-list">
            {excluded.map(({ meta, wrong: isWrong }) => (
              <li key={meta.itemId} data-testid={`excluded-${meta.questionNumber}`}>
                Question {meta.questionNumber} — {meta.domain} — {meta.relevance.reason}
                {isWrong ? ' · wrong' : ' · correct'}
                {meta.difficulty ? ` · ${meta.difficulty}` : ''}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  )
}

/** One wrong question: its context, its reflection form, its analysis button. */
function WrongQuestionRow({
  uploadId,
  meta,
  context,
  storedReflection,
  analysisLocked,
  missingCount,
}: {
  uploadId: string
  meta: QuestionMeta
  context: QuestionContext | undefined
  storedReflection: string | undefined
  analysisLocked: boolean
  missingCount: number
}) {
  return (
    <li className="rounded-lg border border-stone-200 bg-white p-4" data-testid={`wrong-${meta.questionNumber}`}>
      <p className="text-sm font-medium">
        Question {meta.questionNumber} — {meta.domain}
        {meta.difficulty ? ` · ${meta.difficulty}` : ''}
      </p>
      {/* OD-17 — what the student saw and did, to anchor the reflection. The
          student's pick and the correct key are marked on the options. */}
      {context ? (
        <div className="mt-3" data-testid={`wrong-context-${meta.questionNumber}`}>
          <QuestionCard
            stimulus={context.stimulus}
            stem={context.stem}
            options={context.options}
            selectedLetter={context.selected ?? undefined}
            correctLetter={context.answerKey}
            testIdPrefix={`wrong-context-${meta.questionNumber}-`}
            provenance={context.provenance}
          />
        </div>
      ) : null}
      {storedReflection ? (
        <p className="mt-2 rounded-md bg-stone-50 p-2 text-sm text-stone-700" data-testid={`stored-reflection-${meta.questionNumber}`}>
          <span className="font-medium">Your reflection:</span> {storedReflection}
        </p>
      ) : (
        <form action={reflectUploadAction} className="mt-2 space-y-2">
          <input type="hidden" name="uploadId" value={uploadId} />
          <input type="hidden" name="itemId" value={meta.itemId} />
          <textarea
            name="text"
            required
            rows={2}
            data-testid={`reflection-input-${meta.questionNumber}`}
            placeholder="Why did you pick this answer?"
            className="block w-full rounded-md border border-stone-300 p-2 text-sm"
          />
          <button
            type="submit"
            data-testid={`save-reflection-${meta.questionNumber}`}
            className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
          >
            Save reflection
          </button>
        </form>
      )}
      {storedReflection && !analysisLocked ? (
        <form action={analyzeUploadAction} className="mt-2">
          <input type="hidden" name="uploadId" value={uploadId} />
          <input type="hidden" name="itemId" value={meta.itemId} />
          <button
            type="submit"
            data-testid={`analyze-${meta.questionNumber}`}
            className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
          >
            Analyze this question
          </button>
        </form>
      ) : null}
      {storedReflection && analysisLocked ? (
        <p className="mt-2 text-xs text-stone-500" data-testid={`analysis-locked-${meta.questionNumber}`}>
          Analysis unlocks when every wrong question has a reflection ({missingCount} left).
        </p>
      ) : null}
    </li>
  )
}
