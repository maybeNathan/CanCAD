// CanCAD v2 zustand store: doc, selection, clipboard, undo/redo history.
import { create } from 'zustand'
import type { Doc, DocNode, DocSettings, ShellSpec, BlendSpec, Vec3 } from './types'
import { emptyDoc } from './types'
import {
  alignNodes,
  addShape as opAddShape,
  collectSubtree,
  deleteNodes,
  distributeNodes,
  dropToWorkplane,
  duplicateNodes,
  groupNodes,
  mirrorNodes,
  pasteSubtree,
  patternNodes,
  repeatDuplicate,
  scaleNodes,
  setHole,
  setShell as opSetShell,
  setBlend as opSetBlend,
  ungroupNode,
  updateNode as opUpdateNode,
  type AddShapeInit,
  type Clipboard,
  type NodePatch,
  type PatternSpec,
} from './ops'

const HISTORY_CAP = 200
const CLIPBOARD_KEY = 'boolforge:clipboard'

// Feature-detect localStorage (node tests may not have it).
function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null
  } catch {
    return false
  }
}

function saveClipboard(clip: Clipboard): void {
  if (hasLocalStorage()) {
    try {
      localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(clip))
    } catch { /* quota, etc. */ }
  }
}

function loadClipboard(): Clipboard | null {
  if (!hasLocalStorage()) return null
  try {
    const raw = localStorage.getItem(CLIPBOARD_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

interface BBox {
  min: [number, number, number]
  max: [number, number, number]
}

export interface LastDuplicate {
  sourceIds: string[]
  copyIds: string[]
}

export interface StoreState {
  doc: Doc
  selection: string[]
  clipboard: Clipboard | null
  past: { doc: Doc; selection: string[] }[]
  future: { doc: Doc; selection: string[] }[]
  interacting: boolean
  pasteCount: number
  lastDuplicate: LastDuplicate | null

  addShape: (init: AddShapeInit) => string
  updateNode: (id: string, patch: NodePatch) => void
  updateNodes: (patches: Record<string, NodePatch>) => void
  deleteSelected: () => void
  duplicateSelected: () => void
  copy: () => void
  paste: () => void
  group: () => void
  ungroup: () => void
  setHole: (hole: boolean) => void
  setShell: (ids: string[], spec: ShellSpec | undefined) => void
  setBlend: (ids: string[], spec: BlendSpec | undefined) => void
  mirror: (axis: 0 | 1 | 2) => void
  align: (axis: 0 | 1 | 2, mode: 'min' | 'center' | 'max', bboxes: Record<string, BBox>) => void
  distribute: (axis: 0 | 1 | 2, mode: 'centers' | 'gaps', bboxes: Record<string, BBox>) => void
  pattern: (spec: PatternSpec) => void
  dropToWorkplane: (bboxes: Record<string, BBox>) => void
  scaleSelected: (factor: Vec3, pivot: Vec3) => void
  select: (ids: string[]) => void
  toggleSelect: (id: string) => void
  clearSelection: () => void
  undo: () => void
  redo: () => void
  canUndo: () => boolean
  canRedo: () => boolean
  loadDoc: (doc: Doc) => void
  newDoc: () => void
  setSettings: (patch: Partial<DocSettings>) => void
  renameDoc: (name: string) => void
  beginInteraction: () => void
  endInteraction: () => void
  applyDoc: (doc: Doc) => void
}

// Keeps only ids that still exist in `doc`.
function filterSelection(doc: Doc, selection: string[]): string[] {
  return selection.filter((id) => doc.nodes[id] !== undefined)
}

export const useStore = create<StoreState>((set, get) => {
  // Applies an already-computed doc with history (skipped while interacting).
  const applyDoc = (doc: Doc): void => {
    const s = get()
    if (s.interacting) {
      set({ doc, selection: filterSelection(doc, s.selection) })
      return
    }
    const past = [...s.past, { doc: s.doc, selection: s.selection }].slice(-HISTORY_CAP)
    set({ doc, past, future: [], selection: filterSelection(doc, s.selection) })
  }

  // Applies a doc mutation function with history. Returns the new doc.
  const mutate = (fn: (doc: Doc) => Doc): Doc => {
    const doc = fn(get().doc)
    applyDoc(doc)
    return doc
  }

  return {
    doc: emptyDoc(),
    selection: [],
    clipboard: null,
    past: [],
    future: [],
    interacting: false,
    pasteCount: 0,
    lastDuplicate: null,

    addShape: (init) => {
      const s = get()
      const { doc, id } = opAddShape(s.doc, init)
      if (!s.interacting) {
        const past = [...s.past, { doc: s.doc, selection: s.selection }].slice(-HISTORY_CAP)
        set({ doc, past, future: [], selection: [id], lastDuplicate: null })
      } else {
        set({ doc, selection: [id], lastDuplicate: null })
      }
      return id
    },

    updateNode: (id, patch) => {
      mutate((doc) => opUpdateNode(doc, id, patch))
      // Moving/rotating the fresh copies keeps "duplicate and repeat" armed.
      if (!get().lastDuplicate?.copyIds.includes(id)) set({ lastDuplicate: null })
    },

    updateNodes: (patches) => {
      mutate((doc) => {
        let d = doc
        for (const [id, patch] of Object.entries(patches)) d = opUpdateNode(d, id, patch)
        return d
      })
      const ld = get().lastDuplicate
      if (!ld || !Object.keys(patches).every((id) => ld.copyIds.includes(id))) set({ lastDuplicate: null })
    },

    deleteSelected: () => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => deleteNodes(doc, ids))
      set({ lastDuplicate: null })
    },

    duplicateSelected: () => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      const s = get()
      const doc = s.doc

      // Check if we can repeat: selection equals previous copyIds and lastDuplicate is set.
      if (
        s.lastDuplicate &&
        s.lastDuplicate.copyIds.length === ids.length &&
        s.lastDuplicate.copyIds.every((id, i) => id === ids[i])
      ) {
        // Smart repeat: apply the same transform delta again.
        const { doc: d2, ids: map } = repeatDuplicate(doc, s.lastDuplicate.sourceIds, s.lastDuplicate.copyIds)
        // repeatDuplicate's map is keyed by SOURCE id
        const newIds = s.lastDuplicate.sourceIds.map((id) => map[id]).filter(Boolean)
        applyDoc(d2)
        set({ selection: newIds, lastDuplicate: { sourceIds: s.lastDuplicate.copyIds, copyIds: newIds } })
        return
      }

      // Plain duplicate.
      const { doc: d, ids: map } = duplicateNodes(doc, ids, [0, 0, 0])
      const newIds = ids.map((id) => map[id]).filter(Boolean)
      applyDoc(d)
      set({ selection: newIds, lastDuplicate: { sourceIds: ids, copyIds: newIds } })
    },

    copy: () => {
      const s = get()
      const clip = collectSubtree(s.doc, s.selection)
      saveClipboard(clip)
      set({ clipboard: clip })
    },

    paste: () => {
      const s = get()
      let clip = s.clipboard
      if (!clip) {
        clip = loadClipboard()
        if (!clip) return
      }
      const offset: [number, number, number] = [10 * (s.pasteCount + 1), 10 * (s.pasteCount + 1), 0]
      const { doc, ids } = pasteSubtree(s.doc, clip, offset)
      applyDoc(doc)
      set({ selection: ids, pasteCount: s.pasteCount + 1, lastDuplicate: null })
    },

    group: () => {
      const ids = [...get().selection]
      if (ids.length < 1) return
      const result = groupNodes(get().doc, ids)
      applyDoc(result.doc)
      set({ selection: [result.id], lastDuplicate: null })
    },

    ungroup: () => {
      const s = get()
      if (s.selection.length !== 1) return
      const gid = s.selection[0]
      const group = s.doc.nodes[gid]
      if (!group || group.type !== 'group') return
      const childIds = [...group.children]
      applyDoc(ungroupNode(s.doc, gid))
      set({ selection: childIds.filter((id) => get().doc.nodes[id] !== undefined), lastDuplicate: null })
    },

    setHole: (hole) => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => setHole(doc, ids, hole))
      set({ lastDuplicate: null })
    },

    setShell: (ids, spec) => {
      const list = ids.length > 0 ? [...ids] : [...get().selection]
      if (list.length === 0) return
      mutate((doc) => opSetShell(doc, list, spec))
      set({ lastDuplicate: null })
    },

    setBlend: (ids, spec) => {
      const list = ids.length > 0 ? [...ids] : [...get().selection]
      if (list.length === 0) return
      mutate((doc) => opSetBlend(doc, list, spec))
      set({ lastDuplicate: null })
    },

    mirror: (axis) => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => mirrorNodes(doc, ids, axis))
      set({ lastDuplicate: null })
    },

    align: (axis, mode, bboxes) => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => alignNodes(doc, ids, axis, mode, bboxes))
      set({ lastDuplicate: null })
    },

    distribute: (axis, mode, bboxes) => {
      const ids = [...get().selection]
      if (ids.length < 3) return
      mutate((doc) => distributeNodes(doc, ids, axis, mode, bboxes))
      set({ lastDuplicate: null })
    },

    pattern: (spec) => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => patternNodes(doc, ids, spec).doc)
      set({ lastDuplicate: null })
    },

    dropToWorkplane: (bboxes) => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => dropToWorkplane(doc, ids, bboxes))
      set({ lastDuplicate: null })
    },

    scaleSelected: (factor, pivot) => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => scaleNodes(doc, ids, factor, pivot))
    },

    select: (ids) => {
      set({ selection: filterSelection(get().doc, ids) })
    },

    toggleSelect: (id) => {
      const sel = get().selection
      const next = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]
      set({ selection: filterSelection(get().doc, next) })
    },

    clearSelection: () => {
      set({ selection: [] })
    },

    undo: () => {
      const s = get()
      if (s.past.length === 0) return
      const prev = s.past[s.past.length - 1]
      set({
        doc: prev.doc,
        past: s.past.slice(0, -1),
        future: [{ doc: s.doc, selection: s.selection }, ...s.future],
        selection: filterSelection(prev.doc, prev.selection),
      })
    },

    redo: () => {
      const s = get()
      if (s.future.length === 0) return
      const next = s.future[0]
      set({
        doc: next.doc,
        past: [...s.past, { doc: s.doc, selection: s.selection }].slice(-HISTORY_CAP),
        future: s.future.slice(1),
        selection: filterSelection(next.doc, next.selection),
      })
    },

    canUndo: () => get().past.length > 0,
    canRedo: () => get().future.length > 0,

    loadDoc: (doc) => {
      set({ doc, past: [], future: [], selection: [], clipboard: null, pasteCount: 0, lastDuplicate: null })
    },

    newDoc: () => {
      const s = get()
      const doc = emptyDoc()
      const past = [...s.past, { doc: s.doc, selection: s.selection }].slice(-HISTORY_CAP)
      set({ doc, past, future: [], selection: [], clipboard: null, pasteCount: 0, lastDuplicate: null })
    },

    setSettings: (patch) => {
      set({ doc: { ...get().doc, settings: { ...get().doc.settings, ...patch } } })
    },

    renameDoc: (name) => {
      set({ doc: { ...get().doc, name } })
    },

    beginInteraction: () => {
      const s = get()
      if (s.interacting) return
      set({ past: [...s.past, { doc: s.doc, selection: s.selection }].slice(-HISTORY_CAP), future: [], interacting: true })
    },

    endInteraction: () => {
      set({ interacting: false })
    },

    applyDoc: (doc) => {
      const s = get()
      const past = [...s.past, { doc: s.doc, selection: s.selection }].slice(-HISTORY_CAP)
      set({ doc, past, future: [], selection: filterSelection(doc, s.selection) })
    },
  }
})

export const getState = useStore.getState
