// Tiny zustand store for toast notifications.
// A toast can carry an action button (label + callback) — e.g. the import
// flow's "Scale ×25.4 (was inches)". Action toasts stay longer (8 s).
import { create } from 'zustand'

export interface Toast {
  id: string
  message: string
  level?: 'info' | 'error'
  action?: { label: string; onClick: () => void }
}

interface ToastState {
  toasts: Toast[]
  addToast: (
    message: string,
    level?: 'info' | 'error',
    actionLabel?: string,
    actionClick?: () => void,
  ) => void
  dismissToast: (id: string) => void
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  addToast: (message, level = 'info', actionLabel, actionClick) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const action = actionLabel && actionClick ? { label: actionLabel, onClick: actionClick } : undefined
    set((s) => ({ toasts: [...s.toasts, { id, message, level, action }] }))
    // Auto-dismiss after 4s (8s when there is an action button).
    const ttl = action ? 8000 : 4000
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
    }, ttl)
  },
  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },
}))
