'use server'

/**
 * Consent-time identity: minimal by design — alias + consent record. The
 * consent version and timestamp are written once, with the server clock, and
 * are retained through account deletion.
 */
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { sessions, users } from '../db/schema'
import { expectEnum, expectString, forbidClientTimestamps } from './validate'
import { AGE_BANDS, type AgeBand } from '../db/enums'

export interface CreateUserInput {
  alias: string
  ageBand: AgeBand
  consentVersion: string
}

export async function createUser(input: CreateUserInput): Promise<string> {
  forbidClientTimestamps(input, 'createUser')
  const alias = expectString(input.alias, 'alias')
  const ageBand = expectEnum(input.ageBand, AGE_BANDS, 'ageBand')
  const consentVersion = expectString(input.consentVersion, 'consentVersion')

  const id = randomUUID()
  getDb()
    .insert(users)
    .values({ id, alias, ageBand, consentVersion, consentGrantedAt: nowIso(), createdAt: nowIso() })
    .run()
  return id
}

export interface CreateSessionInput {
  userId: string
  aliasDisplay: string
}

/**
 * A session is one consenting visit: the shareable pilot's unit of identity.
 * The cookie carries the session id, never the user id — a second student on
 * the same device consents into their own session without touching this row,
 * and deletion revokes sessions without touching the consent record.
 */
export async function createSession(input: CreateSessionInput): Promise<string> {
  forbidClientTimestamps(input, 'createSession')
  const userId = expectString(input.userId, 'userId')
  const aliasDisplay = expectString(input.aliasDisplay, 'aliasDisplay')

  const id = randomUUID()
  getDb()
    .insert(sessions)
    .values({ id, userId, aliasDisplay, createdAt: nowIso(), lastSeenAt: nowIso(), revokedAt: null })
    .run()
  return id
}

export async function getUser(userId: string) {
  return getDb().select().from(users).where(eq(users.id, userId)).get()
}
