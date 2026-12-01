// BoolForge viewport — 100 px navigation cube (top-right overlay).
// Rendered in its own tiny THREE scene + orthographic camera that mirrors the
// main camera's orientation each frame. Face click → setView; face hover →
// highlight. Front = looking toward +Y (camera on −Y); Right = camera on +X.
import * as THREE from 'three'
import type { ViewName, ViewportScene } from './scene'

export type ViewCubeFace =
  | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right'

export interface ViewCubeHandle {
  dispose(): void
  getScreenPos(): { x: number; y: number; width: number; height: number }
  getFaceCenter(face: ViewCubeFace): [number, number] | null // canvas-relative
  debugInternals(): {
    cubeQuat: [number, number, number, number]
    camPos: [number, number, number]
    faceNDC: Record<string, [number, number] | null>
  }
}

const SIZE = 100
const PAD = 6

// Face → outward normal / label texture orientation / view preset.
// MUST match BoxGeometry material-group order exactly: +X, −X, +Y, −Y, +Z, −Z.
// (materials[i] is assigned to BoxGeometry face i.)
const FACE_DEFS: Array<{
  face: ViewCubeFace
  label: string
  normal: [number, number, number]
  up: [number, number, number]
  view: ViewName
}> = [
  { face: 'right', label: 'RIGHT', normal: [1, 0, 0], up: [0, 0, 1], view: 'right' },    // +X
  { face: 'left', label: 'LEFT', normal: [-1, 0, 0], up: [0, 0, 1], view: 'left' },     // −X
  { face: 'back', label: 'BACK', normal: [0, 1, 0], up: [0, 0, 1], view: 'back' },      // +Y
  { face: 'front', label: 'FRONT', normal: [0, -1, 0], up: [0, 0, 1], view: 'front' },  // −Y
  { face: 'top', label: 'TOP', normal: [0, 0, 1], up: [0, -1, 0], view: 'top' },        // +Z
  { face: 'bottom', label: 'BOTTOM', normal: [0, 0, -1], up: [0, 1, 0], view: 'bottom' }, // −Z
]

function makeFaceTexture(label: string, hover: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, 128, 128)
  // Face fill (subtle paper tone; brighter on hover).
  ctx.fillStyle = hover ? 'rgba(30,136,255,0.30)' : 'rgba(248,250,252,0.96)'
  ctx.fillRect(0, 0, 128, 128)
  // Border.
  ctx.strokeStyle = hover ? '#1e88ff' : 'rgba(120,140,160,0.85)'
  ctx.lineWidth = 8
  ctx.strokeRect(4, 4, 120, 120)
  // Label.
  ctx.fillStyle = '#334155'
  ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, 64, 64)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

