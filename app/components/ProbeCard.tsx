/**
 * A templated probe turn: the primary question (slot-filled from a release
 * template), the optional variant shown as an invitation, an explicit capture
 * of which targeted explanation the response supports (the pattern layer's
 * probe evidence — leaving it unselected stays a valid answer and resolves to
 * "unresolved"), a visible Skip, and no extra follow-ups. The response text is
 * stored verbatim; skipping is recorded as its own state, never as an empty
 * answer.
 */
export function ProbeCard({
  question,
  optionalPrompt,
  cueingGuard,
  targetHypotheses = [],
}: {
  question: string
  optionalPrompt: string | null
  cueingGuard: string | null
  /** The competing explanations this probe was designed to discriminate.
   * Labels are the release's student-facing CAUSE names, keyed by cause id. */
  targetHypotheses?: Array<{ causeId: string; label: string }>
}) {
  return (
    <article className="rounded-lg border border-stone-200 bg-white p-6" data-testid="probe-card">
      <h2 className="text-lg font-medium">One more question</h2>
      <p className="mt-3 text-base font-medium" data-testid="probe-question">
        {question}
      </p>
      {optionalPrompt !== null && (
        <p className="mt-3 text-sm text-stone-600" data-testid="probe-optional">
          <span className="font-medium">If you like, also tell us:</span> {optionalPrompt}
        </p>
      )}
      {targetHypotheses.length >= 2 && (
        <fieldset className="mt-4 rounded-md border border-stone-200 p-3" data-testid="probe-support-fieldset">
          <legend className="px-1 text-sm font-medium">Which of these does your answer support?</legend>
          <div className="mt-1 space-y-1">
            {targetHypotheses.map(({ causeId, label }) => (
              <label key={causeId} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="supportsHypothesis"
                  value={causeId}
                  data-testid={`probe-support-${causeId}`}
                  className="mt-1"
                />
                <span>{label}</span>
              </label>
            ))}
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="supportsHypothesis"
                value=""
                data-testid="probe-support-unsure"
                className="mt-1"
              />
              <span className="text-stone-600">Not sure / neither</span>
            </label>
          </div>
        </fieldset>
      )}
      <textarea
        name="response"
        rows={4}
        data-testid="probe-response"
        className="mt-4 w-full rounded-md border border-stone-300 p-3 text-sm focus:border-accent focus:outline-none"
        placeholder="Answer as you remember thinking at the time."
      />
      <div className="mt-4 flex items-center justify-between">
        <button
          type="submit"
          data-testid="probe-response-submit"
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          Submit answer
        </button>
        <button
          type="submit"
          name="skip"
          value="1"
          data-testid="probe-skip"
          className="text-sm text-stone-500 underline hover:text-stone-700"
        >
          Skip this question
        </button>
      </div>
      {cueingGuard !== null && (
        <p className="mt-4 border-t border-stone-100 pt-3 text-xs italic text-stone-400" data-testid="probe-cueing-guard">
          {cueingGuard}
        </p>
      )}
    </article>
  )
}
