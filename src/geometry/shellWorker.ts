// Shell worker: runs shellManifold (voxel SDF hollow, 0.2–2 s on big STLs) off the main thread.
// Protocol: { id, positions: Float32Array, tris: Uint32Array, spec } → { id, positions, indices } | { id, error }
import { initKernel } from './kernel'
import { shellManifold } from './shell'
import type { ShellSpec } from '../model/types'

interface Req { id: number; positions: Float32Array; tris: Uint32Array; spec: ShellSpec }

self.onmessage = async (ev: MessageEvent<Req>) => {
  const { id, positions, tris, spec } = ev.data
  try {
    const wasm = await initKernel()
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: positions, triVerts: tris })
    const base = new wasm.Manifold(mesh)
    const shelled = shellManifold(wasm, base, spec)
    base.delete()
    const out = shelled.getMesh()
    shelled.delete()
    const n = out.numProp
    let pos: Float32Array = out.vertProperties
    if (n !== 3) {
      pos = new Float32Array((out.vertProperties.length / n) * 3)
      for (let v = 0; v < pos.length / 3; v++) for (let a = 0; a < 3; a++) pos[3 * v + a] = out.vertProperties[n * v + a]
    } else pos = pos.slice()
    const idx = out.triVerts.slice()
    ;(self as any).postMessage({ id, positions: pos, indices: idx }, [pos.buffer, idx.buffer])
  } catch (err) {
    ;(self as any).postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
