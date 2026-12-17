// CanCAD — Toolbar component (top bar). Responsive: groups cluster, text
// labels collapse to icons below 1500 px, and rarely-used actions move into a
// "More ▾" dropdown below 1350 px so nothing clips down to 1100 px.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useStore } from '../../model/store'
import { SHAPES } from '../../geometry/shapes'
import { pickFile, downloadBlob } from '../../io/browser'
import { serializeDoc, parseDoc, importMeshAsShape, findSideBySidePosition, meshLargestDim } from '../../io/project'
import { exportDoc, exportPartsZip } from '../../io/exportDoc'
import { parseSTL } from '../../io/stl'
import { brepStepImport } from '../../brep/client'
import { snapshotVersion } from '../../io/versionHistory'
import { getCurrentDesignId } from '../../io/designId'
import { parseOBJ } from '../../io/obj'
import { parse3MF } from '../../io/threemf'
import { importSVGAsShape } from '../../io/svg'
import { getWasm, fitToSize } from '../../geometry/kernel'
import { evaluateLocal } from '../../geometry/evaluate'
import { lastRepairReport } from '../../geometry/meshRepair'
import { docHasShell } from '../../geometry/shellUi'
import { repairToastMessage, repairBatchMessage, STEP_SHELL_WARNING } from './toastHelpers'
import { useToastStore } from './ToastStore'
import type { Doc, Vec3 } from '../../model/types'
import './panels.css'

// ── SVG icons (16×16, fill: currentColor) ───────────────────────────
const ICONS = {
  designs: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="9" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="1.5" y="9" width="5.5" height="5.5" rx="1"/><rect x="9" y="9" width="5.5" height="5.5" rx="1"/></svg>,
  new: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1a1 1 0 011 1v4h4a1 1 0 110 2H9v4a1 1 0 11-2 0V8H3a1 1 0 110-2h4V2a1 1 0 011-1z"/></svg>,
  open: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 3a2 2 0 012-2h4l2 2h4a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V3zm2 2v8h8V5H4z"/></svg>,
  save: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3 2a1 1 0 011 1v10a1 1 0 01-1 1h1a1 1 0 011-1V9h6v4a1 1 0 01-1 1h1a1 1 0 011-1V3a1 1 0 01-1-1H3zm2 3h6v3H5V5z"/></svg>,
  undo: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 4L1 8l3.5 4V9h4a5 5 0 01-5 5H3v-1.5h0.5a3.5 3.5 0 000-7H4V4z"/></svg>,
  redo: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M11.5 4L15 8l-3.5 4V9h-4a5 5 0 015 5h1.5V11.5h-.5a3.5 3.5 0 000-7H12V4z"/></svg>,
  copy: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><rect x="6" y="6" width="7" height="8" rx="1.5"/><rect x="3" y="2" width="7" height="8" rx="1.5"/></svg>,
  paste: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="3" width="8" height="11" rx="1.5"/><rect x="6" y="1.5" width="4" height="3" rx="1"/><line x1="6" y1="8" x2="10" y2="8"/><line x1="6" y1="11" x2="10" y2="11"/></svg>,
  duplicate: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="5" width="7" height="7" rx="1"/><rect x="7" y="2" width="7" height="7" rx="1"/><line x1="11.5" y1="11.5" x2="14.5" y2="14.5"/><line x1="13" y1="11.5" x2="11.5" y2="13"/></svg>,
  delete: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 4h10"/><path d="M6 4V2.5h4V4"/><path d="M4.5 4l.8 9.5h5.4L11.5 4"/><line x1="6.5" y1="7" x2="6.5" y2="11.5"/><line x1="9.5" y1="7" x2="9.5" y2="11.5"/></svg>,
  group: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="1.5" strokeDasharray="2.5 2"/><rect x="4" y="4" width="4" height="4" rx="0.8"/><rect x="8.5" y="8.5" width="4" height="4" rx="0.8"/></svg>,
  ungroup: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="2" width="5.5" height="5.5" rx="1"/><rect x="8.5" y="8.5" width="5.5" height="5.5" rx="1"/></svg>,
  hole: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="8" cy="8" r="5.5" strokeDasharray="2.5 2.5"/></svg>,
  mirror: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="8" y1="1.5" x2="8" y2="14.5" strokeDasharray="2 2"/><path d="M5.5 4.5L2.5 8l3 3.5"/><path d="M10.5 4.5l3 3.5-3 3.5"/></svg>,
  export: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1l4 4h-3v4h-2V5H4l4-4z"/><path d="M2 11v3a1 1 0 001 1h10a1 1 0 001-1v-3h-2v2H4v-2H2z"/></svg>,
  workplane: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M2 12L8 15l6-3V4L8 1 2 4v8z"/><path d="M2 4l6 3 6-3"/><path d="M8 7v8"/></svg>,
  sketch: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><path d="M2 14l.8-3.2 8.7-8.7a1.3 1.3 0 011.9 1.9l-8.7 8.7L2 14z"/><path d="M10 3.5l2.5 2.5"/><rect x="5.5" y="9.5" width="5" height="5" rx="0.8" strokeDasharray="2 1.6"/></svg>,
  ruler: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="1.5" y="5.5" width="13" height="5" rx="0.8"/><line x1="4" y1="5.5" x2="4" y2="8"/><line x1="6.5" y1="5.5" x2="6.5" y2="8"/><line x1="9" y1="5.5" x2="9" y2="8"/><line x1="11.5" y1="5.5" x2="11.5" y2="8"/></svg>,
  caretDown: <svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>,
}

