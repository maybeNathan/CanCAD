// BoolForge — toast notification component.
import { useEffect, useState } from 'react'
import { useToastStore } from './ToastStore'
import './panels.css'

export function ToastContainer() {
  const toasts = useToastStore((s) => s.toasts)
  const dismissToast = useToastStore((s) => s.dismissToast)
  const [leaving, setLeaving] = useState<Set<string>>(new Set())

  // Fade out just before dismissal: 3.5 s for plain toasts, 7.5 s for
  // action toasts (which live 8 s).
  const ttl = toasts.some((t) => t.action) ? 7500 : 3500
  useEffect(() => {
    if (toasts.length === 0) return
    const timer = setTimeout(() => {
      setLeaving(new Set(toasts.map((t) => t.id)))
    }, ttl)
    return () => clearTimeout(timer)
  }, [toasts, ttl])

  useEffect(() => {
    if (leaving.size === 0) return
    const timer = setTimeout(() => {
      for (const id of leaving) dismissToast(id)
      setLeaving(new Set())
    }, 200)
    return () => clearTimeout(timer)
  }, [leaving, dismissToast])

  const handleAction = (t: { id: string; action?: { label: string; onClick: () => void } }) => {
    t.action?.onClick()
    dismissToast(t.id)
  }

  if (toasts.length === 0) return null

  return (
    <div className="bf-toast-container">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`bf-toast${leaving.has(t.id) ? ' bf-toast-out' : ''}`}
          data-bf={`toast-${t.id}`}
        >
          <span>{t.level === 'error' ? '⚠ ' : 'ℹ '}{t.message}</span>
          {t.action && (
            <button
              className="bf-toast-action"
              data-bf="toast-action"
              onClick={() => handleAction(t)}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
