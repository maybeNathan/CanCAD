// CanCAD viewport — Z-up scene, lights, workplane grid, camera + OrbitControls.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls'
import type { DocSettings } from '../model/types'

/** Ctrl/⌘ + left-drag is a camera drag (orbit; + Shift = pan) — tools and picking must yield. */
export function isCameraDrag(e: { button: number; ctrlKey: boolean; metaKey: boolean }): boolean {
  return e.button === 0 && (e.ctrlKey || e.metaKey)
}

export type ViewName = 'home' | 'top' | 'front' | 'right' | 'left' | 'back' | 'bottom'

// Tinkercad-like light theme.
export const THEME = {
  bgTop: '#f4f6f8',
  bgBottom: '#e3e8ee',
  workplane: '#dfeaf6',
  gridMinor: '#c5d6ea',
  gridMajor: '#94b3d6',
  workplaneBorder: '#a8c4e0',
  selection: '#1e88ff',
  holeColor: '#9aa3ad',
  holeEdge: '#6b7580',
} as const

// Builds the workplane grid: 1 mm minor / 10 mm major lines within size,
// plus a slightly darker border. Lies in XY at z = 0 (Z up).
function buildWorkplaneGroup(settings: DocSettings): THREE.Group {
  const [w, d] = settings.workplaneSize
  const halfW = w / 2
  const halfD = d / 2
  const group = new THREE.Group()
  group.name = 'workplane'
  group.userData.w = w
  group.userData.d = d

  // Plane fill — explicit XY quad at z = 0 (Z up), avoiding rotateX quirks.
  const planeGeo = new THREE.BufferGeometry()
  planeGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([
        -halfW, -halfD, 0,
        halfW, -halfD, 0,
        halfW, halfD, 0,
        -halfW, halfD, 0,
      ]),
      3,
    ),
  )
  planeGeo.setIndex([0, 1, 2, 0, 2, 3])
  planeGeo.computeVertexNormals()
  const planeMat = new THREE.MeshBasicMaterial({
    color: THEME.workplane,
    transparent: true,
    opacity: 0.3, // translucent so sketch previews / geometry on the plane stay visible
    side: THREE.DoubleSide,
    depthWrite: false, // never occlude overlays drawn on the plane
  })
  group.add(new THREE.Mesh(planeGeo, planeMat))

  // Grid lines as one LineSegments.
  const pts: number[] = []
  for (let x = -halfW; x <= halfW + 1e-6; x += 1) {
    pts.push(x, -halfD, 0.01, x, halfD, 0.01)
  }
  for (let y = -halfD; y <= halfD + 1e-6; y += 1) {
    pts.push(-halfW, y, 0.01, halfW, y, 0.01)
  }
  const minorGeo = new THREE.BufferGeometry()
  minorGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3))
  const minorMat = new THREE.LineBasicMaterial({
    color: THEME.gridMinor,
    transparent: true,
    opacity: 0.85,
  })
  group.add(new THREE.LineSegments(minorGeo, minorMat))

  // Major lines (10 mm) on top.
  const ptsM: number[] = []
  for (let x = -halfW; x <= halfW + 1e-6; x += 10) {
    ptsM.push(x, -halfD, 0.02, x, halfD, 0.02)
  }
  for (let y = -halfD; y <= halfD + 1e-6; y += 10) {
    ptsM.push(-halfW, y, 0.02, halfW, y, 0.02)
  }
  const majorGeo = new THREE.BufferGeometry()
  majorGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ptsM), 3))
  const majorMat = new THREE.LineBasicMaterial({ color: THEME.gridMajor, transparent: true })
  group.add(new THREE.LineSegments(majorGeo, majorMat))

  // Border (slightly darker).
  const bx = halfW, by = halfD
  const borderPts = new Float32Array([
    -bx, -by, 0.02, bx, -by, 0.02,
    bx, -by, 0.02, bx, by, 0.02,
    bx, by, 0.02, -bx, by, 0.02,
    -bx, by, 0.02, -bx, -by, 0.02,
  ])
  const borderGeo = new THREE.BufferGeometry()
  borderGeo.setAttribute('position', new THREE.BufferAttribute(borderPts, 3))
  group.add(new THREE.LineSegments(borderGeo, new THREE.LineBasicMaterial({ color: THEME.workplaneBorder, transparent: true })))

  return group
}

export interface ViewportScene {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.Camera // PerspectiveCamera or OrthographicCamera after toggleProjection
  controls: OrbitControls
  canvas: HTMLCanvasElement
  objectsRoot: THREE.Group // user meshes go here (raycast targets)
  overlayRoot: THREE.Group // selection edges / bbox lines

