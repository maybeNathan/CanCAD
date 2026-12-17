// CanCAD viewport — React wrapper that mounts scene + sync + selection +
// gizmo + keyboard + handles + view cube into a div filling its parent.
import React, { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { useStore } from '../model/store'
import { useBrepStore } from '../geometry/brepStore'
import { useShellStore } from '../geometry/shellStore'
import { computingChipLabel } from '../geometry/shellUi'
import { createViewportScene, type ViewName } from './scene'
import { createSync } from './sync'
import { createSelection } from './selection'
import { createGizmo } from './gizmo'
import { createKeyboard } from './keyboard'
import { createHandles, groupWorldBBox } from './handles'
import { createDropHandlers } from './drop'
import { createViewCube, type ViewCubeHandle } from './ViewCube'
import { createWorkplane } from './workplane'
import { createSketchTool } from './sketchTool'
import { createRuler } from './ruler'
import { createEdgePick, type EdgePick } from './edgePick'
import { createSection, sectionCenter, type SectionAxis, type SectionState } from './section'
import { worldBBox } from '../geometry/evaluate'
import { THEME } from './scene'

const BTN_STYLE: React.CSSProperties = {
  width: 100,
  height: 24,
  fontSize: 11,
  fontWeight: 600,
  lineHeight: '22px',
  border: '1px solid #dde3ea',
  borderRadius: 4,
  background: '#fff',
  color: '#2d3748',
  cursor: 'pointer',
  padding: 0,
}

export default function Viewport() {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const settings = useStore((s) => s.doc.settings)
  const [sceneApi, setSceneApi] = useState<ReturnType<typeof createViewportScene> | null>(null)
  const [ortho, setOrtho] = useState(false)
  // Section view: controller lives in the mount effect; React state mirrors it
  // for the toolbar panel (apply closure in the effect calls setSecState).
  const sectionRef = useRef<ReturnType<typeof createSection> | null>(null)
  const [secState, setSecState] = useState<SectionState>({ enabled: false, axis: 'z', offset: 0, flip: false })

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const initialSettings = useStore.getState().doc.settings
    const scene = createViewportScene(container, initialSettings)
    const sync = createSync(scene)
    // Section view (clip plane). The controller is three-free (see section.ts);
    // here we feed its PlaneSpec list to the renderer as real THREE.Plane
    // objects and mirror the state into React so the toolbar panel updates.
    scene.renderer.localClippingEnabled = true
    const section = createSection(
      (planes) => {
        scene.renderer.clippingPlanes = planes.map(
          (p) => new THREE.Plane(new THREE.Vector3(p.normal[0], p.normal[1], p.normal[2]), p.constant),
        )
        // DoubleSide is only worth its fragment cost while cutting: backfaces
        // stand in for the (nonexistent) cap surface. No-op when unchanged.
        sync.setDoubleSided(section.state().enabled)
        scene.requestRender()
        setSecState(section.state())
      },
      {
        // Enabling / changing axis drops the plane at the middle of the scene
        // instead of at 0 — with the default "keep coord <= offset" a 0 offset
        // would clip the entire model away above the workplane.
        recenter: (axis) => {
          const doc = useStore.getState().doc
          const boxes: { min: [number, number, number]; max: [number, number, number] }[] = []
          for (const id of doc.rootOrder) {
            const n = doc.nodes[id]
            if (!n || n.hidden) continue
            try {
              boxes.push(worldBBox(doc, id))
            } catch {
              /* geometry not ready yet */
            }
          }
          return sectionCenter(boxes, axis)
        },
      },
    )
    sectionRef.current = section
    const selection = createSelection(scene)
    const gizmo = createGizmo(scene)
    const keyboard = createKeyboard(scene)
    // Handles must be created after selection so its pointerdown listener is
    // registered first; handles use capture=true and stopPropagation, so they
    // always win over mesh picking / marquee.
    const handles = createHandles(scene)
    // Workplane tool: registered after handles with capture=true so it takes
    // priority over handles and selection while active.
    const workplane = createWorkplane(scene)
    ;(scene as any).workplaneApi = workplane
    // Sketch tool (S): draws 2D profiles on the active workplane; created
    // after workplane so it can read the active plane (and yield to nothing).
    const sketch = createSketchTool(scene, workplane)
    // Rulers (R): drawn along the canvas edges, never capture pointer events.
    const ruler = createRuler(scene)
    // Edge-pick tool (B-rep fillets): registered after ruler with capture=true
    // so it wins over selection/handles while active. Handles and selection
    // check __bf.debugEdgePick (see handles.ts / selection.ts).
    const edgePick = createEdgePick(scene)
    const dropHandlers = createDropHandlers(scene)
    const viewCube = createViewCube(scene, container)
    const containerEl = container
    containerEl.addEventListener('dragover', dropHandlers.onDragOver)
    containerEl.addEventListener('drop', dropHandlers.onDrop)
    ;(window as any).__bfSetGizmoMode = (mode: 'translate' | 'rotate') => gizmo.setMode(mode)
    // Workplane tool toggle (toolbar button / W key / e2e).
    ;(window as any).__bf.setWorkplaneTool = (v: boolean) => workplane.setActive(v)
    // Sketch tool toggle (toolbar button / S key / e2e).
    ;(window as any).__bf.setSketchTool = (v: boolean) => sketch.setActive(v)
    // Edge-pick control (Inspector "+ Fillet edges" / e2e).
    ;(window as any).__bf.startEdgePick = (id: string): Promise<boolean> => edgePick.start(id)
    ;(window as any).__bf.stopEdgePick = (): void => edgePick.stop()
    ;(window as any).__bf.applyEdgePick = (): void => edgePick.apply()
    // Expose the scene so App's quick-add buttons can call placeNewShape, and
    // bind __bf.setView directly onto the live object (the module-level literal
    // in App.tsx is replaced on remount).
    ;(window as any).__bf = (window as any).__bf ?? {}
    ;(window as any).__bf.viewportScene = scene
    ;(window as any).__bf.setViewport = (v: string) => scene.setView(v as ViewName)
    ;(window as any).__bfViewportSetView = (window as any).__bf.setViewport
    // Thumbnail capture for the autosave hook / Designs dashboard:
    // render synchronously, then grab the drawing buffer in the same tick
    // (renderer has preserveDrawingBuffer: true).
    // Thumbnail for the autosave hook / Designs dashboard.
    // Captured with a TEMPORARY camera (the user's view is untouched):
    //  - hidden: handles root, workplane grid, selection outlines / hole edges /
    //    selection bbox (anything with raycast = () => {})
    //  - light solid background
    //  - framing all objects from the Home direction (−X, −Y, +Z)
    // The render and toDataURL happen synchronously in the same call (the
    // renderer also has preserveDrawingBuffer: true as a belt-and-braces).
    ;(window as any).__bf.captureThumbnail = (): string | null => {
      try {
        const { renderer, scene: threeScene, objectsRoot, canvas } = scene
        const W = canvas.width
        const H = canvas.height
        if (!W || !H) return null

        const hidden: THREE.Object3D[] = []
        const hideRec = (o: THREE.Object3D): void => {
          if (o.visible !== false) {
            o.visible = false
            hidden.push(o)
          }
        }
        // Handles root (resize / rotation handle meshes + arcs).
        const handlesRoot = threeScene.getObjectByName('resizeHandles')
        if (handlesRoot) hideRec(handlesRoot)
        // Workplane grid + fill.
        const wp = threeScene.getObjectByName('workplane')
        if (wp) hideRec(wp)
        // Selection outlines and hole edges are LineSegments children of
        // objectsRoot (meshes have real raycast functions; lines have noop).
        for (const child of objectsRoot.children) {
          const c = child as THREE.Object3D & { isLine?: boolean; isLineSegments?: boolean; isLineSegments2?: boolean }
          if (c.isLine || c.isLineSegments || c.isLineSegments2) hideRec(child)
        }
        // overlayRoot holds the selection bbox lines — hide it entirely.
        hideRec(scene.overlayRoot)

        const prevBg = threeScene.background
        threeScene.background = new THREE.Color(THEME.bgTop)

        // Frame all objects with the temporary camera.
        const box = new THREE.Box3().setFromObject(objectsRoot)
        const center = box.isEmpty() ? new THREE.Vector3(0, 0, 0) : box.getCenter(new THREE.Vector3())
        const size = box.isEmpty() ? new THREE.Vector3(100, 100, 100) : box.getSize(new THREE.Vector3())
        const maxDim = Math.max(size.x, size.y, size.z, 10)
        const aspect = W / H
        const dist = (maxDim / Math.tan((45 * Math.PI) / 360)) * 1.6
        const dir = new THREE.Vector3(-0.55, -0.7, 0.65).normalize() // Home direction
        const cam = new THREE.PerspectiveCamera(45, aspect, 0.5, dist * 4 + maxDim * 8)
        cam.up.set(0, 0, 1)
        cam.position.copy(center).addScaledVector(dir, dist)
        cam.lookAt(center)
        cam.updateMatrixWorld(true)

        // Synchronous render + immediate read of the drawing buffer.
        renderer.render(threeScene, cam)
        // Downscale synchronously straight from the GL canvas (drawing a data-URL
        // <img> before it has loaded gave blank thumbnails).
        const tw = 256, th = 192
        const c2 = document.createElement('canvas')
        c2.width = tw; c2.height = th
        const ctx = c2.getContext('2d')!
        const k = Math.max(tw / W, th / H)
        ctx.drawImage(renderer.domElement, (tw - W * k) / 2, (th - H * k) / 2, W * k, H * k)
        const url = c2.toDataURL('image/png')

        // Restore everything.
        threeScene.background = prevBg
        for (const o of hidden) o.visible = true
        scene.requestRender()
        return url
      } catch {
        return null
      }
    }
    // Debug hook: view-cube screen rect + per-face screen centers (canvas-relative).
    ;(window as any).__bf.debugViewCube = (): {
      cube: { x: number; y: number; width: number; height: number }
      faces: Record<string, [number, number] | null>
      internals?: unknown
    } => ({
      cube: viewCube.getScreenPos(),
      faces: {
        top: viewCube.getFaceCenter('top'),
        bottom: viewCube.getFaceCenter('bottom'),
        front: viewCube.getFaceCenter('front'),
        back: viewCube.getFaceCenter('back'),
        left: viewCube.getFaceCenter('left'),
        right: viewCube.getFaceCenter('right'),
      },
      internals: viewCube.debugInternals(),
    })
    // Debug hook: combined world bbox of the current selection (for group
    // resize e2e). Uses the same evaluation path the handles use.
    ;(window as any).__bf.groupBox = (): { min: [number, number, number]; max: [number, number, number] } | null => {
      const s = useStore.getState()
      if (s.selection.length === 0) return null
      return groupWorldBBox(s.doc, s.selection)
    }
    // Section view control (toolbar panel + e2e). Same controller the panel
    // uses; every mutation flows through apply -> clippingPlanes + setSecState.
    ;(window as any).__bf.section = {
      enable: (): void => section.setEnabled(true),
      disable: (): void => section.setEnabled(false),
      setAxis: (a: SectionAxis): void => section.setAxis(a),
      setOffset: (mm: number): void => section.setOffset(mm),
      setFlip: (v: boolean): void => section.setFlip(v),
      set: (patch: Partial<SectionState>): void => section.set(patch),
      state: (): SectionState => section.state(),
    }

    setSceneApi(scene)
    return () => {
      sync.dispose()
      selection.dispose()
      gizmo.dispose()
      keyboard.dispose()
      handles.dispose()
      workplane.dispose()
      sketch.dispose()
      ruler.dispose()
      edgePick.dispose()
      viewCube.dispose()
      containerEl.removeEventListener('dragover', dropHandlers.onDragOver)
      containerEl.removeEventListener('drop', dropHandlers.onDrop)
      delete (window as any).__bfSetGizmoMode
      delete (window as any).__bf.setWorkplaneTool
      delete (window as any).__bf.setSketchTool
      delete (window as any).__bf.startEdgePick
      delete (window as any).__bf.stopEdgePick
      delete (window as any).__bf.applyEdgePick
      delete (window as any).__bfViewportSetView
      delete (window as any).__bf.setViewport
      delete (window as any).__bf.viewportScene
      delete (window as any).__bf.debugViewCube
      delete (window as any).__bf.groupBox
      delete (window as any).__bf.section
      sectionRef.current = null
      scene.dispose()
      setSceneApi(null)
    }
  }, [])

  // Track settings changes for the bottom-left overlay.
  const gridStep = settings.gridStep
  // Async builds in flight — one merged spinner chip (shell worker + B-rep fillets).
  const shellPending = useShellStore((s) => s.pending)
  const brepPending = useBrepStore((s) => s.pending)
  const chipLabel = computingChipLabel(shellPending, brepPending)

  const handleToggleProjection = () => {
    if (!sceneApi) return
    sceneApi.toggleProjection()
    setOrtho(sceneApi.isOrtho())
  }

  const handleFitAll = () => {
    if (!sceneApi) return
    // Frame all objects with margin (F does the same for the selection).
    sceneApi.fitToBox(new THREE.Box3().setFromObject(sceneApi.objectsRoot))
  }

  // Chip visibility is managed imperatively (workplane chip lives inside the
  // container that workplane.ts controls); avoid React state loops with the
  // zustand subscribe inside the workplane controller.

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />

      {/* Bottom-left: Workplane reset chip (visible only for a custom workplane;
          managed imperatively via __bf.updateWorkplaneChip to avoid re-render loops). */}

      {/* Bottom-left: units + snap info */}
      <div
        style={{
          position: 'absolute',
          left: 12,
          bottom: 12,
          padding: '4px 10px',
          background: 'rgba(255,255,255,0.85)',
          borderRadius: 6,
          fontSize: 11,
          color: '#4a5568',
          pointerEvents: 'none',
          userSelect: 'none',
          boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
        }}
      >
        Units: mm · Snap: {gridStep} mm
      </div>

      {/* Bottom-left (above units): shell / fillet computation progress chip —
          one merged chip for both async workers. */}
      {chipLabel !== '' && (
        <div
          data-bf="computing"
          style={{
            position: 'absolute',
            left: 12,
            bottom: 48,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 10px',
            background: 'rgba(255,255,255,0.92)',
            borderRadius: 6,
            fontSize: 11,
            fontWeight: 600,
            color: '#4a5568',
            pointerEvents: 'none',
            userSelect: 'none',
            boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
          }}
        >
          <span className="bf-spinner" aria-hidden="true" />
          <span>{chipLabel}</span>
        </div>
      )}

      {/* Top-right: Home / Fit all / Projection — compact stack directly
          beneath the navigation cube (which the ViewCube module inserts at
          top:12, right:12, 100 px tall). */}
      <div
        style={{
          position: 'absolute',
          top: 118,
          right: 12,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'stretch',
          gap: 4,
          width: 100,
          pointerEvents: 'auto',
          zIndex: 10,
        }}
      >
        <button className="bf-vc-btn" style={BTN_STYLE} onClick={() => sceneApi?.setView('home')} title="Home view">
          Home
        </button>
        <button className="bf-vc-btn" style={BTN_STYLE} onClick={handleFitAll} title="Fit all (F)">
          Fit all
        </button>
        <button
          className={`bf-vc-btn${ortho ? ' active' : ''}`}
          style={{ ...BTN_STYLE, background: ortho ? '#1e88ff' : '#fff', color: ortho ? '#fff' : '#2d3748', borderColor: ortho ? '#1e88ff' : '#dde3ea' }}
          onClick={handleToggleProjection}
          title="Toggle Perspective / Orthographic (O)"
        >
          {ortho ? 'Ortho' : 'Perspective'}
        </button>
        {/* Section view (clip plane) — toggle + axis/offset/flip panel. */}
        <button
          data-sec="toggle"
          className={`bf-vc-btn${secState.enabled ? ' active' : ''}`}
          style={{ ...BTN_STYLE, background: secState.enabled ? '#1e88ff' : '#fff', color: secState.enabled ? '#fff' : '#2d3748', borderColor: secState.enabled ? '#1e88ff' : '#dde3ea' }}
          onClick={() => sectionRef.current?.setEnabled(!secState.enabled)}
          title="Section view: clip everything on one side of a plane"
        >
          Section
        </button>
        {secState.enabled && (
          <div
            data-sec="panel"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              width: '100%',
              background: 'rgba(255,255,255,0.92)',
              border: '1px solid #dde3ea',
              borderRadius: 4,
              padding: 6,
              boxSizing: 'border-box',
            }}
          >
            <div style={{ display: 'flex', gap: 4 }}>
              {(['x', 'y', 'z'] as SectionAxis[]).map((a) => (
                <button
                  key={a}
                  data-sec={`axis-${a}`}
                  style={{
                    flex: 1,
                    height: 22,
                    fontSize: 11,
                    fontWeight: 600,
                    border: `1px solid ${secState.axis === a ? '#1e88ff' : '#dde3ea'}`,
                    borderRadius: 4,
                    background: secState.axis === a ? '#1e88ff' : '#fff',
                    color: secState.axis === a ? '#fff' : '#2d3748',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                  onClick={() => sectionRef.current?.setAxis(a)}
                  title={`Clip along ${a.toUpperCase()}`}
                >
                  {a.toUpperCase()}
                </button>
              ))}
            </div>
            <label style={{ fontSize: 10, color: '#4a5568', display: 'flex', alignItems: 'center', gap: 4 }}>
              Offset
              <input
                data-sec="offset"
                type="number"
                step={1}
                value={secState.offset}
                onChange={(e) => sectionRef.current?.setOffset(parseFloat(e.target.value) || 0)}
                style={{ width: '100%', height: 22, fontSize: 11, border: '1px solid #dde3ea', borderRadius: 4, padding: '0 4px', boxSizing: 'border-box' }}
              />
            </label>
            <button
              data-sec="flip"
              style={{
                height: 22,
                fontSize: 11,
                fontWeight: 600,
                border: '1px solid #dde3ea',
                borderRadius: 4,
                background: secState.flip ? '#1e88ff' : '#fff',
                color: secState.flip ? '#fff' : '#2d3748',
                cursor: 'pointer',
                padding: 0,
              }}
              onClick={() => sectionRef.current?.setFlip(!secState.flip)}
              title="Keep the other half"
            >
              {secState.flip ? 'Flip: on' : 'Flip: off'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
