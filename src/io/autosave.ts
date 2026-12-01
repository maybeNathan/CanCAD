// BoolForge — localStorage-based autosave for designs.
// Works with any storage object implementing getItem/setItem/removeItem.
// Default: globalThis.localStorage when present.

import type { Doc } from '../model/types'
import { serializeDoc, parseDoc } from './project'

export interface StorageAdapter {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const INDEX_KEY = 'boolforge:index'
const DESIGN_KEY_PREFIX = 'boolforge:design:'

function designKey(id: string): string {
  return `${DESIGN_KEY_PREFIX}${id}`
}

/**
 * List all saved designs. Returns [{ id, name, updatedAt }].
 */
export function listDesigns(storage?: StorageAdapter): Array<{
  id: string
  name: string
  updatedAt: string
}> {
  const store = storage ?? getGlobalStorage()
  const indexRaw = store.getItem(INDEX_KEY)
  if (!indexRaw) return []

  let index: Array<{ id: string; name: string; updatedAt: string }>
  try {
    index = JSON.parse(indexRaw)
  } catch {
    return []
  }

  return index
}

/**
 * Save a design. Stores the doc under 'boolforge:design:<id>' and updates
 * the index. Catches QuotaExceededError and throws a friendly message.
 */
export function saveDesign(
  id: string,
  doc: Doc,
  storage?: StorageAdapter,
): void {
  const store = storage ?? getGlobalStorage()
  const serialized = serializeDoc(doc)

  try {
    // Update index
    const indexRaw = store.getItem(INDEX_KEY)
    let index: Array<{ id: string; name: string; updatedAt: string }> = []
    if (indexRaw) {
      try {
        index = JSON.parse(indexRaw)
      } catch {
        index = []
      }
    }

    // Remove existing entry for this id, then add updated one.
    index = index.filter((e) => e.id !== id)
    index.push({
      id,
      name: doc.name,
      updatedAt: new Date().toISOString(),
    })

    store.setItem(INDEX_KEY, JSON.stringify(index))
    store.setItem(designKey(id), serialized)
  } catch (err) {
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      throw new Error(
        'Storage full — export your design to a file',
      )
    }
    throw err
  }
}

/**
 * Load a design by id. Returns null if not found.
 */
export function loadDesign(
  id: string,
  storage?: StorageAdapter,
): Doc | null {
  const store = storage ?? getGlobalStorage()
  const raw = store.getItem(designKey(id))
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
export function deleteDesign(
  id: string,
  storage?: StorageAdapter,
): void {
  const store = storage ?? getGlobalStorage()
  store.removeItem(designKey(id))

  // Update index
  const indexRaw = store.getItem(INDEX_KEY)
  if (indexRaw) {
    try {
      const index = JSON.parse(indexRaw)
      const filtered = index.filter((e: { id: string }) => e.id !== id)
      store.setItem(INDEX_KEY, JSON.stringify(filtered))
    } catch {
      store.removeItem(INDEX_KEY)
    }
  }
}

/**
 * Get the last opened design id.
 */
export function lastOpened(storage?: StorageAdapter): string | null {
  const store = storage ?? getGlobalStorage()
  return store.getItem('boolforge:last-opened')
}

/**
 * Set the last opened design id.
 */
export function setLastOpened(
  id: string,
  storage?: StorageAdapter,
): void {
  const store = storage ?? getGlobalStorage()
  store.setItem('boolforge:last-opened', id)
}

/**
 * Get the global storage adapter (localStorage when available).
 */
function getGlobalStorage(): StorageAdapter {
  if (typeof globalThis.localStorage !== 'undefined') {
    return globalThis.localStorage
  }
  // Fallback for environments without localStorage.
  const data: Record<string, string> = {}
  return {
    getItem(key: string): string | null {
      return data[key] ?? null
    },
    setItem(key: string, value: string): void {
      data[key] = value
    },
    removeItem(key: string): void {
      delete data[key]
    },
  }
}
