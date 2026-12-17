// CanCAD — IndexedDB-based autosave for designs.
// Large designs (multi-MB meshes) exceed localStorage's ~5 MB quota, so the
// serialized doc lives in an IndexedDB object store (no hard quota issues).
// On first load, existing localStorage designs are migrated into IndexedDB.
// The API shape is preserved from the old localStorage implementation, but
// every function is now async. Callers should await them.

import type { Doc, DocNode } from '../model/types'
import { serializeDoc, parseDoc } from './project'

export interface StorageAdapter {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  /** Number of stored keys (localStorage-like). */
  readonly length?: number
  /** The key at position `i` (localStorage-like). */
  key?: (i: number) => string | null
}

// ── IndexedDB layer ────────────────────────────────────────────────────────

const DB_NAME = 'boolforge'
const DB_VERSION = 2
const DESIGN_STORE = 'designs'
const META_STORE = 'meta'

let dbPromise: Promise<IDBDatabase> | null = null

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      // v1 stores were created without a keyPath (put() failed with DataError).
      // Bump to v2: drop and recreate with explicit keyPaths so put(value) works.
      if (db.objectStoreNames.contains(DESIGN_STORE)) db.deleteObjectStore(DESIGN_STORE)
      if (db.objectStoreNames.contains(META_STORE)) db.deleteObjectStore(META_STORE)
      db.createObjectStore(DESIGN_STORE, { keyPath: 'id' })
      db.createObjectStore(META_STORE, { keyPath: 'key' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'))
  })
  return dbPromise
}

function tx<T>(
  db: IDBDatabase,
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode)
    const req = fn(t.objectStore(storeName))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB operation failed'))
  })
}

// ── localStorage migration ─────────────────────────────────────────────────

const INDEX_KEY = 'boolforge:index'
const DESIGN_KEY_PREFIX = 'boolforge:design:'
const THUMB_KEY_PREFIX = 'boolforge:thumb:'

function ls(): StorageAdapter | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

let migrated = false
let migrating: Promise<void> | null = null

/**
 * Move any old localStorage designs/thumbnails into IndexedDB. Runs once per
 * page load, lazily, on the first storage operation. Safe to call repeatedly.
 */
export function migrateLocalStorage(): Promise<void> {
  if (migrated) return Promise.resolve()
  if (migrating) return migrating
  migrating = (async () => {
    const store = ls()
    if (!store) { migrated = true; return }
    try {
      const db = await openDB()
      // Index → meta
      const indexRaw = store.getItem(INDEX_KEY)
      if (indexRaw) {
        await tx(db, META_STORE, 'readwrite', (s) => s.put({ key: INDEX_KEY, value: indexRaw }))
      }
      // Designs
      const designIds: string[] = []
      try {
        const parsed = indexRaw ? JSON.parse(indexRaw) : []
        for (const e of parsed) if (e && typeof e.id === 'string') designIds.push(e.id)
      } catch { /* corrupt index — scan prefix below */ }
      for (const id of designIds) {
        const raw = store.getItem(`${DESIGN_KEY_PREFIX}${id}`)
        if (raw != null) {
          await tx(db, DESIGN_STORE, 'readwrite', (s) => s.put({ id, value: raw }))
          store.removeItem(`${DESIGN_KEY_PREFIX}${id}`)
        }
      }
      // Thumbnails + last-opened
      for (const id of designIds) {
        const thumb = store.getItem(`${THUMB_KEY_PREFIX}${id}`)
        if (thumb != null) {
          await tx(db, META_STORE, 'readwrite', (s) => s.put({ key: `${THUMB_KEY_PREFIX}${id}`, value: thumb }))
          store.removeItem(`${THUMB_KEY_PREFIX}${id}`)
        }
      }
      const last = store.getItem('boolforge:last-opened')
      if (last != null) {
        await tx(db, META_STORE, 'readwrite', (s) => s.put({ key: 'boolforge:last-opened', value: last }))
        store.removeItem('boolforge:last-opened')
      }
      if (indexRaw) store.removeItem(INDEX_KEY)
      // Clean up any design blobs not in the (possibly corrupt) index.
      try {
        const len = store.length
        const keyFn = store.key
        if (typeof len === 'number' && typeof keyFn === 'function') {
          for (let i = len - 1; i >= 0; i--) {
            const k = keyFn.call(store, i)
            if (k && k.startsWith(DESIGN_KEY_PREFIX)) store.removeItem(k)
          }
        }
      } catch { /* best effort */ }
    } catch {
      // IndexedDB unavailable — leave localStorage data alone.
      return
    }
    migrated = true
  })()
  return migrating
}

// ── public API (async, same names as before) ───────────────────────────────

interface IndexEntry { id: string; name: string; updatedAt: string }

// Resolve the adapter to use: an explicit injection (tests) takes priority,
// then the browser's global localStorage, then IndexedDB (adapter = null).
function resolveStore(storage?: StorageAdapter): StorageAdapter | null {
  return storage ?? ls()
}

