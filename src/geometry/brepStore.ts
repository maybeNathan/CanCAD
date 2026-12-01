// BoolForge — tiny zustand store for async B-rep (OpenCascade) fillet results.
// `version` bumps whenever a filleted mesh resolves, so the viewport / evaluate
// cache can refresh. `pending` counts in-flight worker builds; `errors` holds
// per-node failure messages for the Inspector.
import { create } from 'zustand'

export interface BrepStoreState {
  version: number
  pending: number
  errors: Record<string, string>
}

interface BrepActions {
  bumpVersion(): void
  setPending(n: number): void
  setError(id: string, message: string | null): void
}

export const useBrepStore = create<BrepStoreState & BrepActions>((set) => ({
  version: 0,
  pending: 0,
  errors: {},

  bumpVersion: () => set((s) => ({ version: s.version + 1 })),
  setPending: (n) => set({ pending: Math.max(0, n) }),
  setError: (id, message) =>
    set((s) => {
      const errors = { ...s.errors }
      if (message === null) delete errors[id]
      else errors[id] = message
      return { errors }
    }),
}))
