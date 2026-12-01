import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int, clamp } from './_helpers'

// Torus: revolve a circular contour offset from the revolve axis (Y-axis in
// manifold-3d space, which becomes Z after revolve).
export const def: ShapeDef = {
  kind: 'torus',
  label: 'Torus',
  category: 'basic',
  defaultSize: [20, 20, 10],
  defaultColor: '#2ab0a0',
  params: [
    { key: 'tubeRatio', label: 'Tube Ratio', type: 'number', default: 0.25, min: 0.05, max: 0.5, step: 0.01 },
    { key: 'sides', label: 'Sides', type: 'int', default: 32, min: 3, max: 128 },
    { key: 'tubeSides', label: 'Tube Sides', type: 'int', default: 16, min: 3, max: 64 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold, CrossSection } = wasm
    const tubeRatio = clamp(num(params, 'tubeRatio', 0.25), 0.01, 0.5)
    const sides = int(params, 'sides', 32, 3)
    const tubeSides = int(params, 'tubeSides', 16, 3)
    const R = 1
    const r = R * tubeRatio
    // Circle contour centered at x = R on the revolve axis.
    const contour = CrossSection.circle(r, tubeSides).translate(R, 0)
    const m = Manifold.revolve(contour, sides)
    return applyMirror(fitToSize(m, size), params)
  },
}
