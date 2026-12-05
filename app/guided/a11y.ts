/**
 * Accessibility utilities for the guided walkthrough (OD-13 S4, brief §7).
 * The codebase has no aria usage before this build, so the dialog trap, the
 * focus-on-heading transition, and the live-region announcer are new shared
 * utilities — not per-screen ad hoc code.
 *
 * The DOM helpers are kept as pure functions over the elements they receive:
 * they return a value or act on the container passed in, with no module state,
 * so unit tests exercise the real logic (happy-dom) rather than a mock.
 */

/** Returns the focusable elements inside a container, in DOM order. */
export function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.offsetParent !== null || element === document.activeElement)
}

/**
 * Tab handler for the dialog's focus trap (brief §6): Tab and Shift+Tab cycle
 * within the container; focus never escapes. Call from a keydown listener.
 * Returns true when the event was handled (the caller then preventDefaults).
 */
export function handleTrapTab(event: { key: string; shiftKey: boolean; preventDefault(): void }, container: HTMLElement): boolean {
  if (event.key !== 'Tab') {
    return false
  }
  const focusables = focusableElements(container)
  if (focusables.length === 0) {
    event.preventDefault()
    return true
  }
  const first = focusables[0]!
  const last = focusables[focusables.length - 1]!
  const active = document.activeElement
  if (!container.contains(active)) {
    event.preventDefault()
    first.focus()
    return true
  }
  if (event.shiftKey && active === first) {
    event.preventDefault()
    last.focus()
    return true
  }
  if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
    return true
  }
  return false
}

/**
 * Moves focus to a step heading after a transition (brief §7: focus to the new
 * step heading; after revision, to the completion heading). The heading is a
 * real element with tabIndex -1 so it can take focus without entering the tab
 * order. No-op when the element is already focused (initial render).
 */
export function focusStepHeading(heading: HTMLElement | null): void {
  if (!heading || document.activeElement === heading) {
    return
  }
  heading.focus()
}

/**
 * The dialog's Escape key: closes without relying on any host machinery.
 * Returns true when the event was an Escape (the caller closes and prevents).
 */
export function isEscapeKey(event: { key: string }): boolean {
  return event.key === 'Escape'
}
