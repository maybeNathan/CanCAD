import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int, clamp } from './_helpers'

// Nut: hex prism with a through hole (threaded or plain).
// Hole diameter = holeRatio × width.
export const def: ShapeDef = {
  kind: 'nut',
  label: 'Nut',
  category: 'extra',
  defaultSize: [16, 16, 7],
  defaultColor: '#8a96a3',
  params: [
    { key: 'holeRatio', label: 'Hole Ratio', type: 'number', default: 0.55, min: 0.1, max: 0.9, step: 0.01 },
    { key: 'threaded', label: 'Threaded', type: 'boolean', default: true },
    { key: 'pitch', label: 'Pitch', type: 'number', default: 2.5, min: 0.5, max: 10, step: 0.1 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const holeRatio = clamp(num(params, 'holeRatio', 0.55), 0.1, 0.9)
    const threaded = Boolean(params?.threaded ?? true)
    const [w, d, h] = size
    const sides = int(params, 'sides', 6, 3)

    // Hex prism: extrude a hexagon.
    const hexPts: [number, number][] = []
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 6
      hexPts.push([w / 2 * Math.cos(a), w / 2 * Math.sin(a)])
    }
    const hexCS = new wasm.CrossSection([hexPts])
    let m = hexCS.extrude(h)
    hexCS.delete()

    // Hole cylinder.
    const holeR = w / 2 * holeRatio
    const hole = Manifold.cylinder(h + 2, holeR, holeR, 32)
      .translate([0, 0, -1])
    m = m.subtract(hole)
    hole.delete()

    // Threaded: add internal thread ridges as a subtractive helix.
    if (threaded) {
      const pitch = num(params, 'pitch', 2.5)
      const threadDepth = 0.08 * w
      const threadR = holeR - threadDepth
      const threadCircle = wasm.CrossSection.circle(threadDepth, 16)
        .translate(threadR, 0)
      const nDivisions = Math.max(1, Math.round(h / pitch * 16))
      const twistDegrees = 360 * (h / pitch)
      const threadHelix = threadCircle.extrude(h, nDivisions, twistDegrees)
      m = m.subtract(threadHelix)
      threadHelix.delete()
    }

    return applyMirror(fitToSize(m, size), params)
  },
}
