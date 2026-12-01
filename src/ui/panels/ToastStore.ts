// Tiny zustand store for toast notifications.
import { create } from 'zustand'

export interface Toast {
  id: string
  message: string
  level?: 'info' | 'error'
}

interface ToastState {
  toasts: Toast[]
  addToast: (message: string, level?: 'info' | 'error') => void
  dismissToast: (id: string) => void
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  addToast: (message, level = 'info') => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    set((s) => ({ toasts: [...s.toasts, { id, message, level }] }))
    // Auto-dismiss after 4s
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
    }, 4000)
  },
  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },
}))
