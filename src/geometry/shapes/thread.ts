import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { buildThreadMesh, pitchForDiameter } from '../threadProfile'

// Thread: ISO metric threaded rod (external thread, M2-M10 range).
// The diameter comes from the node's X size — the pitch snaps to the nearest
// ISO 261 coarse size — and the length from the Z size, so the rod keeps real
// ISO proportions at any node size. The mesh is a parametric helical surface
// (see geometry/threadProfile.ts), not a twist-extruded fake like screw.ts.
export const def: ShapeDef = {
  kind: 'thread',
  label: 'Thread',
  category: 'extra',
  defaultSize: [8, 8, 20],
  defaultColor: '#9aa4ae',
  params: [
    { key: 'leftHand', label: 'Left-hand', type: 'boolean', default: false },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const d = Math.max(1, size[0])
    const len = Math.max(1, size[2])
    const pitch = pitchForDiameter(d)
    const leftHand = Boolean(params?.leftHand ?? false)
    const mesh = buildThreadMesh(d, pitch, len, { leftHand })
    const m = wasm.Manifold.ofMesh(new wasm.Mesh(mesh))
    return applyMirror(fitToSize(m, size), params)
  },
}