  dispose(): void
  requestRender(): void
  setView(view: ViewName): void
  fitToBox(box: THREE.Box3): void
  setWorkplane(size: [number, number]): void
  onRenderNeeded(cb: () => void): void
  isOrtho(): boolean
  toggleProjection(): void
}

const TWEEN_MS = 200

export function createViewportScene(container: HTMLElement, settings: DocSettings): ViewportScene {
  // preserveDrawingBuffer: lets the autosave hook grab a thumbnail via
  // canvas.toDataURL() right after a render without waiting for a frame.
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(window.devicePixelRatio)
  renderer.setClearColor(new THREE.Color(THEME.bgBottom), 1)
  const canvas = renderer.domElement
  canvas.style.display = 'block'
  canvas.style.width = '100%'
  canvas.style.height = '100%'
  container.appendChild(canvas)

  const scene = new THREE.Scene()
  // Vertical gradient background.
  const gradCanvas = document.createElement('canvas')
  gradCanvas.width = 2
  gradCanvas.height = 256
  const gctx = gradCanvas.getContext('2d')!
  const grad = gctx.createLinearGradient(0, 0, 0, 256)
  grad.addColorStop(0, THEME.bgTop)
  grad.addColorStop(1, THEME.bgBottom)
  gctx.fillStyle = grad
  gctx.fillRect(0, 0, 2, 256)
  const bgTex = new THREE.CanvasTexture(gradCanvas)
  bgTex.colorSpace = THREE.SRGBColorSpace
  scene.background = bgTex

  const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 10000)
  camera.up.set(0, 0, 1)
  camera.position.set(-120, -160, 140)
  camera.lookAt(0, 0, 0)

  // Orthographic twin for the Projection toggle (O key / button under the view cube).
  const orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.5, 10000)
  orthoCamera.up.set(0, 0, 1)
  let usingOrtho = false

  const controls = new OrbitControls(camera, canvas)
  controls.target.set(0, 0, 0)
  controls.enableDamping = true
  controls.dampingFactor = 0.12
  controls.zoomToCursor = true
  controls.mouseButtons = { LEFT: -1 as any, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }
  // Shift + right-drag pans instead of rotating: remap RIGHT to PAN for that drag.
  let shiftPanActive = false
  const onControlsMouseDown = (e: MouseEvent): void => {
    if (e.button === 2 && e.shiftKey) {
      shiftPanActive = true
      ;(controls.mouseButtons as any).RIGHT = THREE.MOUSE.PAN
    }
  }
  const onControlsMouseUp = (): void => {
    if (shiftPanActive) {
      shiftPanActive = false
      ;(controls.mouseButtons as any).RIGHT = THREE.MOUSE.ROTATE
    }
  }
  canvas.addEventListener('mousedown', onControlsMouseDown)
  window.addEventListener('mouseup', onControlsMouseUp)

  // Ctrl/⌘ + left-drag orbits, Ctrl/⌘ + Shift + left-drag pans. OrbitControls swaps ROTATE↔PAN
  // whenever Ctrl/⌘/Shift is held, so map LEFT to the opposite of what we want. Capture phase so
  // the mapping is set before OrbitControls' own pointerdown (same target, non-capture) reads it.
  const onCtrlPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return
    ;(controls.mouseButtons as any).LEFT = isCameraDrag(e) ? (e.shiftKey ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN) : -1
  }
  const onCtrlPointerUp = (e: PointerEvent): void => {
    if (e.button === 0) (controls.mouseButtons as any).LEFT = -1
  }
  canvas.addEventListener('pointerdown', onCtrlPointerDown, true)
  window.addEventListener('pointerup', onCtrlPointerUp)

  // Lights: hemisphere + directional key + soft fill.
  const hemi = new THREE.HemisphereLight(0xffffff, 0xbcc6d0, 1.0)
  scene.add(hemi)
  const key = new THREE.DirectionalLight(0xffffff, 1.4)
  key.position.set(-80, -120, 160)
  scene.add(key)
  const fill = new THREE.DirectionalLight(0xffffff, 0.5)
  fill.position.set(90, 60, 60)
  scene.add(fill)

  let workplaneGroup = buildWorkplaneGroup(settings)
  scene.add(workplaneGroup)

  const objectsRoot = new THREE.Group()
  objectsRoot.name = 'objects'
  scene.add(objectsRoot)
  const overlayRoot = new THREE.Group()
  overlayRoot.name = 'overlay'
  scene.add(overlayRoot)

  // ---------- Dirty-flag render loop ----------
  let dirty = true
  let disposed = false
  const renderNeededCallbacks: Array<() => void> = []
  const requestRender = (): void => {
    dirty = true
    for (const cb of renderNeededCallbacks) cb()
  }
  controls.addEventListener('change', requestRender)

  // ---------- 200 ms view tween ----------
  const tweenState: {
    active: boolean
    t0: number
    fromPos: THREE.Vector3
    toPos: THREE.Vector3
    fromTgt: THREE.Vector3
    toTgt: THREE.Vector3
  } = {
    active: false,
    t0: 0,
    fromPos: new THREE.Vector3(),
    toPos: new THREE.Vector3(),
    fromTgt: new THREE.Vector3(),
    toTgt: new THREE.Vector3(),
  }
  const startTween = (toPos: THREE.Vector3, toTgt: THREE.Vector3): void => {
    tweenState.active = true
    tweenState.t0 = performance.now()
    tweenState.fromPos.copy((controls.object as THREE.Camera).position)
    tweenState.toPos.copy(toPos)
    tweenState.fromTgt.copy(controls.target)
    tweenState.toTgt.copy(toTgt)
  }
  const tickTween = (): void => {
    if (!tweenState.active) return
    const t = Math.min(1, (performance.now() - tweenState.t0) / TWEEN_MS)
    const e = 1 - Math.pow(1 - t, 3) // easeOutCubic
    const activeCam = controls.object as THREE.Camera
    activeCam.position.lerpVectors(tweenState.fromPos, tweenState.toPos, e)
    controls.target.lerpVectors(tweenState.fromTgt, tweenState.toTgt, e)
    if (t >= 1) tweenState.active = false
    requestRender()
  }

  const lastCam = camera.position.clone()
  const lastTgt = controls.target.clone()
  let rafId = 0
  const frame = (): void => {
    if (disposed) return
    rafId = requestAnimationFrame(frame)
    tickTween()
    controls.update()
    const activeCam = controls.object as THREE.Camera
    const camMoved =
      Math.abs(activeCam.position.x - lastCam.x) > 1e-6 ||
      Math.abs(activeCam.position.y - lastCam.y) > 1e-6 ||
      Math.abs(activeCam.position.z - lastCam.z) > 1e-6 ||
      Math.abs(controls.target.x - lastTgt.x) > 1e-6 ||
      Math.abs(controls.target.y - lastTgt.y) > 1e-6 ||
      Math.abs(controls.target.z - lastTgt.z) > 1e-6
    if (dirty || camMoved) {
      renderer.render(scene, activeCam)
      dirty = false
    }
    lastCam.copy(activeCam.position)
    lastTgt.copy(controls.target)
  }
  rafId = requestAnimationFrame(frame)

  // ---------- Resize ----------
  const resize = (): void => {
    const w = container.clientWidth || 1
    const h = container.clientHeight || 1
    if (!usingOrtho) {
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    } else {
      applyOrthoFrustum()
    }
    renderer.setSize(w, h, false)
    requestRender()
  }
  const ro = new ResizeObserver(resize)
  ro.observe(container)
  resize()

  // ---------- View presets ----------
  const viewDist = (): number => {
    const box = new THREE.Box3().setFromObject(objectsRoot)
    if (box.isEmpty()) return 250
    const size = box.getSize(new THREE.Vector3())
    const maxDim = Math.max(size.x, size.y, size.z)
    return Math.max(120, maxDim * 2.2)
  }

  const setView = (view: ViewName): void => {
    const tgt = new THREE.Vector3(0, 0, 0)
    if (objectsRoot.children.length > 0) {
      const box = new THREE.Box3().setFromObject(objectsRoot)
      if (!box.isEmpty()) box.getCenter(tgt)
    }
    const d = viewDist()
    let p: THREE.Vector3
    switch (view) {
      case 'home':
        p = new THREE.Vector3(-d * 0.55, -d * 0.7, d * 0.65)
        break
      case 'top':
        p = tgt.clone().add(new THREE.Vector3(0, -0.001, d)) // tiny −Y offset: screen-up = +Y (front at bottom)
        break
      case 'front':
        p = tgt.clone().add(new THREE.Vector3(0, -d, d * 0.05))
        break
      case 'back':
        p = tgt.clone().add(new THREE.Vector3(0, d, d * 0.05))
        break
      case 'right':
        p = tgt.clone().add(new THREE.Vector3(d, 0, d * 0.05))
        break
      case 'left':
        p = tgt.clone().add(new THREE.Vector3(-d, 0, d * 0.05))
        break
      case 'bottom':
        p = tgt.clone().add(new THREE.Vector3(0, -0.001, -d))
        break
    }
    startTween(p, tgt)
  }

  const fitToBox = (box: THREE.Box3): void => {
    if (box.isEmpty()) return
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    const maxDim = Math.max(size.x, size.y, size.z, 1)
    // 1.8× margin around the box.
    const dist = (maxDim * 0.5) / Math.tan((45 * Math.PI / 180) / 2) * 1.8
    const dir = (controls.object as THREE.Camera).position.clone().sub(center)
    if (dir.lengthSq() < 1e-9) dir.set(-0.55, -0.7, 0.65)
    dir.normalize()
    const finalPos = center.clone().add(dir.multiplyScalar(dist))
    if (usingOrtho) {
      // Ortho has no meaningful "distance"; zoom the frustum to the box instead.
      const aspect = container.clientWidth / Math.max(1, container.clientHeight)
      const halfH = (maxDim * 1.8) / 2
      const halfW = halfH * aspect
      orthoCamera.left = -halfW
      orthoCamera.right = halfW
      orthoCamera.top = halfH
      orthoCamera.bottom = -halfH
      orthoCamera.position.copy(finalPos)
      orthoCamera.lookAt(center)
      orthoCamera.updateProjectionMatrix()
      requestRender()
      return
    }
    startTween(finalPos, center)
  }

  // Replace the workplane when doc settings change.
  const setWorkplane = (size: [number, number]): void => {
    if (workplaneGroup.userData.w === size[0] && workplaneGroup.userData.d === size[1]) return
    scene.remove(workplaneGroup)
    workplaneGroup.traverse((o: THREE.Object3D) => {
      const m = o as THREE.Mesh
      if (m.geometry) m.geometry.dispose()
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material]
        mats.forEach((mm) => mm.dispose())
      }
    })
    workplaneGroup = buildWorkplaneGroup({ ...settings, workplaneSize: size })
    scene.add(workplaneGroup)
    requestRender()
  }

  // ---------- Projection toggle (Perspective ↔ Orthographic) ----------
  const applyOrthoFrustum = (): void => {
    // Set the ortho frustum from the current camera distance / target so the
    // visible world size matches what the perspective camera was showing.
    const dist = camera.position.distanceTo(controls.target)
    const aspect = container.clientWidth / Math.max(1, container.clientHeight)
    const h = dist * Math.tan((45 * Math.PI) / 360)
    const w = h * aspect
    orthoCamera.left = -w
    orthoCamera.right = w
    orthoCamera.top = h
    orthoCamera.bottom = -h
    orthoCamera.updateProjectionMatrix()
  }

  const toggleProjection = (): void => {
    if (usingOrtho) {
      // Ortho → Perspective: keep position and target; perspective keeps its own frustum.
      controls.object = camera
      camera.lookAt(controls.target)
      camera.updateProjectionMatrix()
      usingOrtho = false
    } else {
      // Perspective → Ortho: preserve target and view direction.
      applyOrthoFrustum()
      orthoCamera.position.copy(camera.position)
      orthoCamera.up.copy(camera.up)
      orthoCamera.lookAt(controls.target)
      controls.object = orthoCamera
      usingOrtho = true
    }
    requestRender()
  }

  const isOrtho = (): boolean => usingOrtho

  const dispose = (): void => {
    disposed = true
    cancelAnimationFrame(rafId)
    ro.disconnect()
    canvas.removeEventListener('mousedown', onControlsMouseDown)
    window.removeEventListener('mouseup', onControlsMouseUp)
    canvas.removeEventListener('pointerdown', onCtrlPointerDown, true)
    window.removeEventListener('pointerup', onCtrlPointerUp)
    controls.removeEventListener('change', requestRender)
    controls.dispose()
    renderer.dispose()
    bgTex.dispose()
    if (canvas.parentElement === container) container.removeChild(canvas)
  }

  // Expose the *active* camera (perspective or ortho) via a getter so that
  // consumers (debug hooks, e2e, ViewCube sync) always see the live camera.
  const api: ViewportScene & { camera: THREE.Camera } = {
    renderer,
    scene,
    camera: camera as THREE.Camera,
    controls,
    canvas,
    objectsRoot,
    overlayRoot,
    dispose,
    requestRender,
    setView,
    fitToBox,
    setWorkplane,
    isOrtho,
    toggleProjection,
    onRenderNeeded(cb) {
      renderNeededCallbacks.push(cb)
    },
  }
  Object.defineProperty(api, 'camera', {
    get: () => (usingOrtho ? orthoCamera : camera),
    enumerable: true,
  })
  return api
}
