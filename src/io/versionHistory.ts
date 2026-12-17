// CanCAD — named version history (roadmap §6): user-named snapshots of a
// design's doc, stored alongside autosave. Autosave keeps ONE rolling copy per
// design; versions keep many, named, with restore and delete.
//
// Storage layout — same dual-path convention as autosave.ts, with one
// deliberate difference: when a StorageAdapter is injected (tests) everything
// lives in that adapter; otherwise the browser path uses IndexedDB directly
// for BOTH the version index and the snapshot docs. Version history never
// touches plain localStorage — a half-localStorage/half-IDB split is exactly
// how autosave's designExists once checked the wrong store.
//
// Keys:
//   index: boolforge:versions:<designId>        -> JSON VersionMeta[] (newest first)
//   doc:   boolforge:ver:<designId>:<versionId> -> serializeDoc(doc)
//
// Version doc records live in the same IndexedDB 'designs' store as autosave
// docs but with the 'boolforge:ver:' key prefix, so they can never collide
// with design ids (id_.../design_...) and autosave's index/cleanup ignores
// them. History is capped at VERSION_CAP per design; the oldest snapshots are
// evicted (index entry AND doc record) when the cap is exceeded.

import type { Doc } from '../model/types'
import { serializeDoc, parseDoc } from './project'
import type { StorageAdapter } from './autosave'
import {
  idbGetRaw,
  idbPutRaw,
  idbDeleteRaw,
  idbGetMeta,
  idbPutMeta,
  idbDeleteMeta,
  deleteDesign,
} from './autosave'

export interface VersionMeta {
  id: string
  name: string
  createdAt: string // ISO timestamp
  bytes: number // serialized doc length
}

/** Max snapshots kept per design; oldest are evicted beyond this. */
export const VERSION_CAP = 50

const INDEX_PREFIX = 'boolforge:versions:'
const DOC_PREFIX = 'boolforge:ver:'

function indexKey(designId: string): string {
  return INDEX_PREFIX + designId
}

function docKey(designId: string, versionId: string): string {
  return DOC_PREFIX + designId + ':' + versionId
}

async function readIndex(designId: string, storage?: StorageAdapter): Promise<VersionMeta[]> {
  const key = indexKey(designId)
  const raw = storage ? storage.getItem(key) : await idbGetMeta(key)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as VersionMeta[]) : []
  } catch {
    return [] // corrupted index — degrade to empty, recover on next snapshot
  }
}

async function writeIndex(
  designId: string,
  metas: VersionMeta[],
  storage?: StorageAdapter,
): Promise<void> {
  const key = indexKey(designId)
  const raw = JSON.stringify(metas)
  if (storage) storage.setItem(key, raw)
  else await idbPutMeta(key, raw)
}

async function putDoc(
  designId: string,
  versionId: string,
  serialized: string,
  storage?: StorageAdapter,
): Promise<void> {
  const key = docKey(designId, versionId)
  if (storage) storage.setItem(key, serialized)
  else await idbPutRaw(key, serialized)
}

async function getDoc(
  designId: string,
  versionId: string,
  storage?: StorageAdapter,
): Promise<string | null> {
  const key = docKey(designId, versionId)
  return storage ? storage.getItem(key) : await idbGetRaw(key)
}

async function delDoc(
  designId: string,
  versionId: string,
  storage?: StorageAdapter,
): Promise<void> {
  const key = docKey(designId, versionId)
  if (storage) storage.removeItem(key)
  else await idbDeleteRaw(key)
}

/**
 * List a design's versions, newest first.
 */
export async function listVersions(
  designId: string,
  storage?: StorageAdapter,
): Promise<VersionMeta[]> {
  return readIndex(designId, storage)
}

/**
 * Snapshot `doc` under a user-given name. Blank names get "Snapshot N".
 * Writes the doc record first, then the index — a partial failure never
 * leaves an index entry pointing at nothing. Enforces VERSION_CAP by evicting
 * the oldest snapshots (doc record included). Returns the new version's meta.
 */
export async function snapshotVersion(
  designId: string,
  doc: Doc,
  name: string,
  storage?: StorageAdapter,
): Promise<VersionMeta> {
  const serialized = serializeDoc(doc)
  const metas = await readIndex(designId, storage)
  const trimmed = name.trim()
  const meta: VersionMeta = {
    id: `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name: trimmed || `Snapshot ${metas.length + 1}`,
    createdAt: new Date().toISOString(),
    bytes: serialized.length,
  }
  await putDoc(designId, meta.id, serialized, storage)
  const next = [meta, ...metas]
  while (next.length > VERSION_CAP) {
    const evicted = next.pop()!
    await delDoc(designId, evicted.id, storage)
  }
  await writeIndex(designId, next, storage)
  return meta
}

/**
 * Snapshot a design's CURRENT doc — the helper in-editor UI uses for a
 * "Snapshot now" action (the button itself is wired elsewhere; this module
 * stays free of store/React dependencies). A thin wrapper over
 * snapshotVersion: the caller passes the doc (e.g. straight from the store).
 */
export async function snapshotCurrent(
  designId: string,
  doc: Doc,
  name: string,
  storage?: StorageAdapter,
): Promise<VersionMeta> {
  return snapshotVersion(designId, doc, name, storage)
}

/**
 * Load a snapshot's doc. Returns null if the version (or its doc) is missing,
 * or if the stored doc fails to parse.
 */
export async function loadVersion(
  designId: string,
  versionId: string,
  storage?: StorageAdapter,
): Promise<Doc | null> {
  const raw = await getDoc(designId, versionId, storage)
  if (!raw) return null
  try {
    return parseDoc(raw)
  } catch {
    return null
  }
}

/**
 * Delete a version (doc record + index entry). No-op if the id is unknown.
 */
export async function deleteVersion(
  designId: string,
  versionId: string,
  storage?: StorageAdapter,
): Promise<void> {
  await delDoc(designId, versionId, storage)
  const metas = await readIndex(designId, storage)
  const next = metas.filter((m) => m.id !== versionId)
  if (next.length !== metas.length) await writeIndex(designId, next, storage)
}

/**
 * Delete EVERY version of a design: all doc records plus the index. Used when
 * the design itself is deleted, so snapshots don't linger in storage forever.
 * Doc records go first, the index last: if a failure lands between the two,
 * the index still describes what remains and loadVersion tolerates missing
 * docs — the reverse order would orphan doc records nothing can reach.
 * No-op for a design with no versions.
 */
export async function deleteAllVersions(
  designId: string,
  storage?: StorageAdapter,
): Promise<void> {
  const metas = await readIndex(designId, storage)
  for (const m of metas) await delDoc(designId, m.id, storage)
  const key = indexKey(designId)
  if (storage) storage.removeItem(key)
  else await idbDeleteMeta(key)
}

/**
 * Delete a design AND its version history — the dashboard's delete path.
 * Lives here rather than inside autosave.deleteDesign to keep the import
 * graph acyclic: versionHistory imports autosave, never the other way round.
 * Versions are deleted first: if the design delete then fails, the design is
 * still there and the user can retry, whereas the reverse order could leave
 * snapshot records behind that no UI can ever reach again.
 */
export async function deleteDesignWithVersions(
  designId: string,
  storage?: StorageAdapter,
): Promise<void> {
  await deleteAllVersions(designId, storage)
  await deleteDesign(designId, storage)
}