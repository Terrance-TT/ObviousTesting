/**
 * The persistent label on every analysis output. Not dismissible — that is
 * the point (locked decision: no feedback or number travels without it).
 */
export function ProvisionalBadge({ label = 'Provisional' }: { label?: string }) {
  return (
    <span
      data-testid="provisional-badge"
      className="inline-flex items-center rounded-full border border-amber-600/40 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 select-none"
      title="Research interpretation — not a validated diagnosis"
    >
      {label}
    </span>
  )
}
