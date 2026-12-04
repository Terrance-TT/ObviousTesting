/**
 * The outcome screen: the matched-pair comparison, counts and elapsed time
 * only, every number labeled provisional. Nothing causal is claimed.
 */
import { notFound } from 'next/navigation'
import { requireOwnedOutcome, requireSession } from '../../loop/guards'
import { getAttempt, getItem } from '../../loop/queries'
import { OutcomeSummary } from '../../components/OutcomeSummary'
import SessionBadge from '../../components/SessionBadge'

export const dynamic = 'force-dynamic'

export default async function Outcome({ params }: { params: Promise<{ outcomeId: string }> }) {
  const session = await requireSession()
  const { outcomeId } = await params
  // A foreign outcome id is a mistyped URL: 404, never a peek (D3).
  const outcome = requireOwnedOutcome(outcomeId, session.userId)
  if (!outcome) {
    notFound()
  }
  const baselineItem = getItem(getAttempt(outcome.baselineAttemptId)?.itemId ?? 'missing')
  const freshItem = getItem(getAttempt(outcome.freshAttemptId)?.itemId ?? 'missing')

  return (
    <main className="mx-auto max-w-content p-8">
      <SessionBadge />
      <h1 className="text-2xl font-semibold">Your practice summary</h1>
      <div className="mt-6">
        <OutcomeSummary
          pairId={outcome.pairId}
          baseline={{
            correct: outcome.baselineCorrect === 1,
            elapsedMs: outcome.baselineElapsedMs,
            itemVersion: baselineItem.itemVersion,
          }}
          fresh={{
            correct: outcome.freshCorrect === 1,
            elapsedMs: outcome.freshElapsedMs,
            itemVersion: freshItem.itemVersion,
          }}
        />
      </div>
      <div className="mt-4 flex gap-4 text-sm">
        <a href="/begin" data-testid="another-pair" className="rounded-md bg-accent px-4 py-2 font-medium text-white hover:opacity-90">
          Try another pair
        </a>
        <a href="/" className="px-4 py-2 text-stone-600 underline hover:text-stone-800">
          Back to the study page
        </a>
      </div>
    </main>
  )
}
