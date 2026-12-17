import type { ShapeDef, ParamValue } from '../../model/types'
import { applyMirror } from '../kernel'
import {
  buildThreadMesh,
  ISO_COARSE,
  ISO_SIZES,
  isoSizeName,
  nearestIsoSize,
} from '../threadProfile'

// Thread: ISO metric threaded rod (external thread, M2-M10 range).
// The diameter and pitch come from the `size` param (ISO 261 coarse), the
// length from the node's Z size, so the rod keeps real ISO proportions.
//
// W/D ARE IGNORED for this shape: the diameter is the size param, so the node's
// X/Y size must NOT be used to scale the rod (fitToSize would squash an M4 rod
// into a 30x10 box). The mesh is built at the param's diameter and length and
// only re-centred — see build(). It is a parametric helical surface (see
// geometry/threadProfile.ts), not a twist-extruded fake like screw.ts.
export const def: ShapeDef = {
  kind: 'thread',
  label: 'Thread',
  category: 'extra',
  defaultSize: [8, 8, 20],
  defaultColor: '#9aa4ae',
  params: [
    { key: 'size', label: 'Size', type: 'select', default: 'M8', options: ISO_SIZES },
    { key: 'leftHand', label: 'Left-hand', type: 'boolean', default: false },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    // Old documents predate `size`: their diameter was size[0], so fall back to
    // the nearest ISO size instead of jumping to the default.
    const spec = ISO_COARSE[isoSizeName(params?.size) ?? nearestIsoSize(Math.max(1, size[0]))]
    const d = spec.d
    const pitch = spec.pitch
    const len = Math.max(1, size[2])
    const leftHand = Boolean(params?.leftHand ?? false)
    const mesh = buildThreadMesh(d, pitch, len, { leftHand })
    const m = wasm.Manifold.ofMesh(new wasm.Mesh(mesh))
    // No fitToSize: that would scale X/Y to the node size and squash the rod.
    // The mesh already spans z = 0..len, so this only centres the footprint.
    const bb = m.boundingBox()
    const centered = m.translate([
      -(bb.min[0] + bb.max[0]) / 2,
      -(bb.min[1] + bb.max[1]) / 2,
      -bb.min[2],
    ])
    m.delete()
    return applyMirror(centered, params)
  },
}