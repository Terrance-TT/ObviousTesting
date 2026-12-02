/**
 * Session: the consent-created user id, held in a cookie. Minimal identity —
 * the cookie carries no more than the row id the consent action minted.
 */
import { cookies } from 'next/headers'

const COOKIE_NAME = 'orbit_user'
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30 // 30 days

export async function getSessionUserId(): Promise<string | null> {
  const store = await cookies()
  return store.get(COOKIE_NAME)?.value ?? null
}

export async function setSessionUserId(userId: string): Promise<void> {
  const store = await cookies()
  store.set(COOKIE_NAME, userId, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: COOKIE_MAX_AGE })
}

export async function clearSessionUserId(): Promise<void> {
  const store = await cookies()
  store.delete(COOKIE_NAME)
}
