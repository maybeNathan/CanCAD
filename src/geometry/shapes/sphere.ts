import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { int } from './_helpers'

export const def: ShapeDef = {
  kind: 'sphere',
  label: 'Sphere',
  category: 'basic',
  defaultSize: [20, 20, 20],
  defaultColor: '#3a8ee8',
  params: [
    { key: 'segments', label: 'Segments', type: 'int', default: 32, min: 4, max: 256 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const segments = int(params, 'segments', 32, 4)
    const r = Math.max(size[0], size[1], size[2]) / 2
    const m = Manifold.sphere(r, segments)
    return applyMirror(fitToSize(m, size), params)
  },
}
