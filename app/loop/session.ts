/**
 * Session: the cookie carries a `sessions.id`, not a user id (OD-10 D1). One
 * session is one consenting visit; a second student on the same device
 * consents into their own session without touching this one. A cookie that
 * fails to resolve — stale pre-OD-10 user-id cookie, revoked session, deleted
 * student — resolves to null, and callers treat it as "no session".
 */
import { cookies } from 'next/headers'
import { eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { sessions, users } from '../db/schema'

const COOKIE_NAME = 'orbit_session'
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30 // 30 days

export interface LiveSession {
  sessionId: string
  userId: string
  aliasDisplay: string
}

/** Resolves the cookie to a live session (not revoked, user not deleted). */
export async function getLiveSession(): Promise<LiveSession | null> {
  const store = await cookies()
  const id = store.get(COOKIE_NAME)?.value
  if (!id) {
    return null
  }
  const row = getDb().select().from(sessions).where(eq(sessions.id, id)).get()
  if (!row || row.revokedAt !== null) {
    return null
  }
  const user = getDb().select().from(users).where(eq(users.id, row.userId)).get()
  if (!user || user.deletedAt !== null) {
    return null
  }
  // A live session always has its display alias; a null one means the row was
  // anonymized mid-flight, so treat the session as gone.
  if (row.aliasDisplay === null) {
    return null
  }
  return { sessionId: row.id, userId: row.userId, aliasDisplay: row.aliasDisplay }
}

export async function setSessionCookie(sessionId: string): Promise<void> {
  const store = await cookies()
  store.set(COOKIE_NAME, sessionId, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: COOKIE_MAX_AGE })
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies()
  store.delete(COOKIE_NAME)
}

/** Server-stamped activity marker, called on loop entry. */
export function touchSession(sessionId: string): void {
  getDb().update(sessions).set({ lastSeenAt: nowIso() }).where(eq(sessions.id, sessionId)).run()
}