async function readIndex(storage?: StorageAdapter): Promise<IndexEntry[]> {
  await migrateLocalStorage()
  const store = resolveStore(storage)
  if (store) {
    const raw = store.getItem(INDEX_KEY)
    if (raw) {
      try { return JSON.parse(raw) } catch { return [] }
    }
    return []
  }
  const db = await openDB()
  const rec = await tx<{ key: string; value: string } | undefined>(
    db, META_STORE, 'readonly', (s) => s.get(INDEX_KEY),
  )
  if (!rec) return []
  try { return JSON.parse(rec.value) } catch { return [] }
}

async function writeIndex(index: IndexEntry[], storage?: StorageAdapter): Promise<void> {
  await migrateLocalStorage()
  const store = resolveStore(storage)
  if (store) {
    store.setItem(INDEX_KEY, JSON.stringify(index))
    return
  }
  const db = await openDB()
  await tx(db, META_STORE, 'readwrite', (s) => s.put({ key: INDEX_KEY, value: JSON.stringify(index) }))
}

/**
 * List all saved designs. Returns [{ id, name, updatedAt }].
 */
export async function listDesigns(storage?: StorageAdapter): Promise<IndexEntry[]> {
  await migrateLocalStorage()
  const index = await readIndex(storage)
  // Filter to designs that actually exist (guards against stale index).
  const result: IndexEntry[] = []
  for (const entry of index) {
    const exists = await designExists(entry.id, storage)
    if (exists) result.push(entry)
  }
  return result
}

async function designExists(id: string, storage?: StorageAdapter): Promise<boolean> {
  await migrateLocalStorage()
  // NOTE: must mirror loadDesign's path choice. saveDesign writes docs to
  // IndexedDB when no adapter is injected, so in the browser (no storage
  // param) the existence check has to hit IndexedDB too — checking
  // localStorage here made listDesigns filter out every saved design.
  if (storage) return storage.getItem(`${DESIGN_KEY_PREFIX}${id}`) != null
  const db = await openDB()
  const rec = await tx<{ id: string; value: string } | undefined>(
    db, DESIGN_STORE, 'readonly', (s) => s.get(id),
  )
  return rec != null
}

/**
 * Save a design. Stores the serialized doc in IndexedDB (or the injected
 * adapter) and updates the index. Throws a friendly error on failure — the
 * caller shows a toast; the in-memory doc is never lost.
 */
export async function saveDesign(
  id: string,
  doc: Doc,
  storage?: StorageAdapter,
): Promise<void> {
  const serialized = serializeDoc(doc)
  await migrateLocalStorage()

  const index = await readIndex(storage)
  const idx = index.findIndex((e) => e.id === id)
  if (idx >= 0) index.splice(idx, 1)
  index.push({ id, name: doc.name, updatedAt: new Date().toISOString() })

  try {
    if (storage) {
      storage.setItem(`${DESIGN_KEY_PREFIX}${id}`, serialized)
      storage.setItem(INDEX_KEY, JSON.stringify(index))
    } else {
      const db = await openDB()
      // Write the design first, then the index, so a partial failure never
      // leaves an index entry pointing at nothing.
      await tx(db, DESIGN_STORE, 'readwrite', (s) => s.put({ id, value: serialized }))
      await writeIndex(index, storage)
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      throw new Error('Storage full — export your design to a file')
    }
    throw new Error('Could not save design — storage is unavailable')
  }
}

/**
 * Load a design by id. Returns null if not found.
 */
export async function loadDesign(
  id: string,
  storage?: StorageAdapter,
): Promise<Doc | null> {
  await migrateLocalStorage()
  let raw: string | null = null
  if (storage) {
    raw = storage.getItem(`${DESIGN_KEY_PREFIX}${id}`)
  } else {
    const db = await openDB()
    const rec = await tx<{ id: string; value: string } | undefined>(
      db, DESIGN_STORE, 'readonly', (s) => s.get(id),
    )
    raw = rec?.value ?? null
  }
  if (!raw) return null
  try {
    return parseDoc(raw)
  } catch {
    return null
  }
}

/**
 * Delete a design by id.
 */
export async function deleteDesign(
  id: string,
  storage?: StorageAdapter,
): Promise<void> {
  await migrateLocalStorage()
  if (storage) {
    storage.removeItem(`${DESIGN_KEY_PREFIX}${id}`)
  } else {
    const db = await openDB()
    await tx(db, DESIGN_STORE, 'readwrite', (s) => s.delete(id))
  }

  const index = await readIndex(storage)
  const filtered = index.filter((e) => e.id !== id)
  await writeIndex(filtered, storage)
}

/**
 * Get the last opened design id.
 */
export async function lastOpened(storage?: StorageAdapter): Promise<string | null> {
  await migrateLocalStorage()
  const store = resolveStore(storage)
  if (store) return store.getItem('boolforge:last-opened')
  const db = await openDB()
  const rec = await tx<{ key: string; value: string } | undefined>(
    db, META_STORE, 'readonly', (s) => s.get('boolforge:last-opened'),
  )
  return rec?.value ?? null
}

/**
 * Set the last opened design id.
 */
