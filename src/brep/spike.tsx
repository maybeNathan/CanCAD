// BoolForge B-rep spike page (dev-only, Vite multipage entry — remove later).
// Renders 3 fillet/chamfer demos in three.js, measures timings, runs the
// numerical checks from the task brief, and exposes results on
// window.__spike for the Playwright harness.

import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

import { brepBuild, brepStatus, type BrepMeshAsset } from './client'
import type { Recipe, SpikeReport, SpikeResult } from './protocol'
// The worker is lazy; importing its module is what makes Vite bundle the
// replicad/OpenCascade chunk for this multipage entry only.
import './worker'

declare global {
  interface Window {
    __spike: { done: boolean; report?: SpikeReport; error?: string }
  }
}
window.__spike = { done: false }

// ---------- Recipes (BoolForge conventions: base z=0, centered XY) ----------
const DEMOS: { name: string; recipe: Recipe; color: number; volumeCheck?: { plain: number } }[] = [
  {
    name: 'Filleted box 30×20×10 (top r=3)',
    recipe: { kind: 'box', size: [30, 20, 10], fillets: [{ edges: { kind: 'top' }, radius: 3, style: 'round' }] },
    color: 0x4fc3f7,
    volumeCheck: { plain: 6000 },
  },
  {
    name: 'Box − cylinder, hole top edge chamfered 1 mm',
    recipe: {
      kind: 'group',
      size: [0, 0, 0],
      children: [{ kind: 'box', size: [40, 40, 15] }],
      holes: [{ kind: 'cylinder', size: [10, 10, 20], transform: { position: [0, 0, -2.5], rotation: [0, 0, 0] } }],
      fillets: [{ edges: { kind: 'top' }, radius: 1, style: 'chamfer' }],
    },
    color: 0xffb74d,
    volumeCheck: { plain: 24000 },
  },
  {
    name: 'Cylinder r=10 h=20 (top r=2)',
    recipe: { kind: 'cylinder', size: [20, 20, 20], fillets: [{ edges: { kind: 'top' }, radius: 2, style: 'round' }] },
    color: 0x81c784,
  },
]

// ---------- Three.js helpers ----------

function buildGeometry(mesh: BrepMeshAsset): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(mesh.positions), 3))
  geo.setIndex(Array.from(mesh.indices))
  geo.computeVertexNormals()
  return geo
}

function makeScene(parent: HTMLElement): {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  renderer: THREE.WebGLRenderer
  controls: OrbitControls
} {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x1b1b20)
  scene.up.set(0, 0, 1) // BoolForge is Z-up
  const w = parent.clientWidth || 300
  const h = parent.clientHeight || 220
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 2000)
  // Z-up: place camera above and in front of the origin, looking down at the box.
  camera.position.set(45, -45, 35)
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.setSize(w, h, false)
  renderer.domElement.style.width = '100%'
  renderer.domElement.style.height = '100%'
  renderer.domElement.style.display = 'block'
  renderer.setPixelRatio(window.devicePixelRatio || 1)
  parent.appendChild(renderer.domElement)
  renderer.render(scene, camera)
  scene.add(new THREE.AmbientLight(0xffffff, 0.55))
  const dir = new THREE.DirectionalLight(0xffffff, 0.85)
  dir.position.set(1, -1, 1.4)
  scene.add(dir)
  scene.add(new THREE.GridHelper(80, 16, 0x444444, 0x2a2a30))
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(0, 0, 7)
  controls.update()
  renderer.render(scene, camera) // Force an initial render so the canvas isn't blank
  return { scene, camera, renderer, controls }
}

// ---------- Mesh checks (task item 6) ----------

function checkClosed(positions: Float32Array, indices: Uint32Array): boolean {
  const ec = new Map<string, number>()
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2]
    for (const [u, v] of [[a, b], [b, c], [c, a]] as [number, number][]) {
      const k = u < v ? `${u}_${v}` : `${v}_${u}`
      ec.set(k, (ec.get(k) ?? 0) + 1)
    }
  }
  for (const n of ec.values()) if (n !== 2) return false
  return true
}

function meshVolume(positions: Float32Array, indices: Uint32Array): number {
  let vol = 0
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3, ib = indices[i + 1] * 3, ic = indices[i + 2] * 3
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2]
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2]
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2]
    vol +=
      (ax * (by * cz - bz * cy) -
        ay * (bx * cz - bz * cx) +
        az * (bx * cy - by * cx)) /
      6
  }
  return Math.abs(vol)
}

// Theoretical upper bound on volume removed by filleting all top edges with
// radius r: 4 corner quarter-cylinders of height h (full cylinder, V=πr²h) +
// the rectangular top rim (perimeter × r × r).
function theoreticalMaxLoss(size: [number, number, number], r: number): number {
  const [w, d, h] = size
  const perimeter = 2 * (w + d)
  return Math.PI * r * r * h + perimeter * r * r
}

// ---------- Spike component ----------

