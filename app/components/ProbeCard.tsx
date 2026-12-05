/**
 * A templated probe turn: the primary question (slot-filled from a release
 * template), the optional variant shown as an invitation, a visible Skip, and
 * no extra follow-ups. The student is never asked which targeted explanation
 * the response supports — the app judges that server-side (OD-7). The response
 * text is stored verbatim; skipping is recorded as its own state, never as an
 * empty answer.
 */
export function ProbeCard({
  question,
  optionalPrompt,
  cueingGuard,
}: {
  question: string
  optionalPrompt: string | null
  cueingGuard: string | null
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
        <p className="mt-4 border-t border-stone-100 pt-3 text-xs italic text-stone-600" data-testid="probe-cueing-guard">
          {cueingGuard}
        </p>
      )}
    </article>
  )
}
