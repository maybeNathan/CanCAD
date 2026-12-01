// BoolForge — autosave hook.
// On mount: loads last opened design if it exists.
// Then saves the doc (debounced 800ms) under the current design id.
// Also renders a 256×192 viewport thumbnail (throttled to one per 5 s) and
// stores it with the design for the Designs dashboard.
import { useEffect, useRef } from 'react'
import { useStore } from '../../model/store'
import { loadDesign, saveDesign, setLastOpened, saveThumbnail } from '../../io/autosave'
import { getCurrentDesignId, resolveStartupDesignId, useDesignIdStore } from '../../io/designId'

const THUMB_INTERVAL_MS = 5000


export function useAutosave() {
  const designId = useDesignIdStore((s) => s.designId)
  const loadDoc = useStore((s) => s.loadDoc)
  const doc = useStore((s) => s.doc)
  const docRef = useRef(doc)
  docRef.current = doc
  const idRef = useRef(designId)
  idRef.current = designId
  const lastThumbRef = useRef(0)

  // On mount: load the last opened design (if any) and point autosave at it.
  const loadedRef = useRef(false)
  useEffect(() => {
    const id = resolveStartupDesignId()
    const saved = loadDesign(id)
    if (saved) {
      loadDoc(saved)
      useDesignIdStore.getState().setDesignId(id)
      setLastOpened(id)
    } else {
      useDesignIdStore.getState().setDesignId(id)
      setLastOpened(id)
    }
    loadedRef.current = true
  }, [loadDoc])

  // Debounced autosave on doc changes (only after the initial load settled).
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const thumbTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!loadedRef.current) return
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      try {
        saveDesign(idRef.current, docRef.current)
      } catch {
        // Silently fail — quota exceeded, etc.
      }
      // Thumbnail: at most one per 5 s, but always capture the latest state
      // (trailing call) — otherwise an edit right after load kept the empty-scene thumb.
      const capture = (): void => {
        lastThumbRef.current = Date.now()
        try {
          const url = (window as any).__bf.captureThumbnail?.()
          if (url) saveThumbnail(idRef.current, url) // already 256×192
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
  }, [doc, designId]) // any doc change (moves/resizes too, not just add/remove/rename)
}

export { getCurrentDesignId }
