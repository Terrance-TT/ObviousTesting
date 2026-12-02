/**
 * Loads the taxonomy release's boundary items into the operational store.
 * The app serves items from the store; this is the only path that fills it,
 * and it fills it from the release file and nothing else.
 */
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeDb, getDb } from '../../app/db/client'
import { getRelease, loadItemsIntoStore } from '../../app/db/items'
import { items } from '../../app/db/schema'

// getDb() opens the store lazily on first call, so setting the path first works.
const dbPath = resolve(process.env.ORBIT_DB_PATH ?? 'data/orbit.db')
mkdirSync(resolve(dbPath, '..'), { recursive: true })
process.env.ORBIT_DB_PATH = dbPath

const release = getRelease()
const loaded = loadItemsIntoStore(release)
const total = getDb().select().from(items).all().length

console.log(`Store ready: ${dbPath}`)
console.log(`  release: ${release.release}`)
console.log(`  newly loaded: ${loaded}`)
console.log(`  items in store: ${total}`)
closeDb()
