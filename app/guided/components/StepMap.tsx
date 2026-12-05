/**
 * The guided walkthrough's step map (OD-13 S4) — the app's first progress UI,
 * so it ships with the accessibility contract attached (brief §7): an
 * accessible current-step label when the rail collapses on mobile, real
 * buttons for revisitable steps, disabled (never hidden) future steps, and
 * status that never relies on color alone — a text label rides every state.
 */
import type { GuidedPosition, GuidedStepId } from '../types'
import type { GuidedStepDefinition, GuidedStepStatus, GuidedWalkthroughState } from '../walkthrough'

const STATUS_LABEL: Record<GuidedStepStatus, string> = {
  unvisited: 'Not started',
  active: 'Current',
  answered: 'Answered',
  skipped: 'Skipped',
  completed: 'Done',
}

export interface StepMapProps {
  steps: readonly GuidedStepDefinition[]
  position: GuidedPosition
  state: GuidedWalkthroughState
  /** Present when a visited step can be revisited; the map's buttons call it. */
  onBack?: (to: GuidedStepId) => void
  backDisabled?: boolean
}

export function StepMap({ steps, position, state, onBack, backDisabled = false }: StepMapProps) {
  return (
    <nav aria-label="Walkthrough progress" data-testid="step-map" className="lg:space-y-1">
      <ol className="flex flex-wrap gap-1 lg:flex-col lg:gap-0">
        {steps.map((step, index) => {
          const progress = state.steps[step.id]
          const status: GuidedStepStatus = step.id === position ? 'active' : (progress?.status ?? 'unvisited')
          const isCurrent = step.id === position
          const revisitable = !isCurrent && state.visited.includes(step.id) && !state.revisionSaved
          const label = `Step ${index + 1}: ${step.title} — ${STATUS_LABEL[status]}`
          return (
            <li key={step.id} className="shrink-0 lg:shrink">
              {revisitable && onBack ? (
                <button
                  type="button"
                  onClick={() => onBack(step.id)}
                  disabled={backDisabled}
                  aria-label={`${label} (revisit)`}
                  className={`min-h-[44px] rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50 ${
                    isCurrent ? 'text-accent' : 'text-stone-700'
                  }`}
                >
                  <StepLabel index={index} title={step.title} status={status} current={isCurrent} />
                </button>
              ) : (
                <span
                  aria-current={isCurrent ? 'step' : undefined}
                  aria-label={label}
                  className={`flex min-h-[44px] items-center rounded-md px-3 py-2 text-sm ${
                    isCurrent ? 'font-medium text-accent' : status === 'unvisited' ? 'text-stone-600' : 'text-stone-700'
                  }`}
                >
                  <StepLabel index={index} title={step.title} status={status} current={isCurrent} />
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** One map entry's visible content: position, title, and a text status — never color alone. */
function StepLabel({ index, title, status, current }: { index: number; title: string; status: GuidedStepStatus; current: boolean }) {
  return (
    <span className="flex items-center gap-2 whitespace-nowrap">
      <span
        aria-hidden="true"
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs ${
          current ? 'border-accent bg-accent text-white' : 'border-stone-300 bg-white text-stone-600'
        }`}
      >
        {status === 'completed' ? '✓' : status === 'skipped' ? '→' : index + 1}
      </span>
      <span>
        {title}
        <span className="sr-only"> — {STATUS_LABEL[status]}</span>
      </span>
    </span>
  )
}
