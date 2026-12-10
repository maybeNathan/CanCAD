// Shell worker: runs shellManifold (voxel SDF hollow, 0.2–2 s on big STLs) off the main thread.
// Protocol: { id, positions: Float32Array, tris: Uint32Array, spec } → { id, positions, indices } | { id, error }
import { initKernel } from './kernel'
// Also runs organic joins: { id, op: 'blend', parts: [{positions, tris}], radius } → fillet mesh (may be empty).
import { shellManifold } from './shell'
import { blendFillet, type PartMesh } from './blend'
import type { ShellSpec } from '../model/types'

type Req =
  | { id: number; op?: 'shell'; positions: Float32Array; tris: Uint32Array; spec: ShellSpec }
  | { id: number; op: 'blend'; parts: PartMesh[]; radius: number }

self.onmessage = async (ev: MessageEvent<Req>) => {
  const req = ev.data
  const id = req.id
  try {
    const wasm = await initKernel()
    let result: any
    if (req.op === 'blend') {
      result = blendFillet(wasm, req.parts, req.radius)
      if (!result) {
        ;(self as any).postMessage({ id, positions: new Float32Array(0), indices: new Uint32Array(0) })
        return
      }
    } else {
      const mesh = new wasm.Mesh({ numProp: 3, vertProperties: req.positions, triVerts: req.tris })
      const base = new wasm.Manifold(mesh)
      result = shellManifold(wasm, base, req.spec)
      base.delete()
    }
    const out = result.getMesh()
    result.delete()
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
