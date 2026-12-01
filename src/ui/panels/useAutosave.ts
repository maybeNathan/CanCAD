// BoolForge — autosave hook.
// On mount: loads last opened design if it exists.
// Then saves the doc (debounced 800ms) under a stable design id.
import { useEffect, useRef, useCallback } from 'react'
import { useStore } from '../../model/store'
import { loadDesign, saveDesign, lastOpened, setLastOpened } from '../../io/autosave'
import type { Doc } from '../../model/types'

const AUTOSAVE_KEY = 'boolforge:design-id'

function getDesignId(): string {
  let id = localStorage.getItem(AUTOSAVE_KEY)
  if (!id) {
    id = 'design_' + Math.random().toString(36).slice(2, 10)
    localStorage.setItem(AUTOSAVE_KEY, id)
  }
  return id
}

export function useAutosave() {
  const designId = useRef(getDesignId())
  const loadDoc = useStore((s) => s.loadDoc)
  const doc = useStore((s) => s.doc)

  // On mount: try to load last opened design
  useEffect(() => {
    const lastId = lastOpened()
    if (lastId) {
      const saved = loadDesign(lastId)
      if (saved) {
        loadDoc(saved)
        designId.current = lastId
        setLastOpened(lastId)
        return
      }
    }
    // No saved design; set a new id
    setLastOpened(designId.current)
  }, [loadDoc])

  // Debounced autosave on doc changes
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const docRef = useRef(doc)
  docRef.current = doc

  const save = useCallback(() => {
    try {
      saveDesign(designId.current, docRef.current)
    } catch {
      // Silently fail — quota exceeded, etc.
    }
  }, [])

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(save, 800)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [doc.name, doc.rootOrder.length, save]) // Save when doc changes significantly
}
