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

function downscale(dataUrl: string): string {
  try {
    const img = new Image()
    img.src = dataUrl
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 192
    const ctx = canvas.getContext('2d')
    if (!ctx) return dataUrl
    ctx.fillStyle = '#e3e8ee'
    ctx.fillRect(0, 0, 256, 192)
    const scale = Math.max(256 / img.width, 192 / img.height)
    const w = img.width * scale
    const h = img.height * scale
    ctx.drawImage(img, (256 - w) / 2, (192 - h) / 2, w, h)
    return canvas.toDataURL('image/png')
  } catch {
    return dataUrl
  }
}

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
  useEffect(() => {
    if (!loadedRef.current) return
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      try {
        saveDesign(idRef.current, docRef.current)
      } catch {
        // Silently fail — quota exceeded, etc.
      }
      // Thumbnail: at most one per 5 s, via the viewport capture hook.
      const now = Date.now()
      if (now - lastThumbRef.current > THUMB_INTERVAL_MS) {
        lastThumbRef.current = now
        try {
          const url = (window as any).__bf.captureThumbnail?.()
          if (url) saveThumbnail(idRef.current, downscale(url))
        } catch {
          // ignore — viewport may not be ready
        }
      }
    }, 800)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [doc.name, doc.rootOrder.length, designId])
}

export { getCurrentDesignId }
