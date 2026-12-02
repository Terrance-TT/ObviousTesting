/**
 * The matched-pair comparison: baseline vs fresh result for one pair, counts
 * and elapsed time only. Nothing causal is claimed, and every number carries
 * the provisional label (locked decision).
 */
import { ProvisionalBadge } from './ProvisionalBadge'

export interface OutcomeSummaryProps {
  pairId: string
  baseline: { correct: boolean; elapsedMs: number; itemVersion: string }
  fresh: { correct: boolean; elapsedMs: number; itemVersion: string }
}

function formatElapsed(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

export function OutcomeSummary({ pairId, baseline, fresh }: OutcomeSummaryProps) {
  return (
    <article className="rounded-lg border border-stone-200 bg-white p-6" data-testid="outcome-summary">
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-medium">Your two attempts</h2>
        <ProvisionalBadge />
      </header>
      <table className="mt-4 w-full text-sm" data-testid="outcome-table">
        <thead>
          <tr className="border-b border-stone-200 text-left text-stone-500">
            <th className="py-2 font-medium">Attempt</th>
            <th className="py-2 font-medium">Result</th>
            <th className="py-2 font-medium">Time</th>
            <th className="py-2 font-medium">Item version</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-stone-100">
            <td className="py-2">First question</td>
            <td className="py-2" data-testid="baseline-result">
              {baseline.correct ? 'Correct' : 'Not correct'}
            </td>
            <td className="py-2">{formatElapsed(baseline.elapsedMs)}</td>
            <td className="py-2 text-stone-500">v{baseline.itemVersion}</td>
          </tr>
          <tr>
            <td className="py-2">Fresh question</td>
            <td className="py-2" data-testid="fresh-result">
              {fresh.correct ? 'Correct' : 'Not correct'}
            </td>
            <td className="py-2">{formatElapsed(fresh.elapsedMs)}</td>
            <td className="py-2 text-stone-500">v{fresh.itemVersion}</td>
          </tr>
        </tbody>
      </table>
      <p className="mt-4 text-xs text-stone-500">
        Matched pair: <span data-testid="outcome-pair">{pairId}</span>
      </p>
      <p className="mt-3 text-sm text-stone-600" data-testid="outcome-disclaimer">
        These counts describe two practice questions. They are research observations,{' '}
        <ProvisionalBadge label="not evidence of learning" /> — nothing here claims the practice helped.
      </p>
    </article>
  )
}
