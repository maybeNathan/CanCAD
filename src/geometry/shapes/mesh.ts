import type { ShapeDef, ParamValue, MeshAsset, Vec3 } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'

// Imported mesh: build a manifold-3d Mesh from the asset's raw positions and
// triangles, weld with merge(), then construct a Manifold. Non-manifold input
// falls back to the convex hull of the points.
export const def: ShapeDef = {
  kind: 'mesh',
  label: 'Mesh',
  category: 'imported',
  defaultSize: [20, 20, 20],
  defaultColor: '#9a8fd8',
  params: [{ key: 'assetId', label: 'Asset', type: 'string', default: '' }],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>, ctx: { assets: Record<string, MeshAsset> }) {
    const { Manifold, Mesh } = wasm
    const assetId = typeof params?.assetId === 'string' ? params.assetId : ''
    const asset = ctx?.assets?.[assetId]
    if (!asset || asset.positions.length < 3) {
      // No asset: return a unit cube placeholder so the node still renders.
      return applyMirror(fitToSize(Manifold.cube(size, true).translate([0, 0, size[2] / 2]), size), params)
    }
    const mesh = new Mesh({
      numProp: 3,
      vertProperties: Float32Array.from(asset.positions),
      triVerts: Uint32Array.from(asset.indices),
    })
    mesh.merge()
    let m: any
    try {
      m = new Manifold(mesh)
    } catch (err) {
      console.warn('mesh: non-manifold input, falling back to hull:', err)
      const points: Vec3[] = []
      for (let i = 0; i < asset.positions.length; i += 3) {
        points.push([asset.positions[i], asset.positions[i + 1], asset.positions[i + 2]])
      }
      m = Manifold.hull(points)
    }
    return applyMirror(fitToSize(m, size), params)
  },
}

// Bounding box extents of the raw asset positions — the importer uses this as
// the node's initial size so imported meshes keep their natural proportions.
export function assetNaturalSize(asset: MeshAsset): Vec3 {
  const pos = asset.positions
  if (pos.length === 0) return [1, 1, 1]
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2]
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }
  return [maxX - minX, maxY - minY, maxZ - minZ]
}
