// BoolForge — zustand store for async shell (hollow) results computed in the shell worker.
// `version` bumps whenever a shelled mesh resolves (evaluate/sync caches fold it into their hash),
// `pending` counts in-flight shell jobs (UI shows "Computing shell…"), `errors` holds per-node
// failure messages for the Inspector.
import { create } from 'zustand'

export interface ShellStoreState {
  version: number
  pending: number
  errors: Record<string, string>
}

interface ShellActions {
  bumpVersion(): void
  setPending(n: number): void
  setError(id: string, message: string | null): void
}

export const useShellStore = create<ShellStoreState & ShellActions>((set) => ({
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