export function createViewCube(scene: ViewportScene, container: HTMLElement): ViewCubeHandle {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(window.devicePixelRatio || 1)
  renderer.setSize(SIZE, SIZE)
  renderer.setClearColor(0x000000, 0)
  const canvas = renderer.domElement
  canvas.style.width = `${SIZE}px`
  canvas.style.height = `${SIZE}px`
  canvas.style.display = 'block'
  canvas.style.pointerEvents = 'auto'
  canvas.style.position = 'absolute'
  canvas.style.top = '12px'
  canvas.style.right = '12px'
  canvas.style.left = 'auto'
  canvas.style.zIndex = '10'
  // Insert first: the React overlay divs are later siblings with absolute
  // positioning; keeping the cube as the first child but at z-index 10 means
  // its pointer events are not swallowed by siblings that lack z-index.
  container.insertBefore(canvas, container.firstChild)

  const cubeScene = new THREE.Scene()
  const cam = new THREE.OrthographicCamera(-1.7, 1.7, 1.7, -1.7, 0.1, 10)
  cam.position.set(0, -4, 0)
  cam.up.set(0, 0, 1) // Z-up world, like the main camera
  cam.lookAt(0, 0, 0)

  const materials: THREE.MeshBasicMaterial[] = []
  const textures: Array<{ tex: THREE.CanvasTexture; hoverTex: THREE.CanvasTexture; hover: boolean }> = []
  const faceOrder: ViewCubeFace[] = ['right', 'left', 'back', 'front', 'top', 'bottom']
  for (const def of FACE_DEFS) {
    const tex = makeFaceTexture(def.label, false)
    const hoverTex = makeFaceTexture(def.label, true)
    materials.push(new THREE.MeshBasicMaterial({ map: tex }))
    textures.push({ tex, hoverTex, hover: false })
  }
  const cube = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), materials)
  cubeScene.add(cube)

  // ---------- Orientation sync (mirrors the main camera) ----------
  const dir = new THREE.Vector3()
  // Mirror the main camera's orientation onto the cube. The main camera has
  // up = (0,0,1) (Z-up world). With cam.quaternion q, the cube is oriented so
  // the face the main camera looks straight at is the one facing the viewer
  // (cube +Z, toward the ortho cam at z = 4).
  // The cube stays fixed in world orientation (its faces ARE the world axes);
  // the cube camera copies the main camera's orientation and looks at the cube
  // from the same direction, so the face you see matches the view.
  const syncOrientation = (): void => {
    scene.camera.getWorldDirection(dir)
    cam.position.copy(dir).multiplyScalar(-4)
    cam.quaternion.copy(scene.camera.quaternion)
    cam.updateMatrixWorld()
  }
  scene.onRenderNeeded(syncOrientation)
  syncOrientation()

  // ---------- Picking ----------
  const raycaster = new THREE.Raycaster()
  const faceIndexFromNormal = (n: THREE.Vector3): number => {
    // BoxGeometry material groups: 0:+X, 1:−X, 2:+Y, 3:−Y, 4:+Z, 5:−Z.
    if (Math.abs(n.x) > 0.5) return n.x > 0 ? 0 : 1
    if (Math.abs(n.y) > 0.5) return n.y > 0 ? 2 : 3
    return n.z > 0 ? 4 : 5
  }
  const pickFace = (e: PointerEvent): number => {
    const rect = canvas.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * 2 - 1
    const py = -((e.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(new THREE.Vector2(px, py), cam)
    const hits = raycaster.intersectObject(cube, false)
    if (hits.length === 0 || !hits[0].face) return -1
    return faceIndexFromNormal(hits[0].face.normal)
  }

  let hoverIdx = -1
  const setHover = (idx: number): void => {
    if (idx === hoverIdx) return
    if (hoverIdx >= 0) {
      const t = textures[hoverIdx]
      if (t.hover) {
        materials[hoverIdx].map = t.tex
        materials[hoverIdx].needsUpdate = true
      }
      t.hover = false
    }
    hoverIdx = idx
    if (idx >= 0) {
      const t = textures[idx]
      if (!t.hover) {
        materials[idx].map = t.hoverTex
        materials[idx].needsUpdate = true
      }
      t.hover = true
    }
    canvas.style.cursor = idx >= 0 ? 'pointer' : 'default'
    renderer.render(cubeScene, cam)
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return
    const idx = pickFace(e)
    if (idx >= 0) {
      scene.setView(FACE_DEFS[idx].view)
      scene.requestRender()
    }
  }
  const onPointerMove = (e: PointerEvent): void => {
    if ((e.buttons & 1) !== 0) return // don't change hover while orbiting elsewhere
    setHover(pickFace(e))
  }
  const onLeave = (): void => setHover(-1)
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerleave', onLeave)

  // ---------- Debug / e2e hooks ----------
  const getScreenPos = (): { x: number; y: number; width: number; height: number } => {
    const rect = canvas.getBoundingClientRect()
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
  }

  const getFaceCenter = (face: ViewCubeFace): [number, number] | null => {
    const def = FACE_DEFS.find((d) => d.face === face)
    if (!def) return null
    const n = new THREE.Vector3(...def.normal)
    const centerWorld = n.multiplyScalar(1.001).applyQuaternion(cube.quaternion)
    const v = centerWorld.clone().project(cam)
    if (!isFinite(v.x) || !isFinite(v.y)) return null
    // Cube-canvas-relative pixel coords (the canvas the click lands on).
    return [
      ((v.x + 1) / 2) * SIZE,
      ((1 - v.y) / 2) * SIZE,
    ]
  }

  // Debug: expose cube world orientation + face-center NDC for e2e diagnosis.
  const debugInternals = (): {
    cubeQuat: [number, number, number, number]
    camPos: [number, number, number]
    faceNDC: Record<string, [number, number] | null>
  } => {
    const out: Record<string, [number, number] | null> = {}
    for (const def of FACE_DEFS) {
      const n = new THREE.Vector3(...def.normal).multiplyScalar(1.001).applyQuaternion(cube.quaternion)
      const v = n.clone().project(cam)
      out[def.face] = isFinite(v.x) && isFinite(v.y) ? [v.x, v.y] : null
    }
    return {
      cubeQuat: [cube.quaternion.x, cube.quaternion.y, cube.quaternion.z, cube.quaternion.w],
      camPos: [cam.position.x, cam.position.y, cam.position.z],
      faceNDC: out,
    }
  }

  let disposed = false
  let ro: ResizeObserver | null = null
  const render = (): void => renderer.render(cubeScene, cam)
  // Redraw the cube whenever the main scene asks for a render (orientation may have changed).
  scene.onRenderNeeded(render)
  render()

  // Keep the canvas square if the container is ever resized.
  ro = new ResizeObserver(render)
  ro.observe(container)

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    ro?.disconnect()
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointermove', onPointerMove)
    canvas.removeEventListener('pointerleave', onLeave)
    for (const t of textures) {
      t.tex.dispose()
      t.hoverTex.dispose()
    }
    cube.geometry.dispose()
    materials.forEach((m) => m.dispose())
    renderer.dispose()
    canvas.remove()
  }

  return { dispose, getScreenPos, getFaceCenter, debugInternals }
}