export async function setLastOpened(
  id: string,
  storage?: StorageAdapter,
): Promise<void> {
  await migrateLocalStorage()
  const store = resolveStore(storage)
  if (store) {
    store.setItem('boolforge:last-opened', id)
    return
  }
  const db = await openDB()
  await tx(db, META_STORE, 'readwrite', (s) => s.put({ key: 'boolforge:last-opened', value: id }))
}

/**
 * Save a thumbnail data URL for a design.
 */
export async function saveThumbnail(
  id: string,
  dataUrl: string,
  storage?: StorageAdapter,
): Promise<void> {
  await migrateLocalStorage()
  const store = resolveStore(storage)
  const key = `${THUMB_KEY_PREFIX}${id}`
  if (store) {
    store.setItem(key, dataUrl)
    return
  }
  const db = await openDB()
  await tx(db, META_STORE, 'readwrite', (s) => s.put({ key, value: dataUrl }))
}

/**
 * Load a thumbnail data URL for a design. Returns null if not found.
 */
export async function loadThumbnail(
  id: string,
  storage?: StorageAdapter,
): Promise<string | null> {
  await migrateLocalStorage()
  const store = resolveStore(storage)
  const key = `${THUMB_KEY_PREFIX}${id}`
  if (store) return store.getItem(key)
  const db = await openDB()
  const rec = await tx<{ key: string; value: string } | undefined>(
    db, META_STORE, 'readonly', (s) => s.get(key),
  )
  return rec?.value ?? null
}

/**
 * Rename a design in the index.
 */
export async function renameDesign(
  id: string,
  newName: string,
  storage?: StorageAdapter,
): Promise<void> {
  await migrateLocalStorage()
  const index = await readIndex(storage)
  const entry = index.find((e) => e.id === id)
  if (!entry) return
  entry.name = newName
  entry.updatedAt = new Date().toISOString()
  await writeIndex(index, storage)
}

// ── low-level IDB primitives ───────────────────────────────────────────────
// Shared with versionHistory.ts (snapshot docs reuse the 'designs' store with
// a 'boolforge:ver:' key prefix; version indexes live in the 'meta' store).

/** Raw serialized value from the designs store, or null if missing. */
export async function idbGetRaw(id: string): Promise<string | null> {
  const db = await openDB()
  const rec = await tx<{ id: string; value: string } | undefined>(
    db, DESIGN_STORE, 'readonly', (s) => s.get(id),
  )
  return rec?.value ?? null
}

/** Write a raw serialized value to the designs store. */
export async function idbPutRaw(id: string, value: string): Promise<void> {
  const db = await openDB()
  await tx(db, DESIGN_STORE, 'readwrite', (s) => s.put({ id, value }))
}

/** Delete a raw value from the designs store. */
export async function idbDeleteRaw(id: string): Promise<void> {
  const db = await openDB()
  await tx(db, DESIGN_STORE, 'readwrite', (s) => s.delete(id))
}

/** Read a meta-store value, or null if missing. */
export async function idbGetMeta(key: string): Promise<string | null> {
  const db = await openDB()
  const rec = await tx<{ key: string; value: string } | undefined>(
    db, META_STORE, 'readonly', (s) => s.get(key),
  )
  return rec?.value ?? null
}

/** Write a meta-store value. */
export async function idbPutMeta(key: string, value: string): Promise<void> {
  const db = await openDB()
  await tx(db, META_STORE, 'readwrite', (s) => s.put({ key, value }))
}

/** Delete a meta-store record. */
export async function idbDeleteMeta(key: string): Promise<void> {
  const db = await openDB()
  await tx(db, META_STORE, 'readwrite', (s) => s.delete(key))
}

/**
 * Duplicate a design. Copies the doc under a new id and updates the index.
 * Returns the new design id.
 *
 * NOTE: version history is deliberately NOT copied. Snapshots are keyed by the
 * ORIGINAL design id (boolforge:ver:<designId>:<versionId>), so they stay
 * attached to the original design; the copy starts with a clean history.
 * Snapshot the copy separately if you need a restore point for it.
 */
export async function duplicateDesign(
  id: string,
  storage?: StorageAdapter,
): Promise<string> {
  const doc = await loadDesign(id, storage)
  if (!doc) throw new Error(`Design "${id}" not found`)

  const newId = `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const newDoc: Doc = { ...doc, name: `${doc.name} (copy)` }

  // Re-key all nodes to new ids and update parentId references.
  const idMap: Record<string, string> = {}
  const newNodes: Record<string, DocNode> = {}
  for (const [nodeId, node] of Object.entries(doc.nodes)) {
    const newKey = `${nodeId}_copy_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    idMap[nodeId] = newKey
    const newNode: DocNode = {
      ...node,
      id: newKey,
      parentId: node.parentId ? (idMap[node.parentId] ?? node.parentId) : null,
    }
    newNodes[newKey] = newNode
  }
  newDoc.nodes = newNodes
  newDoc.rootOrder = Object.keys(newNodes)

  await saveDesign(newId, newDoc, storage)
  return newId
}
