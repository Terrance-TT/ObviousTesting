/**
 * Free-text reflection with the exposure-safe prompt ("explain your thinking
 * as you remember it"). The exposure state this screen captures is decided by
 * the flow, server-side — the component renders fields only.
 */
export function ReflectionInput({ textFieldName = 'text' }: { textFieldName?: string }) {
  return (
    <div data-testid="reflection-input">
      <label htmlFor="reflection-text" className="block text-sm font-medium">
        Why did you choose that answer?
      </label>
      <p className="mt-1 text-sm text-stone-600">
        Explain your thinking as you remember it — there is no need to go back and re-read.
      </p>
      <textarea
        id="reflection-text"
        name={textFieldName}
        required
        rows={6}
        data-testid="reflection-textarea"
        className="mt-3 w-full rounded-md border border-stone-300 p-3 text-sm focus:border-accent focus:outline-none"
        placeholder="In your own words: what were you thinking when you picked your answer?"
      />
    </div>
  )
}
