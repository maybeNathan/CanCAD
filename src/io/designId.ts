// BoolForge — the current design id shared by autosave and the Designs dashboard.
// Tiny zustand store so useAutosave, the Toolbar and Dashboard all agree on
// which localStorage design is being edited.
import { create } from 'zustand'
import { lastOpened } from './autosave'

const DESIGN_ID_KEY = 'boolforge:design-id'

function initialId(): string {
  try {
    const stored = localStorage.getItem(DESIGN_ID_KEY)
    if (stored) return stored
    const id = 'design_' + Math.random().toString(36).slice(2, 10)
    localStorage.setItem(DESIGN_ID_KEY, id)
    return id
  } catch {
    return 'design_' + Math.random().toString(36).slice(2, 10)
  }
}

function persist(id: string): void {
  try {
    localStorage.setItem(DESIGN_ID_KEY, id)
  } catch {
    // storage unavailable — keep the in-memory id
  }
}

interface DesignIdState {
  designId: string
  setDesignId: (id: string) => void
  /** New random id (fresh design, not yet saved). */
  newDesignId: () => string
}

export const useDesignIdStore = create<DesignIdState>((set, get) => ({
  designId: initialId(),
  setDesignId: (id) => {
    persist(id)
    set({ designId: id })
  },
  newDesignId: () => {
    const id = 'design_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
    get().setDesignId(id)
    return id
  },
}))

// Non-hook accessors (autosave hook, dashboard wiring, tests).
export function getCurrentDesignId(): string {
  return useDesignIdStore.getState().designId
}

export function setCurrentDesignId(id: string): void {
  useDesignIdStore.getState().setDesignId(id)
}

export function newDesignId(): string {
  return useDesignIdStore.getState().newDesignId()
}

// Resolve the id to open at startup: the last opened design (async — IndexedDB),
// falling back to the persisted / generated id.
export async function resolveStartupDesignId(): Promise<string> {
  try {
    const last = await lastOpened()
    if (last) return last
  } catch { /* storage unavailable */ }
  return getCurrentDesignId()
}
