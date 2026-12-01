import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { int, num, contour, starPolygon, clamp, type Point2 } from './_helpers'
import { roundedPrism, FILLET_PARAMS, readFilletParams } from '../fillet'

// Star: star-shaped prism.
export const def: ShapeDef = {
  kind: 'star',
  label: 'Star',
  category: 'extra',
  defaultSize: [20, 20, 20],
  defaultColor: '#e87a3a',
  params: [
    { key: 'points', label: 'Points', type: 'int', default: 5, min: 3, max: 32 },
    { key: 'innerRatio', label: 'Inner Ratio', type: 'number', default: 0.45, min: 0.1, max: 0.95, step: 0.01 },
    ...FILLET_PARAMS,
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const points = int(params, 'points', 5, 3)
    const innerRatio = clamp(num(params, 'innerRatio', 0.45), 0.05, 0.95)
    const [w, d, h] = size
    const { top, bottom, style } = readFilletParams(params)
    const r = Math.max(w, d) / 2
    const poly = starPolygon(points, innerRatio)

    if (top <= 0 && bottom <= 0) {
      const cs = contour(wasm, poly)
      const m = cs.extrude(h)
      cs.delete()
      return applyMirror(fitToSize(m, size), params)
    }

    // Filleted path: build profile at final footprint size.
    const cs = contour(wasm, poly)
    const m = roundedPrism(wasm, cs, h, { top, bottom, style })
    cs.delete() // roundedPrism does not consume its profile
    return applyMirror(fitToSize(m, size), params)
  },
}

