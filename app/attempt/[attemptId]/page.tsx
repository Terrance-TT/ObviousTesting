/**
 * The attempt screen — serves both the baseline attempt and the fresh item.
 * `started_at` was stamped by the server when the pair (or fresh item) was
 * started; `answered_at` is stamped by the answer action on submit. The `next`
 * parameter routes the transition, decided by the flow, not by the client.
 */
import { notFound } from 'next/navigation'
import { answerAction } from '../../loop/actions'
import { getAttempt, getItem, itemOptions } from '../../loop/queries'
import { QuestionCard } from '../../components/QuestionCard'

export const dynamic = 'force-dynamic'

export default async function Attempt({
  params,
  searchParams,
}: {
  params: Promise<{ attemptId: string }>
  searchParams: Promise<{ next?: string; baseline?: string }>
}) {
  const { attemptId } = await params
  const { next = 'reflection', baseline = '' } = await searchParams
  if (next !== 'reflection' && next !== 'outcome') {
    notFound()
  }

  const attempt = getAttempt(attemptId)
  if (!attempt || attempt.answeredAt !== null) {
    notFound()
  }
  const item = getItem(attempt.itemId)

  return (
    <main className="mx-auto max-w-content p-8">
      <h1 className="text-2xl font-semibold">{next === 'reflection' ? 'Your question' : 'A fresh question'}</h1>
      <p className="mt-2 text-sm text-stone-600">Pick the answer that seems best — there is no clock to beat.</p>

      <form action={answerAction} className="mt-6 space-y-4" data-testid="answer-form">
        <input type="hidden" name="attemptId" value={attempt.id} />
        <input type="hidden" name="next" value={next} />
        {next === 'outcome' && <input type="hidden" name="baselineAttemptId" value={baseline} />}
        <QuestionCard
          stem={item.stem}
          stimulus={item.stimulus}
          options={itemOptions(item)}
          answerFieldName="selected"
          provenance={{
            itemVersion: item.itemVersion,
            rightsStatus: item.rightsStatus,
            rightsStatusVerbatim: item.rightsStatusVerbatim,
          }}
        />
        <button
          type="submit"
          data-testid="submit-answer"
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          Submit answer
        </button>
      </form>
    </main>
  )
}
