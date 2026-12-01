// BoolForge — toast notification component.
import { useEffect, useState } from 'react'
import { useToastStore } from './ToastStore'
import './panels.css'

export function ToastContainer() {
  const toasts = useToastStore((s) => s.toasts)
  const dismissToast = useToastStore((s) => s.dismissToast)
  const [leaving, setLeaving] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (toasts.length === 0) return
    const timer = setTimeout(() => {
      setLeaving(new Set(toasts.map((t) => t.id)))
    }, 3500)
    return () => clearTimeout(timer)
  }, [toasts])

  useEffect(() => {
    if (leaving.size === 0) return
    const timer = setTimeout(() => {
      for (const id of leaving) dismissToast(id)
      setLeaving(new Set())
    }, 200)
    return () => clearTimeout(timer)
  }, [leaving, dismissToast])

  if (toasts.length === 0) return null

  return (
    <div className="bf-toast-container">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`bf-toast${leaving.has(t.id) ? ' bf-toast-out' : ''}`}
        >
          {t.level === 'error' ? '⚠ ' : 'ℹ '}{t.message}
        </div>
      ))}
    </div>
  )
}
