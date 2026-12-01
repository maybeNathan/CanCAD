// BoolForge v2 zustand store: doc, selection, clipboard, undo/redo history.
import { create } from 'zustand'
import type { Doc, DocNode, DocSettings } from './types'
import { emptyDoc } from './types'
import {
  alignNodes,
  addShape as opAddShape,
  collectSubtree,
  deleteNodes,
  dropToWorkplane,
  duplicateNodes,
  groupNodes,
  mirrorNodes,
  pasteSubtree,
  setHole,
  ungroupNode,
  updateNode as opUpdateNode,
  type AddShapeInit,
  type Clipboard,
  type NodePatch,
} from './ops'

const HISTORY_CAP = 200

interface BBox {
  min: [number, number, number]
  max: [number, number, number]
}

export interface StoreState {
  doc: Doc
  selection: string[]
  clipboard: Clipboard | null
  past: { doc: Doc; selection: string[] }[]
  future: { doc: Doc; selection: string[] }[]
  interacting: boolean
  pasteCount: number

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
  mirror: (axis: 0 | 1 | 2) => void
  align: (axis: 0 | 1 | 2, mode: 'min' | 'center' | 'max', bboxes: Record<string, BBox>) => void
  dropToWorkplane: (bboxes: Record<string, BBox>) => void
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

    addShape: (init) => {
      const s = get()
      const { doc, id } = opAddShape(s.doc, init)
      if (!s.interacting) {
        const past = [...s.past, { doc: s.doc, selection: s.selection }].slice(-HISTORY_CAP)
        set({ doc, past, future: [], selection: [id] })
      } else {
        set({ doc, selection: [id] })
      }
      return id
    },

    updateNode: (id, patch) => {
      mutate((doc) => opUpdateNode(doc, id, patch))
    },

    updateNodes: (patches) => {
      mutate((doc) => {
        let d = doc
        for (const [id, patch] of Object.entries(patches)) d = opUpdateNode(d, id, patch)
        return d
      })
    },

    deleteSelected: () => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => deleteNodes(doc, ids))
    },

    duplicateSelected: () => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      const { doc, ids: map } = duplicateNodes(get().doc, ids, [0, 0, 0])
      const newIds = ids.map((id) => map[id]).filter(Boolean)
      applyDoc(doc)
      set({ selection: newIds })
    },

    copy: () => {
      const s = get()
      set({ clipboard: collectSubtree(s.doc, s.selection) })
    },

    paste: () => {
      const s = get()
      if (!s.clipboard) return
      const offset: [number, number, number] = [10 * (s.pasteCount + 1), 10 * (s.pasteCount + 1), 0]
      const { doc, ids } = pasteSubtree(s.doc, s.clipboard, offset)
      applyDoc(doc)
      set({ selection: ids, pasteCount: s.pasteCount + 1 })
    },

    group: () => {
      const ids = [...get().selection]
      if (ids.length < 1) return
      const result = groupNodes(get().doc, ids)
      applyDoc(result.doc)
      set({ selection: [result.id] })
    },

    ungroup: () => {
      const s = get()
      if (s.selection.length !== 1) return
      const gid = s.selection[0]
      const group = s.doc.nodes[gid]
      if (!group || group.type !== 'group') return
      const childIds = [...group.children]
      applyDoc(ungroupNode(s.doc, gid))
      set({ selection: childIds.filter((id) => get().doc.nodes[id] !== undefined) })
    },

    setHole: (hole) => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => setHole(doc, ids, hole))
    },

    mirror: (axis) => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => mirrorNodes(doc, ids, axis))
    },

    align: (axis, mode, bboxes) => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => alignNodes(doc, ids, axis, mode, bboxes))
    },

    dropToWorkplane: (bboxes) => {
      const ids = [...get().selection]
      if (ids.length === 0) return
      mutate((doc) => dropToWorkplane(doc, ids, bboxes))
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
      set({ doc, past: [], future: [], selection: [], clipboard: null, pasteCount: 0 })
    },

    newDoc: () => {
      const s = get()
      const doc = emptyDoc()
      const past = [...s.past, { doc: s.doc, selection: s.selection }].slice(-HISTORY_CAP)
      set({ doc, past, future: [], selection: [], clipboard: null, pasteCount: 0 })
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
