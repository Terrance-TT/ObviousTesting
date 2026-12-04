/**
 * Reflection capture. This screen's flow state is the exposure record: the
 * student has just answered (answer SEEN), no feedback or instruction has been
 * shown (NOT_SEEN). The action stamps elicited_at from the server clock.
 */
import { notFound } from 'next/navigation'
import { reflectAction } from '../../loop/actions'
import { requireOwnedAttempt, requireSession } from '../../loop/guards'
import { getItem } from '../../loop/queries'
import { ReflectionInput } from '../../components/ReflectionInput'
import SessionBadge from '../../components/SessionBadge'

export const dynamic = 'force-dynamic'

export default async function Reflect({ params }: { params: Promise<{ attemptId: string }> }) {
  const session = await requireSession()
  const { attemptId } = await params
  // A foreign attempt id is a mistyped URL: 404, never a peek (D3).
  const attempt = requireOwnedAttempt(attemptId, session.userId)
  if (attempt.answeredAt === null) {
    notFound()
  }
  const item = getItem(attempt.itemId)

  return (
    <main className="mx-auto max-w-content p-8">
      <SessionBadge />
      <h1 className="text-2xl font-semibold">How were you thinking?</h1>
      <p className="mt-2 text-sm text-stone-600">
        Before we show you anything else: from the question on <span className="font-medium">{item.pairId.replace('PAIR-', '').replace(/-/g, ' ').toLowerCase()}</span>,
        why did you pick the answer you picked?
      </p>

      <form action={reflectAction} className="mt-6 space-y-4">
        <input type="hidden" name="attemptId" value={attempt.id} />
        <ReflectionInput />
        <button
          type="submit"
          data-testid="submit-reflection"
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          Submit my thinking
        </button>
      </form>
    </main>
  )
}