function Spike() {
  const [report, setReport] = useState<SpikeReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const containerRefs = useRef<(HTMLDivElement | null)[]>([])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    let rendererList: THREE.WebGLRenderer[] = []
    let controlsList: OrbitControls[] = []

    const run = async () => {
      const tStart = performance.now()
      const results: SpikeResult[] = []
      const checks: Record<string, boolean | string> = {}
      const geos: THREE.BufferGeometry[] = []

      try {
        for (let i = 0; i < DEMOS.length; i++) {
          const demo = DEMOS[i]
          const { mesh, ms } = await brepBuild(demo.recipe)
          results.push({
            name: demo.name,
            ms,
            vertices: mesh.positions.length / 3,
            triangles: mesh.indices.length / 3,
            volume: meshVolume(mesh.positions, mesh.indices),
            meshClosed: checkClosed(mesh.positions, mesh.indices),
          })
          if (!cancelled) {
            const container = containerRefs.current[i]
            if (container) {
              const { scene, camera, renderer, controls } = makeScene(container)
              rendererList.push(renderer)
              controlsList.push(controls)
              const geo = buildGeometry(mesh)
              geos.push(geo)
              const mat = new THREE.MeshStandardMaterial({ color: demo.color, flatShading: false, side: THREE.DoubleSide })
              const meshObj = new THREE.Mesh(geo, mat)
              scene.add(meshObj)
              const edges = new THREE.LineSegments(
                new THREE.EdgesGeometry(geo, 15),
                new THREE.LineBasicMaterial({ color: 0x111111 }),
              )
              scene.add(edges)
              controls.update()
              renderer.render(scene, camera) // Render now that the mesh is in the scene
            }
          }
        }

        // Numerical checks.
        const box = results[0]
        checks['box.volume < 6000'] = box.volume !== undefined && box.volume < 6000
        checks['box.volume > theoretical lower bound'] = box.volume !== undefined && box.volume > 6000 - theoreticalMaxLoss([30, 20, 10], 3)
        checks['box.mesh closed'] = box.meshClosed === true
        const hole = results[1]
        checks['hole.volume < 24000'] = hole.volume !== undefined && hole.volume < 24000
        checks['hole.mesh closed'] = hole.meshClosed === true
        checks['cyl.mesh closed'] = results[2].meshClosed === true

        const rep: SpikeReport = {
          initMs: performance.now() - tStart,
          status: brepStatus(),
          results,
          checks,
        }
        if (!cancelled) {
          setReport(rep)
          setReady(true)
          window.__spike.report = rep
          window.__spike.done = true
        }
      } catch (e: any) {
        if (!cancelled) {
          const msg = String(e?.message ?? e)
          setError(msg)
          window.__spike.error = msg
          window.__spike.done = true
        }
      }

      return () => {
        rendererList.forEach((r) => r.dispose())
        controlsList.forEach((c) => c.dispose())
        geos.forEach((g) => g.dispose())
      }
    }

    const cleanup = run()
    return () => {
      cancelled = true
      cleanup.then((fn) => fn?.())
    }
  }, [])

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', color: '#eee', background: '#111', minHeight: '100vh', padding: 16 }}>
      <h1 style={{ fontSize: 20, margin: '0 0 4px' }}>BoolForge B-rep spike — replicad / OpenCascade</h1>
      <p style={{ fontSize: 13, color: '#aaa', margin: '0 0 16px' }}>
        Lazy worker · fillets/chamfers on selected edges · tessellated back to mesh
      </p>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {DEMOS.map((demo, i) => (
          <div key={i} style={{ flex: '1 1 320px', minWidth: 300, background: '#1b1b20', borderRadius: 8, padding: 8 }}>
            <div style={{ fontSize: 13, marginBottom: 6, color: '#ddd' }}>{demo.name}</div>
            <div ref={(el) => { containerRefs.current[i] = el }} style={{ width: '100%', height: 220, borderRadius: 4, overflow: 'hidden' }} />
          </div>
        ))}
      </div>

      <div style={{ marginTop: 16, fontSize: 13 }}>
        {!ready && !error && <div style={{ color: '#ffd54f' }}>Building B-rep shapes (worker loading OpenCascade wasm)…</div>}
        {error && <div style={{ color: '#ff5252', whiteSpace: 'pre-wrap' }}>ERROR: {error}</div>}
        {report && (
          <>
            <div style={{ color: '#81c784', marginBottom: 8 }}>
              READY — status: {report.status} · total wall (init + 3 builds): {report.initMs.toFixed(0)} ms
            </div>
            <table style={{ borderCollapse: 'collapse', width: '100%', maxWidth: 900 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: '#888', borderBottom: '1px solid #333' }}>
                  <th style={{ padding: '4px 8px' }}>Demo</th>
                  <th>Build ms</th>
                  <th>Verts</th>
                  <th>Tris</th>
                  <th>Volume (mm³)</th>
                  <th>Closed</th>
                </tr>
              </thead>
              <tbody>
                {report.results.map((r, i) => (
                  <tr key={i} style={{ borderBottom: '1px solid #222' }}>
                    <td style={{ padding: '4px 8px' }}>{r.name}</td>
                    <td>{r.ms.toFixed(1)}</td>
                    <td>{r.vertices}</td>
                    <td>{r.triangles}</td>
                    <td>{r.volume?.toFixed(1) ?? '—'}</td>
                    <td>{r.meshClosed ? '✓' : '✗'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 10 }}>
              <strong style={{ color: '#bbb' }}>Checks:</strong>
              <ul style={{ margin: '6px 0', paddingLeft: 20 }}>
                {Object.entries(report.checks).map(([k, v]) => (
                  <li key={k} style={{ color: v === true ? '#81c784' : '#ff5252' }}>
                    {k}: {v === true ? 'PASS' : `FAIL (${v})`}
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<Spike />)
