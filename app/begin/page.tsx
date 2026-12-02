/**
 * Pair selection: the student picks a matched pair to practice. The baseline
 * item of the pair is served deterministically (first displayable item in
 * stored order); its partner is the fresh item later in the loop.
 */
import { redirect } from 'next/navigation'
import { eq } from 'drizzle-orm'
import { startPairAction } from '../loop/actions'
import { getSessionUserId } from '../loop/session'
import { getDb } from '../db/client'
import { getRelease } from '../db/items'
import { items } from '../db/schema'
import { getUserAttemptedItemIds } from '../loop/queries'

export const dynamic = 'force-dynamic'

export default async function Begin() {
  const userId = await getSessionUserId()
  if (!userId) {
    redirect('/consent')
  }

  const release = getRelease()
  const attemptedItemIds = new Set(getUserAttemptedItemIds(userId))
  const store = getDb()

  // One card per pair in the release; a pair is marked done when the student
  // has attempted any of its items.
  const pairs = [...new Set(release.boundaryItems.map((i) => i.pairId))].map((pairId) => {
    const releasePair = release.boundaryItems.filter((i) => i.pairId === pairId)
    const stored = store
      .select()
      .from(items)
      .where(eq(items.pairId, pairId))
      .all()
      .filter((item) => item.rightsStatus === 'research-original')
    return {
      pairId,
      boundaryTested: releasePair[0]?.boundaryTested ?? pairId,
      done: stored.some((item) => attemptedItemIds.has(item.itemId)),
      available: stored.length >= 2,
    }
  })

  return (
    <main className="mx-auto max-w-content p-8">
      <h1 className="text-2xl font-semibold">Pick a practice pair</h1>
      <p className="mt-2 text-sm text-stone-600">
        Each pair is two matched questions on the same skill. You will do the first now and its partner after the
        feedback.
      </p>

      <div className="mt-6 space-y-3" data-testid="pair-list">
        {pairs.map((pair) => (
          <form key={pair.pairId} action={startPairAction} className="rounded-lg border border-stone-200 bg-white p-5">
            <input type="hidden" name="pairId" value={pair.pairId} />
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-medium" data-testid={`pair-${pair.pairId}`}>
                  {pair.boundaryTested}
                </h2>
                <p className="mt-1 text-xs text-stone-500">
                  {pair.pairId}
                  {pair.done && ' · already practiced'}
                </p>
              </div>
              <button
                type="submit"
                disabled={!pair.available}
                data-testid={`start-${pair.pairId}`}
                className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Start
              </button>
            </div>
          </form>
        ))}
      </div>
    </main>
  )
}
