import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { contour, heartPoints, center2 } from './_helpers'
import { roundedPrism, FILLET_PARAMS, readFilletParams } from '../fillet'

// Heart: heart-shaped prism (~64-point parametric outline).
export const def: ShapeDef = {
  kind: 'heart',
  label: 'Heart',
  category: 'extra',
  defaultSize: [20, 20, 20],
  defaultColor: '#e83a5a',
  params: [
    ...FILLET_PARAMS,
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const pts = center2(heartPoints(64))
    const [w, d, h] = size
    const { top, bottom, style } = readFilletParams(params)

    if (top <= 0 && bottom <= 0) {
      const cs = contour(wasm, pts)
      const m = cs.extrude(h)
      cs.delete()
      return applyMirror(fitToSize(m, size), params)
    }

    // Filleted path: build profile at final footprint size.
    const cs = contour(wasm, pts)
    const m = roundedPrism(wasm, cs, h, { top, bottom, style })
    cs.delete() // roundedPrism does not consume its profile
    return applyMirror(fitToSize(m, size), params)
  },
}
