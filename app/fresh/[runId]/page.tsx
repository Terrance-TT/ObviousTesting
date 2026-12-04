/**
 * The matched fresh item: always the pair partner of the baseline item (same
 * pair_id, locked decision). Starting it is a server action, so started_at is
 * stamped by the server clock.
 */
import { notFound } from 'next/navigation'
import { startFreshAction } from '../../loop/actions'
import { requireOwnedRun, requireSession } from '../../loop/guards'
import { getRunBaselineAttempt, getItem, getPairPartner } from '../../loop/queries'
import { ProvisionalBadge } from '../../components/ProvisionalBadge'
import SessionBadge from '../../components/SessionBadge'

export const dynamic = 'force-dynamic'

export default async function Fresh({ params }: { params: Promise<{ runId: string }> }) {
  const session = await requireSession()
  const { runId } = await params
  // A foreign run id is a mistyped URL: 404, never a peek (D3).
  requireOwnedRun(runId, session.userId)
  const baseline = getRunBaselineAttempt(runId)
  const baselineItem = getItem(baseline.itemId)
  const partner = getPairPartner(baselineItem.itemId)
  if (!partner) {
    notFound()
  }

  return (
    <main className="mx-auto max-w-content p-8">
      <SessionBadge />
      <h1 className="text-2xl font-semibold">One more question</h1>
      <p className="mt-2 text-sm text-stone-600">
        This one tests the same skill as the question you just practiced. Answer it on your own — then you will see a
        short summary of both attempts. <ProvisionalBadge label="Practice, not a test" />
      </p>
      <form action={startFreshAction} className="mt-6">
        <input type="hidden" name="runId" value={runId} />
        <button
          type="submit"
          data-testid="start-fresh"
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          Show me the fresh question
        </button>
      </form>
    </main>
  )
}
