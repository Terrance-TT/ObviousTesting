/**
 * Component preview: the six presentational components rendered alone with
 * sample props. A development surface for reviewing each component in
 * isolation — nothing here writes to the store.
 */
import { QuestionCard } from '../components/QuestionCard'
import { FeedbackCard } from '../components/FeedbackCard'
import { ProbeCard } from '../components/ProbeCard'
import { OutcomeSummary } from '../components/OutcomeSummary'
import { ReflectionInput } from '../components/ReflectionInput'
import { ProvisionalBadge } from '../components/ProvisionalBadge'

export const dynamic = 'force-dynamic'

const SAMPLE_STIMULUS =
  'Dr. Lee argues that community gardens improve neighborhood health mainly by making fresh produce easier to obtain. Dr. Patel agrees that gardens improve health, but attributes the benefit chiefly to neighbors exercising together.'

export default function Preview() {
  return (
    <main className="mx-auto max-w-content space-y-10 p-8">
      <header>
        <h1 className="text-2xl font-semibold">Component preview</h1>
        <p className="mt-1 text-sm text-stone-600">
          Each presentational component alone, with sample props. <ProvisionalBadge />
        </p>
      </header>

      <section>
        <h2 className="mb-3 text-sm font-medium text-stone-500">QuestionCard</h2>
        <QuestionCard
          stem="Which statement best describes Dr. Patel’s view?"
          stimulus={SAMPLE_STIMULUS}
          options={[
            'Gardening improves health by encouraging shared physical activity.',
            'Gardening improves health by increasing access to fresh produce.',
            'Gardening has no measurable effect on neighborhood health.',
          ]}
          provenance={{
            itemVersion: '0.3.0-original-unvalidated',
            rightsStatus: 'research-original',
            rightsStatusVerbatim: 'Original item authored for research; not authorized for commercial reuse without separate review.',
          }}
        />
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium text-stone-500">ReflectionInput</h2>
        <div className="rounded-lg border border-stone-200 bg-white p-6">
          <ReflectionInput />
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium text-stone-500">FeedbackCard</h2>
        <FeedbackCard
          text={
            'What your reasoning got right: Part of your reasoning was valid.\n\nWhat to repair: Re-read the stimulus.\n\nCarry this forward: Watch the voice-versus-stance distinction.\n\nThis feedback is provisional — it is a research interpretation, not a validated diagnosis.'
          }
        />
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium text-stone-500">ProbeCard</h2>
        <ProbeCard
          question="How did you understand “Dr. Lee argues that…” and “Dr. Patel agrees that…” to relate?"
          optionalPrompt="What connection, if any, did you see between those two parts?"
          cueingGuard="No synonym, definition or corrective context before response."
        />
      </section>

      <section>
        <h2 className="mb-3 text-sm font-medium text-stone-500">OutcomeSummary</h2>
        <OutcomeSummary
          pairId="PAIR-VOICE-STANCE-1"
          baseline={{ correct: false, elapsedMs: 42350, itemVersion: '0.3.0-original-unvalidated' }}
          fresh={{ correct: true, elapsedMs: 28100, itemVersion: '0.3.0-original-unvalidated' }}
        />
      </section>
    </main>
  )
}
