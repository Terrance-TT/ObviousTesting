/**
 * The only source of timestamps. Server actions call `now()` at write time;
 * the clock lives here so tests can pin it deterministically. Client-supplied
 * times are never accepted anywhere (see actions/validate.ts).
 */
let clockSource: () => Date = () => new Date()

export function now(): Date {
  return clockSource()
}

export function nowIso(): string {
  return clockSource().toISOString()
}

/** Test-only: pin the clock. Returns a restore function. */
export function pinClock(source: () => Date): () => void {
  const previous = clockSource
  clockSource = source
  return () => {
    clockSource = previous
  }
}
