// BoolForge v2 geometry kernel — all solid geometry goes through manifold-3d.
import Module from 'manifold-3d'
import * as THREE from 'three'
import type { Vec3 } from '../model/types'

// Vite serves the wasm via ?url in the browser; in node it loads relative to the package.
// eslint-disable-next-line
import wasmUrl from 'manifold-3d/manifold.wasm?url'

let wasmPromise: Promise<any> | null = null
let resolvedWasm: any = null

// Loads the manifold-3d wasm module exactly once and returns it.
// In the browser we must tell emscripten where Vite put the .wasm file.
export async function initKernel(): Promise<any> {
  if (!wasmPromise) {
    wasmPromise = (async () => {
      // Browser main thread OR a web worker (shell worker): Vite serves the .wasm at wasmUrl.
      const isBrowser = typeof window !== 'undefined' || typeof (globalThis as any).WorkerGlobalScope !== 'undefined'
      const wasm = isBrowser ? await Module({ locateFile: () => wasmUrl }) : await Module()
      wasm.setup()
      resolvedWasm = wasm
      return wasm
    })()
  }
  return wasmPromise
}

// The loaded module, or throws if initKernel() has not resolved yet.
export function getWasm(): any {
  if (!resolvedWasm) {
    throw new Error('Kernel not initialized: call initKernel() first')
  }
  return resolvedWasm
}

// Convert a manifold to a THREE.BufferGeometry (flat-shaded, non-indexed).
export function toBufferGeometry(manifold: any): THREE.BufferGeometry {
  const mesh = manifold.getMesh()
  const numProp = mesh.numProp
  const count = mesh.numVert
  const positions = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const o = i * numProp
    positions[i * 3] = mesh.vertProperties[o]
    positions[i * 3 + 1] = mesh.vertProperties[o + 1]
    positions[i * 3 + 2] = mesh.vertProperties[o + 2]
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(Array.from(mesh.triVerts))
  // Flat-shaded CAD look: split shared verts so each face gets its own normal.
  const nonIndexed = geometry.toNonIndexed()
  nonIndexed.computeVertexNormals()
  return nonIndexed
}

// Scale + translate a manifold so its bbox becomes exactly
// [-w/2,w/2] × [-d/2,d/2] × [0,h]. Shape builders may build at any size first.
//
// MEMORY RULE: fitToSize CONSUMES its input `m` — it reads m for bbox/scale,
// then calls m.delete() before returning.  The caller must not use `m` after
// this call.  Intermediate objects (scaled, bb2) are also deleted.
export function fitToSize(m: any, size: Vec3): any {
  const bb = m.boundingBox()
  const ext: Vec3 = [
    bb.max[0] - bb.min[0],
    bb.max[1] - bb.min[1],
    bb.max[2] - bb.min[2],
  ]
  const [w, d, h] = size
  // Guard against zero extents (degenerate shapes): avoid divide-by-zero.
  const sx = ext[0] > 0 ? w / ext[0] : 1
  const sy = ext[1] > 0 ? d / ext[1] : 1
  const sz = ext[2] > 0 ? h / ext[2] : 1
  const scaled = m.scale([sx, sy, sz])
  m.delete()
  const bb2 = scaled.boundingBox()
  const tx = (bb2.min[0] + bb2.max[0]) / 2
  const ty = (bb2.min[1] + bb2.max[1]) / 2
  const tz = bb2.min[2]
  const result = scaled.translate([-tx, -ty, -tz])
  scaled.delete()
  return result
}

// Mirror about the bbox center on the given axes, then leave the bbox unchanged
// (a center mirror is symmetric, so the bbox is preserved by construction).
//
// MEMORY RULE: when no mirror flags are set, returns `m` unchanged (does NOT
// consume it).  When any flag is set, CONSUMES `m` (deletes it) and returns
// the new mirrored manifold.  Callers that pass the result of fitToSize() are
// safe because fitToSize already consumed its input.
export function applyMirror(m: any, params: Record<string, any>): any {
  if (!params || (!params.mirrorX && !params.mirrorY && !params.mirrorZ)) return m
  const bb = m.boundingBox()
  const cx = (bb.min[0] + bb.max[0]) / 2
  const cy = (bb.min[1] + bb.max[1]) / 2
  const cz = (bb.min[2] + bb.max[2]) / 2
  let result = m
  if (params.mirrorX) result = result.translate([cx, 0, 0]).mirror([1, 0, 0]).translate([-cx, 0, 0])
  if (params.mirrorY) result = result.translate([0, cy, 0]).mirror([0, 1, 0]).translate([0, -cy, 0])
  if (params.mirrorZ) result = result.translate([0, 0, cz]).mirror([0, 0, 1]).translate([0, 0, -cz])
  m.delete()
  return result
}
