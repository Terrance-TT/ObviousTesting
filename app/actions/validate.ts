/**
 * Input validation for every server action. Server actions own every write;
 * these guards are the first thing each action runs.
 */
export class ActionError extends Error {}

/** Unknown input is unknown: it starts here and leaves with a type. */
export function expectString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ActionError(`${field} must be a non-empty string`)
  }
  return value.trim()
}

export function expectEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new ActionError(`${field} must be one of: ${allowed.join(', ')}`)
  }
  return value as T
}

export function expectOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined
  }
  return expectString(value, field)
}

/**
 * Defense in depth: no action accepts a client-supplied timestamp, ever.
 * Times are stamped from the server clock at write time (locked decision),
 * so any input key that looks like a time is a rejected contract violation —
 * not a field to quietly ignore.
 */
export function forbidClientTimestamps(input: object, action: string): void {
  for (const key of Object.keys(input)) {
    if (/At$/.test(key)) {
      throw new ActionError(`${action} does not accept client-supplied timestamps ("${key}"); the server clock stamps all times`)
    }
  }
}
