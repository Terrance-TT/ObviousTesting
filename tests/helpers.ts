/** Shared test helper: an isolated store in a temp file, wired to the app. */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeDb } from '../app/db/client'
import { createUser, createSession } from '../app/actions/consent'

/** Opens a fresh store in a temp file and points the app at it. */
export function freshStore(): string {
  closeDb()
  const dir = mkdtempSync(join(tmpdir(), 'orbit-test-'))
  const path = join(dir, 'orbit.db')
  process.env.ORBIT_DB_PATH = path
  return path
}

/**
 * Consents a student and opens their session, as the consent action does —
 * the OD-10 attribution root for everything a student creates.
 */
export async function seedStudent(alias = 'Student A'): Promise<{ userId: string; sessionId: string }> {
  const userId = await createUser({ alias, ageBand: '18-plus', consentVersion: 'test-v1' })
  const sessionId = await createSession({ userId, aliasDisplay: alias })
  return { userId, sessionId }
}
