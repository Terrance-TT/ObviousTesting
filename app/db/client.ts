import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { initializeSchema } from './bootstrap'
import * as schema from './schema'

export type OrbitDatabase = BetterSQLite3Database<typeof schema>

/** Opens a store at `path` (`:memory:` for tests) with schema and triggers applied. */
export function createDb(path: string): { sqlite: Database.Database; db: OrbitDatabase } {
  // The db directory may not exist yet (fresh clone, freshly mounted volume).
  mkdirSync(dirname(path), { recursive: true })
  const sqlite = new Database(path)
  initializeSchema(sqlite)
  return { sqlite, db: drizzle(sqlite, { schema }) }
}

let singleton: OrbitDatabase | null = null
let sqliteHandle: Database.Database | null = null

/** The app's store. Path comes from ORBIT_DB_PATH; `data/orbit.db` in development. */
export function getDb(): OrbitDatabase {
  if (!singleton) {
    const opened = createDb(process.env.ORBIT_DB_PATH ?? 'data/orbit.db')
    sqliteHandle = opened.sqlite
    singleton = opened.db
  }
  return singleton
}

/** Closes and forgets the singleton. Test-only: lets a suite open a fresh store. */
export function closeDb(): void {
  sqliteHandle?.close()
  sqliteHandle = null
  singleton = null
}
