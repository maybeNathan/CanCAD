import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, contour, type Point2 } from './_helpers'

// arrow: flat arrow prism pointing +X (shaft rectangle + triangular head).
export const def: ShapeDef = {
  kind: 'arrow',
  label: 'Arrow',
  category: 'extra',
  defaultSize: [30, 15, 4],
  defaultColor: '#2a9d55',
  params: [
    { key: 'headRatio', label: 'Head Ratio', type: 'number', default: 0.4, min: 0.05, max: 0.95, step: 0.01 },
    { key: 'shaftWidth', label: 'Shaft Width', type: 'number', default: 0.4, min: 0.05, max: 1, step: 0.01 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const headRatio = num(params, 'headRatio', 0.4)
    const shaftWidth = num(params, 'shaftWidth', 0.4)
    const [w, d, h] = size
    const headLen = w * headRatio
    const shaftLen = w - headLen
    const sw = d * shaftWidth

    // Arrow polygon in XY (extrude along Z):
    // Shaft from x=0 to x=shaftLen, width=sw centered at y=0
    // Head triangle from x=shaftLen to x=w, full width=d at tip
    const pts: Point2[] = [
      [0, -sw / 2],
      [shaftLen, -sw / 2],
      [shaftLen, -d / 2],
      [w, 0],
      [shaftLen, d / 2],
      [shaftLen, sw / 2],
    ]
    const cs = contour(wasm, pts)
    const m = cs.extrude(h)
    return applyMirror(fitToSize(m, size), params)
  },
}
