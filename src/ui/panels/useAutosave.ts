// BoolForge — autosave hook.
// On mount: loads last opened design if it exists (IndexedDB, with
// localStorage migration). Then saves the doc (debounced 800 ms) under the
// current design id. Also renders a 256×192 viewport thumbnail (throttled to
// one per 5 s) and stores it with the design for the Designs dashboard.
// The in-memory doc is never lost — save failures surface a friendly toast.
import { useEffect, useRef } from 'react'
import { useStore } from '../../model/store'
import { loadDesign, saveDesign, setLastOpened, saveThumbnail } from '../../io/autosave'
import { getCurrentDesignId, resolveStartupDesignId, useDesignIdStore } from '../../io/designId'
import { useToastStore } from './ToastStore'

const THUMB_INTERVAL_MS = 5000

export function useAutosave() {
  const designId = useDesignIdStore((s) => s.designId)
  const loadDoc = useStore((s) => s.loadDoc)
  const doc = useStore((s) => s.doc)
  const addToast = useToastStore((s) => s.addToast)
  const docRef = useRef(doc)
  docRef.current = doc
  const idRef = useRef(designId)
  idRef.current = designId
  const lastThumbRef = useRef(0)
  const warnedRef = useRef(false)

  // On mount: load the last opened design (if any) and point autosave at it.
  const loadedRef = useRef(false)
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const id = await resolveStartupDesignId()
      const saved = await loadDesign(id)
      if (cancelled) return
      if (saved) {
        loadDoc(saved)
        useDesignIdStore.getState().setDesignId(id)
      } else {
        useDesignIdStore.getState().setDesignId(id)
      }
      await setLastOpened(id)
      loadedRef.current = true
    })()
    return () => { cancelled = true }
  }, [loadDoc])

  // Debounced autosave on doc changes (only after the initial load settled).
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const thumbTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!loadedRef.current) return
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      // Async IndexedDB save; the in-memory doc is untouched if this fails.
      saveDesign(idRef.current, docRef.current).catch((err) => {
        if (!warnedRef.current) {
          warnedRef.current = true
          addToast(err instanceof Error ? err.message : 'Autosave failed', 'error')
        }
      })
      // Thumbnail: at most one per 5 s, but always capture the latest state
      // (trailing call) — otherwise an edit right after load kept the empty-scene thumb.
      const capture = (): void => {
        lastThumbRef.current = Date.now()
        try {
          const url = (window as any).__bf.captureThumbnail?.()
          if (url) saveThumbnail(idRef.current, url).catch(() => { /* ignore */ })
        } catch {
          // ignore — viewport may not be ready
        }
      }
      if (thumbTimerRef.current) clearTimeout(thumbTimerRef.current)
      const wait = THUMB_INTERVAL_MS - (Date.now() - lastThumbRef.current)
      if (wait <= 0) capture()
      else thumbTimerRef.current = setTimeout(capture, wait)
    }, 800)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [doc, designId, addToast]) // any doc change (moves/resizes too, not just add/remove/rename)
}

export { getCurrentDesignId }