interface ExampleEntry {
  title: string
  file: string
}

// Canvas (workplane) presets — common 3D-printer bed sizes.
const CANVAS_PRESETS: Array<{ label: string; w: number; d: number }> = [
  { label: '200 × 200 (default)', w: 200, d: 200 },
  { label: '256 × 256 (Bambu X1/P1)', w: 256, d: 256 },
  { label: '180 × 180 (Bambu A1 mini)', w: 180, d: 180 },
  { label: '250 × 210 (Prusa MK4)', w: 250, d: 210 },
  { label: '220 × 220 (Ender 3)', w: 220, d: 220 },
  { label: '300 × 300', w: 300, d: 300 },
]

export default function Toolbar() {
  const doc = useStore((s) => s.doc)
  const selection = useStore((s) => s.selection)
  const renameDoc = useStore((s) => s.renameDoc)
  const newDoc = useStore((s) => s.newDoc)
  const loadDoc = useStore((s) => s.loadDoc)
  const undo = useStore((s) => s.undo)
  const redo = useStore((s) => s.redo)
  const copy = useStore((s) => s.copy)
  const paste = useStore((s) => s.paste)
  const duplicateSelected = useStore((s) => s.duplicateSelected)
  const deleteSelected = useStore((s) => s.deleteSelected)
  const group = useStore((s) => s.group)
  const ungroup = useStore((s) => s.ungroup)
  const setHole = useStore((s) => s.setHole)
  const mirror = useStore((s) => s.mirror)
  const setSettings = useStore((s) => s.setSettings)
  const applyDoc = useStore((s) => s.applyDoc)
  const select = useStore((s) => s.select)
  const gridStep = useStore((s) => s.doc.settings.gridStep)
  const snapEnabled = useStore((s) => s.doc.settings.snapEnabled)
  const pastLen = useStore((s) => s.past.length)
  const futureLen = useStore((s) => s.future.length)

  const addToast = useToastStore((s) => s.addToast)
  const [exportOpen, setExportOpen] = useState(false)
  const [openOpen, setOpenOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [canvasOpen, setCanvasOpen] = useState(false)
  const [examples, setExamples] = useState<ExampleEntry[] | null>(null)

  // Container-query responsive tiers:
  //   ≤1500 px  → icon-only buttons (labels in title tooltips)
  //   ≤1350 px  → Copy/Paste/Mirror X/Y/Z collapse into the "More ▾" dropdown
  const barRef = useRef<HTMLDivElement | null>(null)
  const [barW, setBarW] = useState(1600)
  useEffect(() => {
    const el = barRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setBarW(el.clientWidth))
    ro.observe(el)
    setBarW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const iconOnly = barW < 1500
  const moreMode = barW < 1350

  // Load the examples index (generated separately). Hide the submenu if it
  // does not exist.
  useEffect(() => {
    let cancelled = false
    fetch('examples/index.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return
        if (Array.isArray(data) && data.length > 0) setExamples(data)
        else setExamples(null)
      })
      .catch(() => { if (!cancelled) setExamples(null) })
    return () => { cancelled = true }
  }, [])

  const selLen = selection.length

  const workplaneSize = useStore((s) => s.doc.settings.workplaneSize)
  // Ruler visibility (UI preference, localStorage-backed; defaults to visible).
  const [rulersVisible, setRulersVisible] = useState<boolean>(() => {
    try {
      return typeof localStorage === 'undefined' || localStorage.getItem('cancad:rulers') !== '0'
    } catch {
      return true
    }
  })

  // Sketch tool active state — the tool module (sketchTool.ts) owns the state
  // and broadcasts changes via a window event so this button can highlight.
  const [sketchActive, setSketchActive] = useState(false)
  useEffect(() => {
    const onSketch = (e: Event) => setSketchActive(!!(e as CustomEvent).detail?.active)
    window.addEventListener('bf-sketch-active', onSketch)
    return () => window.removeEventListener('bf-sketch-active', onSketch)
  }, [])

  // Close dropdowns when clicking anywhere else.
  useEffect(() => {
    if (!exportOpen && !openOpen && !moreOpen && !canvasOpen) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!(t instanceof HTMLElement) || !t.closest('.bf-dropdown-wrap')) {
        setExportOpen(false)
        setOpenOpen(false)
        setMoreOpen(false)
        setCanvasOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [exportOpen, openOpen, moreOpen, canvasOpen])

  // Close the canvas popover on Escape.
  useEffect(() => {
    if (!canvasOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCanvasOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canvasOpen])

  // ── File actions ──────────────────────────────────────────────────

  const handleNew = useCallback(() => {
    newDoc()
  }, [newDoc])

  const handleOpenFile = useCallback(async () => {
    setOpenOpen(false)
    try {
      const file = await pickFile('.json,.cancad,.boolforge')
      if (!file) return
      const text = await file.text()
      const parsed = parseDoc(text)
      loadDoc(parsed)
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Failed to open file', 'error')
    }
  }, [loadDoc, addToast])

  const handleOpenExample = useCallback(async (ex: ExampleEntry) => {
    setOpenOpen(false)
    try {
      const r = await fetch(`examples/${ex.file}`)
      if (!r.ok) throw new Error(`Failed to load example (${r.status})`)
      const parsed = parseDoc(await r.text())
      loadDoc(parsed)
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Failed to open example', 'error')
    }
  }, [loadDoc, addToast])

  // Named snapshot of the design as it is right now (version history; list /
  // restore / delete live on the My designs dashboard under "Versions").
  const handleSaveVersion = useCallback(async () => {
    setOpenOpen(false)
    const name = window.prompt('Name this version', '')
    if (name === null) return
    try {
      const meta = await snapshotVersion(getCurrentDesignId(), doc, name)
      addToast(`Saved version "${meta.name}"`, 'info')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Failed to save version', 'error')
    }
  }, [doc, addToast])

  const handleSave = useCallback(() => {
    try {
      const data = serializeDoc(doc)
      downloadBlob(data, `${doc.name || 'design'}.cancad.json`, 'application/json')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Failed to save', 'error')
    }
  }, [doc, addToast])

  const importInputRef = useRef<HTMLInputElement>(null)
  const openImport = useCallback(() => { importInputRef.current?.click() }, [])

  const applyMerged = useCallback((merged: Doc, selectIds: string[]) => {
    applyDoc(merged)
    if (selectIds.length > 0) select(selectIds)
  }, [applyDoc, select])

  // Scale every coordinate of a mesh by `f` and return a new mesh.
  const scaleMesh = useCallback((mesh: { positions: number[]; indices: number[] }, f: number) => {
    const positions = mesh.positions.map((v) => v * f)
    return { positions, indices: mesh.indices }
  }, [])

  // Import one file into the CURRENT doc state (read fresh from the store each
  // call so multi-imports accumulate correctly). Returns { id, smallInches }.
  const importOne = useCallback(async (file: File): Promise<{ id: string; smallInches: boolean } | null> => {
    const cur = useStore.getState()
    const doc = cur.doc
    const name = file.name.replace(/\.[^.]+$/, '')

    if (file.name.toLowerCase().endsWith('.svg')) {
      const text = await file.text()
      const { doc: imported, id } = await importSVGAsShape(doc, name, text, getWasm())
      const merged = {
        ...imported,
        nodes: { ...doc.nodes, ...imported.nodes },
        rootOrder: [...doc.rootOrder, ...imported.rootOrder],
        assets: { ...doc.assets, ...imported.assets },
      }
      applyMerged(merged, [id])
      return { id, smallInches: false }
    }

    const buf = await file.arrayBuffer()
    const lower = file.name.toLowerCase()
    let meshes: Array<{ positions: number[]; indices: number[]; partName?: string }>

    if (lower.endsWith('.step') || lower.endsWith('.stp')) {
      // STEP goes through the B-rep worker (OCCT); result is one tessellated mesh.
      const r = await brepStepImport(new Uint8Array(buf))
      meshes = [{ positions: Array.from(r.mesh.positions), indices: Array.from(r.mesh.indices) }]
    } else if (lower.endsWith('.stl')) {
      meshes = [parseSTL(buf)]
    } else if (lower.endsWith('.3mf')) {
      const parsed = await parse3MF(buf)
      if (parsed.length === 0) throw new Error('No objects found in 3MF')
      meshes = parsed.map((p) => ({ positions: p.positions, indices: p.indices, partName: p.name || undefined }))
    } else {
      const text = new TextDecoder().decode(buf)
      meshes = [parseOBJ(text)]
    }

    const newIds: string[] = []
    let smallInches = false
    let workingDoc = doc
    for (const [mi, mesh] of meshes.entries()) {
      const partName = meshes.length > 1 && mesh.partName ? mesh.partName : name
      const largestDim = meshLargestDim(mesh)
      const small = largestDim > 0 && largestDim < 8
      const { doc: imported, id, size } = importMeshAsShape(workingDoc, partName, mesh)
      const [w, d] = size
      const [px, py] = findSideBySidePosition(workingDoc, w, d)
      workingDoc = { ...imported, nodes: { ...imported.nodes, [id]: { ...imported.nodes[id], transform: { ...imported.nodes[id].transform, position: [px, py, 0] as Vec3 } } } }
      newIds.push(id)
      if (small && !smallInches) smallInches = true
      void mi
    }

    // Merge the accumulated workingDoc into the store in one undo step.
    const merged: Doc = {
      ...workingDoc,
      nodes: { ...doc.nodes, ...workingDoc.nodes },
      rootOrder: [...doc.rootOrder, ...workingDoc.rootOrder.filter((rid) => !doc.rootOrder.includes(rid))],
      assets: { ...doc.assets, ...workingDoc.assets },
    }
    applyMerged(merged, newIds)
    return { id: newIds[newIds.length - 1], smallInches }
  }, [applyMerged, scaleMesh])

  // Scale every imported part by 25.4 (inches → mm). One undo step.
  const applyInchScale = useCallback(async (ids: string[]) => {
    const cur = useStore.getState()
    const doc = cur.doc
    const newNodes = { ...doc.nodes }
    const newAssets = { ...doc.assets }
    for (const id of ids) {
      const node = doc.nodes[id]
      if (!node || node.type !== 'shape' || node.kind !== 'mesh') continue
      const assetId = node.params.assetId as string | undefined
      if (!assetId || !newAssets[assetId]) continue
      const asset = newAssets[assetId]
      const scaledAsset = { ...asset, positions: asset.positions.map((v) => v * 25.4) }
      newAssets[assetId] = scaledAsset
      newNodes[id] = { ...node, size: [node.size[0] * 25.4, node.size[1] * 25.4, node.size[2] * 25.4] }
    }
    const merged = { ...doc, nodes: newNodes, assets: newAssets }
    applyMerged(merged, ids)
  }, [applyMerged])

  // Import a batch of files (file picker or drag-drop). Places each side by
  // side on the workplane (z=0, no overlap), selects the last import, shows an
  // inch-fix toast for parts smaller than 8 mm, and a warning toast for broken
  // meshes that had to be repaired (welded / rebuilt).
  const importFiles = useCallback(async (files: File[]) => {
    const list = files.filter((f) => /\.(stl|obj|3mf|svg|step|stp)$/i.test(f.name))
    if (list.length === 0) return
    const allIds: string[] = []
    const meshIds: string[] = []
    let anySmall = false
    for (const file of list) {
      try {
        const res = await importOne(file)
        if (res) {
          allIds.push(res.id)
          meshIds.push(res.id)
          if (res.smallInches) anySmall = true
        }
      } catch (e) {
        addToast(`${file.name}: ${e instanceof Error ? e.message : 'import failed'}`, 'error')
      }
    }
    if (allIds.length > 0) select(allIds)

    // Force-evaluate every imported mesh node (builds its manifold and records
    // the repair report), then toast the ones that needed repair — one toast
    // per batch, up to 3 names.
    if (meshIds.length > 0) {
      const cur = useStore.getState()
      const repairedNames: string[] = []
      for (const id of meshIds) {
        const node = cur.doc.nodes[id]
        if (!node || node.type !== 'shape' || node.kind !== 'mesh') continue
        const assetId = node.params.assetId as string | undefined
        if (!assetId) continue
        try {
          evaluateLocal(cur.doc, id)
        } catch {
          // Geometry build failed for other reasons; skip the repair toast.
          continue
        }
        const report = lastRepairReport(assetId)
        if (report?.repaired) repairedNames.push(repairToastMessage(node.name, report.method))
      }
      if (repairedNames.length > 0) addToast(repairBatchMessage(repairedNames), 'error')
    }

    if (anySmall && allIds.length > 0) {
      addToast(
        'Looks like inches (< 8 mm). Scale up?',
        'info',
        'Scale ×25.4 (was inches)',
        () => { void applyInchScale(allIds) },
      )
    }
  }, [importOne, applyInchScale, select, addToast])

  // A persistent hidden input makes the picker scriptable (page.setInputFiles).
  const onImportChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (files.length > 0) void importFiles(files)
    e.target.value = '' // allow re-importing the same file(s)
  }, [importFiles])

  // ── Drag & drop files onto the window ───────────────────────────────
  const [dragOver, setDragOver] = useState(false)
  const dragCounter = useRef(0)

  useEffect(() => {
    const hasFiles = (e: DragEvent): boolean =>
      !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')

    const onDragEnter = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragCounter.current += 1
      setDragOver(true)
    }
    const onDragOver = (e: DragEvent): void => {
      if (hasFiles(e)) e.preventDefault()
    }
    const onDragLeave = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragCounter.current -= 1
      if (dragCounter.current <= 0) {
        dragCounter.current = 0
        setDragOver(false)
      }
    }
    const onDrop = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragCounter.current = 0
      setDragOver(false)
      const files = Array.from(e.dataTransfer?.files ?? [])
      if (files.length > 0) void importFiles(files)
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [importFiles])

  // "Selected only" — restrict every export format to the current selection.
  // Default false = export all visible (the previous behavior).
  const [selectedOnly, setSelectedOnly] = useState(false)

  const exportIds = selectedOnly ? selection : undefined

  const handleExport = useCallback(async (format: 'stl' | 'stl-ascii' | 'obj' | '3mf' | '3mf-color' | 'obj-mtl-zip' | 'step') => {
    setExportOpen(false)
    // B-rep fillets compute asynchronously; toast while we wait for meshes.
    const hasFillets = doc.rootOrder.some((id) => {
      const n = doc.nodes[id]
      return n && n.fillets && n.fillets.length > 0
    })
    if (hasFillets) addToast('Computing fillets…', 'info')
    // STEP writes parts as solid B-rep bodies — shells are ignored. Warn (without
    // blocking) when any exported node or its descendants carry a shell.
    if (format === 'step') {
      const ids = exportIds ?? doc.rootOrder.filter((rid) => {
        const n = doc.nodes[rid]
        return n && !n.hidden && !n.hole
      })
      if (docHasShell(doc, ids)) addToast(STEP_SHELL_WARNING, 'info')
    }
    try {
      const ids = exportIds
      const result = await exportDoc(doc, format, ids)
      downloadBlob(result.data as BlobPart, result.filename, result.mime)
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Export failed', 'error')
    }
  }, [doc, exportIds, addToast])

  const handleExportPartsZip = useCallback(async () => {
    setExportOpen(false)
    const hasFillets = doc.rootOrder.some((id) => {
      const n = doc.nodes[id]
      return n && n.fillets && n.fillets.length > 0
    })
    if (hasFillets) addToast('Computing fillets…', 'info')
    try {
      const result = await exportPartsZip(doc, 'stl', exportIds)
      downloadBlob(result.data as BlobPart, result.filename, result.mime)
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Export failed', 'error')
    }
  }, [doc, exportIds, addToast])

  // ── Edit actions ──────────────────────────────────────────────────

  const handleDelete = useCallback(() => { deleteSelected() }, [deleteSelected])
  const handleCopy = useCallback(() => { copy() }, [copy])
  const handlePaste = useCallback(() => { paste() }, [paste])
  const handleDuplicate = useCallback(() => { duplicateSelected() }, [duplicateSelected])
  const handleGroup = useCallback(() => { group() }, [group])
  const handleUngroup = useCallback(() => { ungroup() }, [ungroup])
  const handleMirrorX = useCallback(() => { mirror(0) }, [mirror])
  const handleMirrorY = useCallback(() => { mirror(1) }, [mirror])
  const handleMirrorZ = useCallback(() => { mirror(2) }, [mirror])
  const handleHole = useCallback(() => {
    const s = useStore.getState()
    const first = s.selection.length > 0 ? s.doc.nodes[s.selection[0]] : null
    s.setHole(!(first && first.hole))
  }, [])

  const handleSnapChange = useCallback((enabled: boolean) => {
    setSettings({ snapEnabled: enabled })
  }, [setSettings])

  const handleGridStepChange = useCallback((step: number) => {
    setSettings({ gridStep: step })
  }, [setSettings])

  const canGroup = selLen >= 2
  const canUngroup = selLen === 1 && doc.nodes[selection[0]]?.type === 'group'
  const canHole = selLen > 0
  const canDelete = selLen > 0
  const canDup = selLen > 0

  // ── Button rendering ──────────────────────────────────────────────
  // At <1500 px every button is icon-only (the label stays in `title`);
  // the `label` text node is hidden by CSS (`.bf-toolbar .bf-btn span`).

  const btn = (props: {
    onClick?: () => void
    disabled?: boolean
    title: string
    label?: string
    danger?: boolean
    icon: ReactNode
    ariaLabel?: string
  }): ReactNode => (
    <button
      className={`bf-btn${props.danger ? ' bf-btn-danger' : ''}`}
      disabled={props.disabled}
      onClick={props.onClick}
      title={props.title}
      aria-label={props.ariaLabel ?? props.title}
    >
      {props.icon}
      {props.label !== undefined && <span>{props.label}</span>}
    </button>
  )

  const btnInMenu = (props: {
    onClick?: () => void
    disabled?: boolean
    title: string
    label?: string
    danger?: boolean
    icon: ReactNode
  }): ReactNode => (
    <button
      className={`bf-btn${props.danger ? ' bf-btn-danger' : ''}`}
      style={{ width: '100%', justifyContent: 'flex-start', padding: '6px 12px', borderRadius: 0, border: 'none', background: 'transparent' }}
      disabled={props.disabled}
      onClick={props.onClick}
      title={props.title}
      aria-label={props.title}
    >
      {props.icon}
      {props.label !== undefined && <span>{props.label}</span>}
    </button>
  )

  const moreItems: ReactNode[] = []
  if (moreMode) {
    moreItems.push(
      btnInMenu({ onClick: handleCopy, disabled: selLen === 0, title: 'Copy (Ctrl+C)', label: 'Copy', icon: ICONS.copy }),
      btnInMenu({ onClick: handlePaste, disabled: !useStore.getState().clipboard, title: 'Paste (Ctrl+V)', label: 'Paste', icon: ICONS.paste }),
    )
  }
  moreItems.push(
    btnInMenu({ onClick: handleMirrorX, disabled: !canHole, title: 'Mirror across X', label: 'Mirror X', icon: ICONS.mirror }),
    btnInMenu({ onClick: handleMirrorY, disabled: !canHole, title: 'Mirror across Y', label: 'Mirror Y', icon: ICONS.mirror }),
    btnInMenu({ onClick: handleMirrorZ, disabled: !canHole, title: 'Mirror across Z', label: 'Mirror Z', icon: ICONS.mirror }),
  )

  return (
    <div className={`bf-toolbar${iconOnly ? ' bf-icon-only' : ''}${moreMode ? ' bf-more-mode' : ''}`} ref={barRef}>
      {/* Far left: Designs dashboard button */}
      <button
        className="bf-btn"
        onClick={() => (window as any).__bf.openDashboard?.()}
        title="My designs"
        aria-label="My designs"
        style={{ marginLeft: 4 }}
      >
        {ICONS.designs}
        <span>Designs</span>
      </button>

      <div className="bf-toolbar-sep" />

      {/* Left: brand + name + file cluster */}
      <span className="bf-brand">CanCAD</span>
      <input
        className="bf-design-name"
        value={doc.name}
        onChange={(e) => renameDoc(e.target.value)}
        title="Design name"
      />
      <div className="bf-toolbar-sep" />
      <div className="bf-toolbar-group">
        {btn({ onClick: handleNew, title: 'New design', label: 'New', icon: ICONS.new })}

        {/* Open: file picker + Examples submenu (if index.json exists) */}
        <div className="bf-toolbar-group bf-dropdown-wrap" style={{ position: 'relative' }}>
          <button
            className="bf-btn"
            onClick={() => { setOpenOpen(!openOpen); setExportOpen(false); setMoreOpen(false) }}
            title="Open file or example"
            aria-label="Open"
          >
            {ICONS.open}
            <span>Open</span>
            {ICONS.caretDown}
          </button>
          {openOpen && (
            <div className="bf-dropdown" style={{ left: 0, minWidth: 160 }}>
              <button className="bf-btn" style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 12px', border: 'none' }} onClick={handleOpenFile}>
                Open file…
              </button>
              <button className="bf-btn" data-bf="save-version" style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 12px', border: 'none' }} onClick={handleSaveVersion} title="Save a named snapshot of this design (restore it from My designs → Versions)">
                Save version…
              </button>
              {examples && examples.length > 0 && (
                <>
                  <div style={{ borderTop: '1px solid #eef1f5', margin: '4px 0' }} />
                  <div style={{ padding: '2px 12px 4px', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#6b7785' }}>
                    Examples ▸
                  </div>
                  {examples.map((ex) => (
                    <button key={ex.file} className="bf-btn" style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 16px', border: 'none', background: 'transparent' }} onClick={() => handleOpenExample(ex)}>
                      {ex.title}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>

        {btn({ onClick: handleSave, title: 'Save design', label: 'Save', icon: ICONS.save })}
        {btn({ onClick: openImport, title: 'Import STL / OBJ / 3MF / SVG / STEP', label: 'Import', icon: ICONS.open })}
        {/* Persistent hidden input: scriptable via page.setInputFiles (multi-file) */}
        <input
          ref={importInputRef}
          type="file"
          accept=".stl,.obj,.3mf,.svg,.step,.stp"
          multiple
          style={{ display: 'none' }}
          onChange={onImportChange}
        />
      </div>

      <div className="bf-toolbar-sep" />

      {/* Middle: edit cluster */}
      <div className="bf-toolbar-group">
        {btn({ disabled: pastLen === 0, onClick: undo, title: 'Undo (Ctrl+Z)', label: 'Undo', icon: ICONS.undo })}
        {btn({ disabled: futureLen === 0, onClick: redo, title: 'Redo (Ctrl+Shift+Z)', label: 'Redo', icon: ICONS.redo })}
        {!moreMode && btn({ disabled: selLen === 0, onClick: handleCopy, title: 'Copy (Ctrl+C)', label: 'Copy', icon: ICONS.copy })}
        {!moreMode && btn({ disabled: !useStore.getState().clipboard, onClick: handlePaste, title: 'Paste (Ctrl+V)', label: 'Paste', icon: ICONS.paste })}
        {btn({ disabled: !canDup, onClick: handleDuplicate, title: 'Duplicate (Ctrl+D)', label: 'Duplicate', icon: ICONS.duplicate })}
        {btn({ danger: true, disabled: !canDelete, onClick: handleDelete, title: 'Delete (Del)', label: 'Delete', icon: ICONS.delete })}
      </div>

      <div className="bf-toolbar-sep" />

      {/* Group / Hole / (Mirror when there is room) */}
      <div className="bf-toolbar-group">
        {btn({ disabled: !canGroup, onClick: handleGroup, title: 'Group (Ctrl+G)', label: 'Group', icon: ICONS.group })}
        {btn({ disabled: !canUngroup, onClick: handleUngroup, title: 'Ungroup (Ctrl+Shift+G)', label: 'Ungroup', icon: ICONS.ungroup })}
        {btn({ disabled: !canHole, onClick: handleHole, title: 'Toggle hole (H)', label: 'Hole', icon: ICONS.hole })}
        {!moreMode && btn({ disabled: !canHole, onClick: handleMirrorX, title: 'Mirror across X', label: 'X', icon: ICONS.mirror })}
        {!moreMode && btn({ disabled: !canHole, onClick: handleMirrorY, title: 'Mirror across Y', label: 'Y', icon: ICONS.mirror })}
        {!moreMode && btn({ disabled: !canHole, onClick: handleMirrorZ, title: 'Mirror across Z', label: 'Z', icon: ICONS.mirror })}

        {/* More ▾ (tight widths) */}
        <div className="bf-toolbar-group bf-dropdown-wrap" style={{ position: 'relative' }}>
          <button
            className="bf-btn"
            style={{ display: moreMode ? undefined : 'none' }}
            onClick={() => { setMoreOpen(!moreOpen); setOpenOpen(false); setExportOpen(false) }}
            title="More actions"
            aria-label="More actions"
          >
            More {ICONS.caretDown}
          </button>
          {moreOpen && (
            <div className="bf-dropdown" style={{ right: 0, minWidth: 150 }}>
              {moreItems}
            </div>
          )}
        </div>
      </div>

      <div className="bf-toolbar-sep" />

      {/* Export dropdown */}
      <div className="bf-toolbar-group bf-dropdown-wrap" style={{ position: 'relative' }}>
        <button
          className="bf-btn"
          onClick={() => { setExportOpen(!exportOpen); setOpenOpen(false); setMoreOpen(false) }}
          title="Export mesh"
          aria-label="Export"
        >
          {ICONS.export}
          <span>Export</span>
        </button>
        {exportOpen && (
          <div className="bf-dropdown" style={{ left: 0, minWidth: 200 }}>
            <label
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', fontSize: 12, color: '#4a5568', borderBottom: '1px solid #f0f2f5', cursor: selLen > 0 ? 'pointer' : 'default', opacity: selLen > 0 ? 1 : 0.5 }}
              title={selLen > 0 ? 'Export only the selected parts' : 'Select something to export only the selection'}
            >
              <input
                type="checkbox"
                checked={selectedOnly}
                disabled={selLen === 0}
                onChange={(e) => setSelectedOnly(e.target.checked)}
              />
              Selected only {selLen > 0 ? `(${selLen})` : ''}
            </label>
            {(['stl', 'stl-ascii', 'obj', '3mf'] as const).map((fmt) => (
              <button
                key={fmt}
                className="bf-btn"
                style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 12px', border: 'none', background: 'transparent', borderBottom: '1px solid #f0f2f5' }}
                onClick={() => handleExport(fmt)}
              >
                {fmt.toUpperCase()}
              </button>
            ))}
            <button
              className="bf-btn"
              style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 12px', border: 'none', background: 'transparent', borderBottom: '1px solid #f0f2f5' }}
              onClick={() => handleExport('3mf-color')}
            >
              3MF (COLORS, PER PART)
            </button>
            <button
              className="bf-btn"
              style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 12px', border: 'none', background: 'transparent', borderBottom: '1px solid #f0f2f5' }}
              onClick={() => handleExport('obj-mtl-zip')}
            >
              OBJ + MTL (ZIP)
            </button>
            <button
              className="bf-btn"
              style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 12px', border: 'none', background: 'transparent', borderBottom: '1px solid #f0f2f5' }}
              onClick={() => handleExport('step')}
            >
              STEP (.step)
            </button>
            <button
              className="bf-btn"
              style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 12px', border: 'none', background: 'transparent' }}
              onClick={handleExportPartsZip}
            >
              STL PER PART (ZIP)
            </button>
          </div>
        )}
      </div>

      <div className="bf-toolbar-sep" />

      {/* Tools cluster: Workplane (W) + Ruler (R) */}
      <div className="bf-toolbar-group">
        {btn({
          onClick: () => {
            const cur = (window as any).__bf.debugWorkplane?.()?.active ?? false
            ;(window as any).__bf.setWorkplaneTool?.(!cur)
          },
          title: 'Workplane tool (W)',
          label: 'Workplane',
          icon: ICONS.workplane,
        })}
        <button
          className={`bf-btn${sketchActive ? ' bf-btn-accent' : ''}`}
          onClick={() => {
            const cur = (window as any).__bf.debugSketch?.()?.active ?? false
            ;(window as any).__bf.setSketchTool?.(!cur)
          }}
          title="Sketch tool (S) — draw 2D profiles on the workplane"
          aria-label="Sketch"
          aria-pressed={sketchActive}
        >
          {ICONS.sketch}
          <span>Sketch</span>
        </button>
        <button
          className={`bf-btn${rulersVisible ? ' bf-btn-accent' : ''}`}
          onClick={() => {
            const next = !rulersVisible
            setRulersVisible(next)
            ;(window as any).__bf.setRulerTool?.(next)
          }}
          title={rulersVisible ? 'Hide rulers (R)' : 'Show rulers (R)'}
          aria-label="Ruler"
          aria-pressed={rulersVisible}
        >
          {ICONS.ruler}
          <span>Ruler</span>
        </button>
      </div>

      <div className="bf-toolbar-sep" />

      {/* Snap cluster */}
      <div className="bf-toolbar-group">
        <label className="bf-snap-label" title="Enable grid snap">
          <input type="checkbox" checked={snapEnabled} onChange={(e) => handleSnapChange(e.target.checked)} />
          <span>Snap</span>
        </label>
        <select
          className="bf-input bf-grid-step"
          value={gridStep}
          onChange={(e) => handleGridStepChange(parseFloat(e.target.value))}
          title="Grid snap step"
          aria-label="Grid snap step"
        >
          {[0.1, 0.25, 0.5, 1, 2, 5, 10].map((s) => (
            <option key={s} value={s}>{s}mm</option>
          ))}
        </select>

        {/* Canvas size (workplane W × D) popover */}
        <div className="bf-dropdown-wrap" style={{ position: 'relative' }}>
          <button
            className="bf-btn"
            data-bf="canvas-btn"
            onClick={() => { setCanvasOpen(!canvasOpen); setExportOpen(false); setOpenOpen(false); setMoreOpen(false) }}
            title="Canvas size (workplane W × D)"
            aria-label="Canvas size"
          >
            {ICONS.workplane}
            <span>Canvas</span>
            {ICONS.caretDown}
          </button>
          {canvasOpen && (
            <div className="bf-dropdown" data-bf="canvas-size" style={{ left: 0, width: 240, padding: '10px 12px' }}>
              <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#6b7785', marginBottom: 8 }}>
                Canvas size (mm)
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
                <label style={{ fontSize: 12, color: '#4a5568' }}>W
                  <input
                    type="number" min={50} max={1000} step={1}
                    className="bf-input"
                    style={{ width: 70, marginLeft: 4 }}
                    value={workplaneSize[0]}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value)
                      if (isFinite(v)) setSettings({ workplaneSize: [Math.round(Math.min(1000, Math.max(50, v))), workplaneSize[1]] })
                    }}
                  />
                </label>
                <label style={{ fontSize: 12, color: '#4a5568' }}>D
                  <input
                    type="number" min={50} max={1000} step={1}
                    className="bf-input"
                    style={{ width: 70, marginLeft: 4 }}
                    value={workplaneSize[1]}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value)
                      if (isFinite(v)) setSettings({ workplaneSize: [workplaneSize[0], Math.round(Math.min(1000, Math.max(50, v)))] })
                    }}
                  />
                </label>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {CANVAS_PRESETS.map((p) => {
                  const active = p.w === workplaneSize[0] && p.d === workplaneSize[1]
                  return (
                    <button
                      key={p.label}
                      className={`bf-btn${active ? ' bf-btn-accent' : ''}`}
                      style={{ width: '100%', justifyContent: 'flex-start', borderRadius: 3, padding: '5px 10px', border: active ? 'none' : '1px solid #eef1f5', background: active ? undefined : '#fff' }}
                      onClick={() => { setSettings({ workplaneSize: [p.w, p.d] }); setCanvasOpen(false) }}
                    >
                      {p.label}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Spacer pushes help to the right */}
      <div style={{ flex: 1 }} />

      {btn({
        onClick: () => (window as any).__bfToggleHelp?.(),
        title: 'Keyboard shortcuts (?)',
        label: '?',
        icon: null,
      })}

      {/* Drop-zone overlay: shown while files are dragged over the window */}
      {dragOver && (
        <div
          data-bf="drop-overlay"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(30, 136, 255, 0.12)',
            border: '3px dashed #1e88ff',
            borderRadius: 8,
            pointerEvents: 'none',
            color: '#1e88ff',
            fontSize: 22,
            fontWeight: 600,
            userSelect: 'none',
          }}
        >
          Drop STL / OBJ / 3MF / SVG to import
        </div>
      )}
    </div>
  )
}
