import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'

// icosahedron: regular icosahedron via Manifold.hull of the 12 golden-ratio
// vertices (0,±1,±φ) and all cyclic permutations, then fit to size.
export const def: ShapeDef = {
  kind: 'icosahedron',
  label: 'Icosahedron',
  category: 'extra',
  defaultSize: [20, 20, 20],
  defaultColor: '#d94f8c',
  params: [],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const phi = (1 + Math.sqrt(5)) / 2
    // 12 vertices of a regular icosahedron: (0,±1,±φ) and cyclic permutations.
    const verts: [number, number, number][] = [
      [0, 1, phi], [0, 1, -phi], [0, -1, phi], [0, -1, -phi],
      [1, phi, 0], [1, -phi, 0], [-1, phi, 0], [-1, -phi, 0],
      [phi, 0, 1], [phi, 0, -1], [-phi, 0, 1], [-phi, 0, -1],
    ]
    const hull = Manifold.hull(verts)
    // Scale so the bounding box fits size, then position base at z=0.
    const m = fitToSize(hull, size)
    return applyMirror(m, params)
  },
}
