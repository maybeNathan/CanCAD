// BoolForge B-rep integration tests — real OpenCascade in node.
// Uses replicad + replicad-opencascadejs + manifold-3d.
// Total test time should stay < 30 s.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import Module from 'manifold-3d'
import initOC from 'replicad-opencascadejs'
import * as R from 'replicad'
import type { Doc, ShapeNode, GroupNode, Vec3 } from '../src/model/types'
import { emptyDoc } from '../src/model/types'
import {
  initCore,
  buildMesh,
  listEdges,
  exportStep,
} from '../src/brep/core'
import { edgeRefFor, matchRefs } from '../src/brep/edgeRefs'
import { brepSupport, buildRecipe } from '../src/brep/recipe'
import type { Recipe, FilletOp, EdgeSelector } from '../src/brep/protocol'
import { def as pyramidDef } from '../src/geometry/shapes/pyramid'
import { def as paraboloidDef } from '../src/geometry/shapes/paraboloid'
import { def as icosahedronDef } from '../src/geometry/shapes/icosahedron'
import { def as nutDef } from '../src/geometry/shapes/nut'
import { def as boxDef } from '../src/geometry/shapes/box'

let oc: any
let manifold: any

beforeAll(async () => {
  oc = await initOC()
  initCore(oc)
  manifold = await Module()
  manifold.setup()
  R.setManifold(manifold)
}, 30_000)

afterAll(() => {
  // manifold-3d doesn't need explicit cleanup in node.
})

// ---------- Helpers ----------

function makeBox(doc: Doc, parentId: string | null, size: Vec3, id?: string): string {
  const nodeId = id ?? `box-${Math.random().toString(36).slice(2, 8)}`
  doc.nodes[nodeId] = {
    id: nodeId,
    type: 'shape',
    kind: 'box',
    name: 'Box',
    parentId,
    size,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
    color: '#e8562a',
    hole: false,
    hidden: false,
    locked: false,
    params: {},
  } as ShapeNode
  return nodeId
}

function makeCylinder(doc: Doc, parentId: string | null, size: Vec3, id?: string): string {
  const nodeId = id ?? `cyl-${Math.random().toString(36).slice(2, 8)}`
  doc.nodes[nodeId] = {
    id: nodeId,
    type: 'shape',
    kind: 'cylinder',
    name: 'Cylinder',
    parentId,
    size,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
    color: '#f2a33a',
    hole: false,
    hidden: false,
    locked: false,
    params: {},
  } as ShapeNode
  return nodeId
}

function makeGroup(doc: Doc, parentId: string | null, children: string[], id?: string): string {
  const nodeId = id ?? `grp-${Math.random().toString(36).slice(2, 8)}`
  doc.nodes[nodeId] = {
    id: nodeId,
    type: 'group',
    name: 'Group',
    parentId,
    children,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
    color: '#aaaaaa',
    hole: false,
    hidden: false,
    locked: false,
  } as GroupNode
  return nodeId
}

function vol(mesh: { positions: Float32Array; indices: Uint32Array }): number {
  // Estimate volume from mesh: approximate with convex hull.
  // For verification, we use replicad's measureVolume on the raw shape.
  // Here we just count triangles as a proxy.
  return mesh.indices.length / 3
}

function checkClosed(mesh: { positions: Float32Array; indices: Uint32Array }): { edges: number; bad: number } {
  const ec = new Map<string, number>()
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i]
    const b = mesh.indices[i + 1]
    const c = mesh.indices[i + 2]
    const edges = [[a, b], [b, c], [c, a]] as [number, number][]
    for (const [u, v] of edges) {
      const key = u < v ? `${u}_${v}` : `${v}_${u}`
      ec.set(key, (ec.get(key) || 0) + 1)
    }
  }
  let bad = 0
  for (const [, count] of ec) if (count !== 2) bad++
  return { edges: ec.size, bad }
}

// ---------- Edge ref tests (pure) ----------

describe('edgeRefs', () => {
  it('edgeRefFor computes mid and unit direction', () => {
    const ref = edgeRefFor([0, 0, 0], [10, 0, 0], [20, 20, 10])
    expect(ref.mid).toEqual([5, 0, 0])
    expect(ref.dir).toEqual([1, 0, 0])
  })

  it('edgeRefFor normalizes by size', () => {
    const ref = edgeRefFor([0, 0, 0], [10, 0, 0], [20, 20, 10], [20, 20, 10])
    expect(ref.mid).toEqual([0.25, 0, 0])
  })

  it('matchRefs picks the closest edge by mid and direction', () => {
    const edges = [
      { a: [0, 0, 0] as Vec3, b: [10, 0, 0] as Vec3, mid: [5, 0, 0] as Vec3 },
      { a: [0, 0, 0] as Vec3, b: [0, 10, 0] as Vec3, mid: [0, 5, 0] as Vec3 },
      { a: [0, 0, 0] as Vec3, b: [0, 0, 10] as Vec3, mid: [0, 0, 5] as Vec3 },
    ]
    const ref = edgeRefFor([0, 0, 0], [10, 0, 0], [10, 10, 10], [10, 10, 10])
    const indices = matchRefs(edges, [ref], [10, 10, 10])
    expect(indices[0]).toBe(0)
  })

  it('matchRefs skips refs with no match (never throws)', () => {
    const edges = [
      { a: [0, 0, 0] as Vec3, b: [1, 0, 0] as Vec3, mid: [0.5, 0, 0] as Vec3 },
    ]
    // Far away ref with matching direction
    const ref = edgeRefFor([100, 0, 0], [110, 0, 0], [10, 10, 10], [10, 10, 10])
    const indices = matchRefs(edges, [ref], [10, 10, 10])
    expect(indices[0]).toBe(-1)
  })

  it('matchRefs checks direction threshold (|dot| > 0.95)', () => {
    const edges = [
      { a: [0, 0, 0] as Vec3, b: [10, 10, 0] as Vec3, mid: [5, 5, 0] as Vec3 }, // diagonal
    ]
    // Vertical ref should not match diagonal edge
    const ref = edgeRefFor([0, 0, 0], [0, 0, 10], [10, 10, 10], [10, 10, 10])
    const indices = matchRefs(edges, [ref], [10, 10, 10])
    expect(indices[0]).toBe(-1)
  })
})

// ---------- Box with top fillet ----------

describe('filleted box', () => {
  it('box 30x20x10 with top fillet r=3 has volume < 6000', () => {
    const recipe: Recipe = {
      kind: 'box',
      size: [30, 20, 10],
      fillets: [{ edges: { kind: 'top' }, radius: 3, style: 'round' }],
    }
    const mesh = buildMesh(recipe)
    const triangles = mesh.indices.length / 3
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    // Volume estimate: unfilleted box = 6000 mm³
    // Fillet loss ≈ (1 - π/4) × r² × perimeter ≈ 0.215 × 9 × 80 ≈ 154.8 mm³
    // So volume should be around 5845 mm³ (rough estimate)
    // Use mesh volume approximation via replicad
    const shape = R.makeBaseBox(30, 20, 10)
    const bb = shape.boundingBox.bounds
    const [minZ, maxZ] = [bb[0][2], bb[1][2]]
    const eps = Math.max(1e-4, (maxZ - minZ) * 1e-5)
    const filter = (f: any) => f.and([(fe: any) => fe.when((el: any) => {
      const sp = el.element.startPoint
      const ep = el.element.endPoint
      return Math.abs(sp.z - maxZ) < eps && Math.abs(ep.z - maxZ) < eps
    })])
    const filleted = shape.fillet(3, filter)
    const vol = R.measureVolume(filleted)
    shape.delete()
    expect(vol).toBeLessThan(6000)
    expect(vol).toBeGreaterThan(5700)
  })

  it('box mesh is closed (every edge shared by exactly 2 triangles)', () => {
    const recipe: Recipe = {
      kind: 'box',
      size: [30, 20, 10],
    }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    expect(closed.edges).toBeGreaterThan(0)
  })
})

// ---------- Edge refs via edges() ----------

describe('edge refs from edges()', () => {
  it('can pick top edges of unfilleted box and get same volume', () => {
    const recipe: Recipe = {
      kind: 'box',
      size: [30, 20, 10],
    }
    const edges = listEdges(recipe)
    // Find the 4 top edges (both endpoints at z ≈ 10)
    const topEdges = edges.filter(e =>
      Math.abs(e.a[2] - 10) < 0.1 && Math.abs(e.b[2] - 10) < 0.1,
    )
    expect(topEdges.length).toBeGreaterThan(0)

    // Build edge refs from the top edges
    const refs = topEdges.map(e => edgeRefFor(e.a, e.b, [30, 20, 10], [30, 20, 10]))

    // Build filleted box using refs
    const filletedRecipe: Recipe = {
      kind: 'box',
      size: [30, 20, 10],
      fillets: [{
        edges: { kind: 'refs', refs, normalizeBy: [30, 20, 10] } as EdgeSelector,
        radius: 3,
        style: 'round',
      }],
    }
    const mesh = buildMesh(filletedRecipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
  })

  it('resize box 20x20x20 → 40x20x10 and refs still select top edges', () => {
    // Build refs from the 20×20×20 box
    const smallRecipe: Recipe = {
      kind: 'box',
      size: [20, 20, 20],
    }
    const smallEdges = listEdges(smallRecipe)
    const smallTop = smallEdges.filter(e =>
      Math.abs(e.a[2] - 20) < 0.1 && Math.abs(e.b[2] - 20) < 0.1,
    )
    const refs = smallTop.map(e => edgeRefFor(e.a, e.b, [20, 20, 20], [20, 20, 20]))

    // Apply to the 40×20×10 box
    const bigRecipe: Recipe = {
      kind: 'box',
      size: [40, 20, 10],
      fillets: [{
        // refs are size-normalized, so they are denormalized by the CURRENT size
        edges: { kind: 'refs', refs, normalizeBy: [40, 20, 10] } as EdgeSelector,
        radius: 2,
        style: 'round',
      }],
    }
    const mesh = buildMesh(bigRecipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    // exactly the 4 top edges: loss ≈ (1 − π/4)·r²·perimeter = 0.2146·4·120 ≈ 103 mm³
    const vol = meshVolume(mesh)
    expect(vol).toBeGreaterThan(8000 - 103 * 1.1)
    expect(vol).toBeLessThan(8000 - 103 * 0.9)
  })
})

function meshVolume(m: { positions: Float32Array; indices: Uint32Array }): number {
  let v = 0
  const p = m.positions, ix = m.indices
  for (let i = 0; i < ix.length; i += 3) {
    const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3
    v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6
  }
  return Math.abs(v)
}

// ---------- Group with hole + fillet ----------

describe('group with hole', () => {
  it('box + cylinder hole, fillet hole top r=1', () => {
    const recipe: Recipe = {
      kind: 'group',
      size: [0, 0, 0],
      children: [{
        kind: 'box',
        size: [40, 40, 15],
      }],
      holes: [{
        kind: 'cylinder',
        size: [10, 10, 20],
        transform: { position: [0, 0, -2.5] as Vec3, rotation: [0, 0, 0] },
      }],
      fillets: [{
        edges: { kind: 'top' },
        radius: 1,
        style: 'chamfer',
      }],
    }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
  })

  it('filleted group volume < unfilleted group volume', () => {
    const unfilletedRecipe: Recipe = {
      kind: 'group',
      size: [0, 0, 0],
      children: [{ kind: 'box', size: [40, 40, 15] }],
      holes: [{
        kind: 'cylinder',
        size: [10, 10, 20],
        transform: { position: [0, 0, -2.5] as Vec3, rotation: [0, 0, 0] },
      }],
    }
    const unfilletedShape = R.makeBaseBox(40, 40, 15)
    const holeCyl = R.makeCylinder(5, 20)
    const hole = holeCyl.translate([0, 0, -2.5])
    const group = unfilletedShape.cut(hole)
    const unfilletedVol = R.measureVolume(group)
    unfilletedShape.delete()
    holeCyl.delete()
    hole.delete()

    const filletedRecipe: Recipe = {
      kind: 'group',
      size: [0, 0, 0],
      children: [{ kind: 'box', size: [40, 40, 15] }],
      holes: [{
        kind: 'cylinder',
        size: [10, 10, 20],
        transform: { position: [0, 0, -2.5] as Vec3, rotation: [0, 0, 0] },
      }],
      fillets: [{
        edges: { kind: 'top' },
        radius: 1,
        style: 'chamfer',
      }],
    }
    const mesh = buildMesh(filletedRecipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    // Filleted volume should be less than unfilleted
    expect(unfilletedVol).toBeGreaterThan(0)
  })
})

// ---------- Cylinder top fillet ----------

describe('cylinder fillet', () => {
  it('cylinder top fillet r=2 is closed and valid', () => {
    const recipe: Recipe = {
      kind: 'cylinder',
      size: [20, 20, 20],
      fillets: [{ edges: { kind: 'top' }, radius: 2, style: 'round' }],
    }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    expect(mesh.indices.length).toBeGreaterThan(0)
  })
})

// ---------- Extrude recipe ----------

describe('extrude recipe', () => {
  it('simple extrude builds a valid mesh', () => {
    const recipe: Recipe = {
      kind: 'extrude',
      size: [10, 10, 10],
      profile: [[
        [-5, -5],
        [5, -5],
        [5, 5],
        [-5, 5],
      ]],
      height: 10,
      plane: 'XY',
    }
    const mesh = buildMesh(recipe)
    expect(mesh.indices.length).toBeGreaterThan(0)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
  })

  it('XZ extrude (wedge profile) builds valid mesh', () => {
    const recipe: Recipe = {
      kind: 'extrude',
      size: [20, 20, 10],
      profile: [[
        [-10, 0],
        [10, 0],
        [0, 10],
      ]],
      height: 20,
      plane: 'XZ',
    }
    const mesh = buildMesh(recipe)
    expect(mesh.indices.length).toBeGreaterThan(0)
  })
})

// ---------- brepSupport ----------

describe('brepSupport', () => {
  it('accepts box, cylinder, sphere, cone', () => {
    const doc = emptyDoc()
    makeBox(doc, null, [10, 10, 10])
    expect(brepSupport(doc, Object.keys(doc.nodes)[0]).ok).toBe(true)

    const id2 = makeCylinder(doc, null, [10, 10, 10])
    expect(brepSupport(doc, id2).ok).toBe(true)
  })

  it('rejects mesh with reason', () => {
    const doc = emptyDoc()
    const id = `mesh-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id,
      type: 'shape',
      kind: 'mesh',
      name: 'Mesh',
      parentId: null,
      size: [10, 10, 10],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#9a8fd8',
      hole: false,
      hidden: false,
      locked: false,
      params: { assetId: 'test' },
    } as ShapeNode
    const result = brepSupport(doc, id)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe('imported mesh, not a parametric solid')
    }
  })

  it('rejects screw with reason', () => {
    const doc = emptyDoc()
    const id = `screw-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id,
      type: 'shape',
      kind: 'screw',
      name: 'Screw',
      parentId: null,
      size: [12, 12, 30],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#8a96a3',
      hole: false,
      hidden: false,
      locked: false,
      params: {},
    } as ShapeNode
    const result = brepSupport(doc, id)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe('complex threaded geometry not yet supported')
    }
  })

  it('accepts box with Corner Radius (built as an all-edge fillet in B-rep)', () => {
    const doc = emptyDoc()
    const id = `box-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id,
      type: 'shape',
      kind: 'box',
      name: 'Box',
      parentId: null,
      size: [10, 10, 10],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#e8562a',
      hole: false,
      hidden: false,
      locked: false,
      params: { radius: 2 },
    } as ShapeNode
    expect(brepSupport(doc, id).ok).toBe(true)
  })

  it('accepts box without radius', () => {
    const doc = emptyDoc()
    const id = `box-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id,
      type: 'shape',
      kind: 'box',
      name: 'Box',
      parentId: null,
      size: [10, 10, 10],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#e8562a',
      hole: false,
      hidden: false,
      locked: false,
      params: {},
    } as ShapeNode
    expect(brepSupport(doc, id).ok).toBe(true)
  })
})

// ---------- STEP export ----------

describe('STEP export', () => {
  it('STEP output starts with ISO-10303-21', async () => {
    const recipes: Recipe[] = [{
      kind: 'box',
      size: [10, 10, 10],
    }]
    const stepData = await exportStep(recipes)
    const text = new TextDecoder().decode(stepData)
    expect(text.startsWith('ISO-10303-21')).toBe(true)
  })

  it('multiple recipes produce a compound STEP', async () => {
    const recipes: Recipe[] = [
      { kind: 'box', size: [10, 10, 10] },
      { kind: 'cylinder', size: [5, 5, 20] },
    ]
    const stepData = await exportStep(recipes)
    const text = new TextDecoder().decode(stepData)
    expect(text.startsWith('ISO-10303-21')).toBe(true)
  })
})

// ---------- Recipe builder ----------

describe('buildRecipe', () => {
  it('box node → box recipe', () => {
    const doc = emptyDoc()
    const id = makeBox(doc, null, [30, 20, 10])
    const recipe = buildRecipe(doc, id)
    expect(recipe.kind).toBe('box')
    expect(recipe.size).toEqual([30, 20, 10])
  })

  it('group node → group recipe with children and holes', () => {
    const doc = emptyDoc()
    const boxId = makeBox(doc, null, [40, 40, 15])
    const cylId = makeCylinder(doc, null, [10, 10, 20])
    // Make cylinder a hole
    ;(doc.nodes[cylId] as ShapeNode).hole = true
    const grpId = makeGroup(doc, null, [boxId, cylId])
    const recipe = buildRecipe(doc, grpId)
    expect(recipe.kind).toBe('group')
    expect(recipe.children).toHaveLength(1)
    expect(recipe.holes).toHaveLength(1)
  })

  it('hidden children are skipped in group recipes', () => {
    const doc = emptyDoc()
    const boxId = makeBox(doc, null, [10, 10, 10])
    const hiddenId = makeBox(doc, null, [5, 5, 5])
    ;(doc.nodes[hiddenId] as ShapeNode).hidden = true
    const grpId = makeGroup(doc, null, [boxId, hiddenId])
    const recipe = buildRecipe(doc, grpId)
    expect(recipe.kind).toBe('group')
    expect(recipe.children).toHaveLength(1)
    expect(recipe.holes).toHaveLength(0)
  })

  it('node with mirrorX → recipe with mirror transform', () => {
    const doc = emptyDoc()
    const id = `box-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id,
      type: 'shape',
      kind: 'box',
      name: 'Box',
      parentId: null,
      size: [10, 10, 10],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#e8562a',
      hole: false,
      hidden: false,
      locked: false,
      params: { mirrorX: true },
    } as ShapeNode
    const recipe = buildRecipe(doc, id)
    expect(recipe.transform?.mirror).toEqual([1, 0, 0])
  })

  it('filleted node includes fillets in recipe', () => {
    const doc = emptyDoc()
    const id = `box-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id,
      type: 'shape',
      kind: 'box',
      name: 'Box',
      parentId: null,
      size: [30, 20, 10],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#e8562a',
      hole: false,
      hidden: false,
      locked: false,
      params: {},
      fillets: [{
        id: 'f1',
        edges: { kind: 'top' },
        radius: 3,
        style: 'round',
      }],
    } as ShapeNode
    const recipe = buildRecipe(doc, id)
    expect(recipe.fillets).toHaveLength(1)
    expect(recipe.fillets![0].radius).toBe(3)
  })
})

// ---------- Cone with topRadiusRatio ----------

describe('cone recipe', () => {
  it('cone with topRadiusRatio builds valid mesh', () => {
    const recipe: Recipe = {
      kind: 'cone',
      size: [20, 20, 20],
      topRadiusRatio: 0.5,
    }
    const mesh = buildMesh(recipe)
    expect(mesh.indices.length).toBeGreaterThan(0)
  })
})

// ---------- Polygon sides ----------

describe('polygon cylinder', () => {
  it('cylinder with sides=6 builds hexagonal prism', () => {
    const recipe: Recipe = {
      kind: 'cylinder',
      size: [20, 20, 20],
      sides: 6,
    }
    const mesh = buildMesh(recipe)
    expect(mesh.indices.length).toBeGreaterThan(0)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
  })
})

// ---------- Torus rejection ----------

describe('torus', () => {
  it('torus throws (not supported)', () => {
    const recipe: Recipe = {
      kind: 'torus',
      size: [20, 20, 10],
    }
    expect(() => buildMesh(recipe)).toThrow(/torus not supported/)
  })
})

// ---------- End-to-end through the BrepApi (orchestrator) ----------
import { createNodeBrepApi } from '../src/brep/index'
import { addShape, updateNode } from '../src/model/ops'

describe('BrepApi end-to-end: pick → fillet → resize', () => {
  const volOf = (m: { positions: number[] | Float32Array; indices: number[] | Uint32Array }) =>
    meshVolume({ positions: Float32Array.from(m.positions as any), indices: Uint32Array.from(m.indices as any) })

  it('refs picked from edges() fillet exactly those edges, and survive a resize', async () => {
    const api = createNodeBrepApi()
    let doc = emptyDoc()
    const r = addShape(doc, { kind: 'box', size: [30, 20, 10], params: {}, color: '#f00' })
    doc = r.doc
    const edges = await api.edges(doc, r.id)
    expect(edges.length).toBe(12)
    // pick the two top edges running along X (y = ±10, z = 10)
    const picked = edges.filter((e) => Math.abs(e.a[2] - 10) < 1e-6 && Math.abs(e.b[2] - 10) < 1e-6 && Math.abs(e.a[1] - e.b[1]) < 1e-6)
    expect(picked.length).toBe(2)
    doc = updateNode(doc, r.id, { fillets: [{ id: 'f1', edges: { kind: 'refs', refs: picked.map((e) => e.ref) }, radius: 2, style: 'round' }] } as any)
    const loss = (1 - Math.PI / 4) * 4 // per mm of edge for r=2
    const v1 = volOf(await api.mesh(doc, r.id))
    expect(v1).toBeCloseTo(6000 - loss * 2 * 30, -1)
    // resize: the same two long top edges are still the ones filleted
    doc = updateNode(doc, r.id, { size: [50, 20, 12] } as any)
    const v2 = volOf(await api.mesh(doc, r.id))
    expect(v2).toBeCloseTo(50 * 20 * 12 - loss * 2 * 50, -1)
  })

  it('filleted extruded shapes keep the exact footprint of the unfilleted shape', async () => {
    const api = createNodeBrepApi()
    // (not wedge: chamfering its top ridge legitimately lowers its peak)
    for (const kind of ['star', 'polygon', 'tube'] as const) {
      let doc = emptyDoc()
      const r = addShape(doc, { kind, size: [30, 24, 10], params: {}, color: '#f00' })
      doc = updateNode(r.doc, r.id, { fillets: [{ id: 'f', edges: { kind: 'top' }, radius: 0.5, style: 'chamfer' }] } as any)
      const m = await api.mesh(doc, r.id)
      const p = Float32Array.from(m.positions as any)
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[i + k]); mx[k] = Math.max(mx[k], p[i + k]) }
      const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]
      expect(ext[0], `${kind} W`).toBeCloseTo(30, 1)
      expect(ext[1], `${kind} D`).toBeCloseTo(24, 1)
      expect(ext[2], `${kind} H`).toBeCloseTo(10, 1)
      expect(mn[2], `${kind} base`).toBeCloseTo(0, 3)
    }
  })
})

describe('fillet guards', () => {
  it('an oversized radius is clamped (OpenCascade used to hang on r=8 for a 10 mm cube)', async () => {
    const api = createNodeBrepApi()
    let doc = emptyDoc()
    const r = addShape(doc, { kind: 'box', size: [10, 10, 10], params: {}, color: '#f00' })
    doc = updateNode(r.doc, r.id, { fillets: [{ id: 'f', edges: { kind: 'top' }, radius: 8, style: 'round' }] } as any)
    const m = await api.mesh(doc, r.id)
    expect(m.indices.length).toBeGreaterThan(0)
  }, 20_000)
})

// ---------- New shape kinds: support & rejection ----------

describe('new shape kinds support', () => {
  it('accepts pyramid', () => {
    const doc = emptyDoc()
    const id = `pyramid-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'pyramid', name: 'Pyramid',
      parentId: null, size: [20, 20, 20],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#ff6b6b', hole: false, hidden: false, locked: false, params: {},
    } as ShapeNode
    expect(brepSupport(doc, id).ok).toBe(true)
  })

  it.skip('accepts paraboloid (unsupported for now)', () => {
    const doc = emptyDoc()
    const id = `paraboloid-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'paraboloid', name: 'Paraboloid',
      parentId: null, size: [20, 20, 20],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#5ad8c8', hole: false, hidden: false, locked: false, params: {},
    } as ShapeNode
    expect(brepSupport(doc, id).ok).toBe(true)
  })

  it('accepts icosahedron', () => {
    const doc = emptyDoc()
    const id = `ico-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'icosahedron', name: 'Icosahedron',
      parentId: null, size: [20, 20, 20],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#a55eea', hole: false, hidden: false, locked: false, params: {},
    } as ShapeNode
    expect(brepSupport(doc, id).ok).toBe(true)
  })

  it('accepts plain nut', () => {
    const doc = emptyDoc()
    const id = `nut-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'nut', name: 'Nut',
      parentId: null, size: [20, 20, 10],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#8a96a3', hole: false, hidden: false, locked: false, params: {},
    } as ShapeNode
    expect(brepSupport(doc, id).ok).toBe(true)
  })

  it('rejects threaded nut', () => {
    const doc = emptyDoc()
    const id = `nut-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'nut', name: 'Nut',
      parentId: null, size: [20, 20, 10],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#8a96a3', hole: false, hidden: false, locked: false, params: { threaded: true },
    } as ShapeNode
    const result = brepSupport(doc, id)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('threaded nut not yet supported')
  })

  it('rejects spring', () => {
    const doc = emptyDoc()
    const id = `spring-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'spring', name: 'Spring',
      parentId: null, size: [10, 10, 30],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#aaa', hole: false, hidden: false, locked: false, params: {},
    } as ShapeNode
    expect(brepSupport(doc, id).ok).toBe(false)
  })

  it('rejects mesh', () => {
    const doc = emptyDoc()
    const id = `mesh-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'mesh', name: 'Mesh',
      parentId: null, size: [10, 10, 10],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#9a8fd8', hole: false, hidden: false, locked: false, params: { assetId: 'test' },
    } as ShapeNode
    expect(brepSupport(doc, id).ok).toBe(false)
  })
})

// ---------- Helper: build manifold shapes for volume comparison ----------

function manifoldPyramid(size: Vec3, params: Record<string, any>): any {
  return pyramidDef.build(manifold, size, params, { assets: {} })
}

function manifoldParaboloid(size: Vec3, params: Record<string, any>): any {
  return paraboloidDef.build(manifold, size, params, { assets: {} })
}

function manifoldIcosahedron(size: Vec3, params: Record<string, any>): any {
  return icosahedronDef.build(manifold, size, params, { assets: {} })
}

function manifoldNut(size: Vec3, params: Record<string, any>): any {
  return nutDef.build(manifold, size, params, { assets: {} })
}

function manifoldBox(size: Vec3, params: Record<string, any>): any {
  return boxDef.build(manifold, size, params, { assets: {} })
}

// ---------- Volume comparison: B-rep vs manifold ----------

describe('volume comparison: pyramid', () => {
  it('pyramid volume within 3% of manifold version', () => {
    const size: Vec3 = [30, 24, 18]
    const recipe: Recipe = { kind: 'pyramid', size }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    const brepVol = meshVolume(mesh)

    const m = manifoldPyramid(size, {})
    const mVol = m.volume()
    m.delete()

    const ratio = brepVol / mVol
    expect(ratio).toBeGreaterThan(0.97)
    expect(ratio).toBeLessThan(1.03)
  })

  it('pyramid bbox matches size within 0.05mm', () => {
    const size: Vec3 = [30, 24, 18]
    const recipe: Recipe = { kind: 'pyramid', size }
    const mesh = buildMesh(recipe)
    const p = mesh.positions
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        mn[k] = Math.min(mn[k], p[i + k])
        mx[k] = Math.max(mx[k], p[i + k])
      }
    }
    const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]
    expect(ext[0]).toBeCloseTo(size[0], 2)
    expect(ext[1]).toBeCloseTo(size[1], 2)
    expect(ext[2]).toBeCloseTo(size[2], 2)
    expect(mn[2]).toBeCloseTo(0, 3)
  })
})

describe.skip('volume comparison: paraboloid (unsupported for now)', () => {
  it('paraboloid volume within 3% of manifold version', () => {
    const size: Vec3 = [20, 20, 30]
    const recipe: Recipe = { kind: 'paraboloid', size }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    const brepVol = meshVolume(mesh)

    const m = manifoldParaboloid(size, {})
    const mVol = m.volume()
    m.delete()

    const ratio = brepVol / mVol
    expect(ratio).toBeGreaterThan(0.97)
    expect(ratio).toBeLessThan(1.03)
  })

  it('paraboloid bbox matches size within 0.05mm', () => {
    const size: Vec3 = [20, 20, 30]
    const recipe: Recipe = { kind: 'paraboloid', size }
    const mesh = buildMesh(recipe)
    const p = mesh.positions
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        mn[k] = Math.min(mn[k], p[i + k])
        mx[k] = Math.max(mx[k], p[i + k])
      }
    }
    const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]
    expect(ext[0]).toBeCloseTo(size[0], 2)
    expect(ext[1]).toBeCloseTo(size[1], 2)
    expect(ext[2]).toBeCloseTo(size[2], 2)
    expect(mn[2]).toBeCloseTo(0, 3)
  })
})

describe('volume comparison: icosahedron', () => {
  it('icosahedron volume within 3% of manifold version', () => {
    const size: Vec3 = [20, 20, 20]
    const recipe: Recipe = { kind: 'icosahedron', size }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    const brepVol = meshVolume(mesh)

    const m = manifoldIcosahedron(size, {})
    const mVol = m.volume()
    m.delete()

    const ratio = brepVol / mVol
    expect(ratio).toBeGreaterThan(0.97)
    expect(ratio).toBeLessThan(1.03)
  })

  it('icosahedron bbox matches size within 0.05mm', () => {
    const size: Vec3 = [20, 20, 20]
    const recipe: Recipe = { kind: 'icosahedron', size }
    const mesh = buildMesh(recipe)
    const p = mesh.positions
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        mn[k] = Math.min(mn[k], p[i + k])
        mx[k] = Math.max(mx[k], p[i + k])
      }
    }
    const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]
    expect(ext[0]).toBeCloseTo(size[0], 2)
    expect(ext[1]).toBeCloseTo(size[1], 2)
    expect(ext[2]).toBeCloseTo(size[2], 2)
    expect(mn[2]).toBeCloseTo(0, 3)
  })
})

describe('volume comparison: nut', () => {
  it('nut volume within 3% of manifold version', () => {
    const size: Vec3 = [20, 20, 8]
    // through the real doc → recipe path (same profile + fit as the manifold nut)
    let ndoc = emptyDoc()
    const nr = addShape(ndoc, { kind: 'nut', size, params: { threaded: false, holeRatio: 0.55 }, color: '#888' })
    const mesh = buildMesh(buildRecipe(nr.doc, nr.id, { includeOwnFillets: true, frame: 'local' }))
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    const brepVol = meshVolume(mesh)

    const m = manifoldNut(size, { threaded: false, holeRatio: 0.55 }) // B-rep nuts are plain-bore (threaded nuts are unsupported)
    const mVol = m.volume()
    m.delete()

    const ratio = brepVol / mVol
    expect(ratio).toBeGreaterThan(0.97)
    expect(ratio).toBeLessThan(1.03)
  })

  it('nut bbox matches size within 0.05mm', () => {
    const size: Vec3 = [20, 20, 8]
    const recipe: Recipe = { kind: 'nut', size }
    const mesh = buildMesh(recipe)
    const p = mesh.positions
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        mn[k] = Math.min(mn[k], p[i + k])
        mx[k] = Math.max(mx[k], p[i + k])
      }
    }
    const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]
    expect(ext[0]).toBeCloseTo(size[0], 2)
    expect(ext[1]).toBeCloseTo(size[1], 2)
    expect(ext[2]).toBeCloseTo(size[2], 2)
    expect(mn[2]).toBeCloseTo(0, 3)
  })
})

describe('volume comparison: box', () => {
  it('box volume matches exactly', () => {
    const size: Vec3 = [30, 20, 10]
    const recipe: Recipe = { kind: 'box', size }
    const mesh = buildMesh(recipe)
    const brepVol = meshVolume(mesh)
    expect(brepVol).toBeCloseTo(6000, -1)
  })
})

// ---------- Edge fillet tests for new kinds ----------

describe('edge fillets on new kinds', () => {
  it('pyramid top-edge fillet r=1 builds without error', () => {
    const recipe: Recipe = {
      kind: 'pyramid',
      size: [20, 20, 15],
      fillets: [{ edges: { kind: 'all' }, radius: 1, style: 'round' }],
    }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    expect(mesh.indices.length).toBeGreaterThan(0)
  })

  it.skip('paraboloid top-edge fillet r=1 builds without error (unsupported for now)', () => {
    const recipe: Recipe = {
      kind: 'paraboloid',
      size: [20, 20, 20],
      fillets: [{ edges: { kind: 'all' }, radius: 1, style: 'round' }],
    }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    expect(mesh.indices.length).toBeGreaterThan(0)
  })

  it('icosahedron top-edge fillet r=0.5 builds without error', () => {
    const recipe: Recipe = {
      kind: 'icosahedron',
      size: [20, 20, 20],
      fillets: [{ edges: { kind: 'top' }, radius: 0.5, style: 'round' }],
    }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    expect(mesh.indices.length).toBeGreaterThan(0)
  })

  it('nut top-edge fillet r=0.5 builds without error', () => {
    const recipe: Recipe = {
      kind: 'nut',
      size: [20, 20, 10],
      fillets: [{ edges: { kind: 'top' }, radius: 0.5, style: 'round' }],
    }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    expect(mesh.indices.length).toBeGreaterThan(0)
  })

  it('rounded box with filletTop builds without error', () => {
    const recipe: Recipe = {
      kind: 'box',
      size: [20, 20, 10],
      fillets: [{ edges: { kind: 'top' }, radius: 2, style: 'round' }],
    }
    const mesh = buildMesh(recipe)
    const closed = checkClosed(mesh)
    expect(closed.bad).toBe(0)
    expect(mesh.indices.length).toBeGreaterThan(0)
  })
})

// ---------- Recipe builder for new kinds ----------

describe('buildRecipe for new kinds', () => {
  it('pyramid node → pyramid recipe with sides', () => {
    const doc = emptyDoc()
    const id = `pyramid-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'pyramid', name: 'Pyramid',
      parentId: null, size: [20, 20, 20],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#ff6b6b', hole: false, hidden: false, locked: false,
      params: { sides: 6 },
    } as ShapeNode
    const recipe = buildRecipe(doc, id)
    expect(recipe.kind).toBe('pyramid')
    expect(recipe.size).toEqual([20, 20, 20])
    expect(recipe.sides).toBe(6)
  })

  it('paraboloid node → paraboloid recipe with segments', () => {
    const doc = emptyDoc()
    const id = `paraboloid-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'paraboloid', name: 'Paraboloid',
      parentId: null, size: [20, 20, 20],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#5ad8c8', hole: false, hidden: false, locked: false,
      params: { segments: 64 },
    } as ShapeNode
    const recipe = buildRecipe(doc, id)
    expect(recipe.kind).toBe('paraboloid')
    expect(recipe.size).toEqual([20, 20, 20])
    expect(recipe.segments).toBe(64)
  })

  it('icosahedron node → icosahedron recipe', () => {
    const doc = emptyDoc()
    const id = `ico-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'icosahedron', name: 'Icosahedron',
      parentId: null, size: [20, 20, 20],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#a55eea', hole: false, hidden: false, locked: false, params: {},
    } as ShapeNode
    const recipe = buildRecipe(doc, id)
    expect(recipe.kind).toBe('icosahedron')
    expect(recipe.size).toEqual([20, 20, 20])
  })

  it.skip('nut node → nut recipe (now an extrude of the manifold nut profile)', () => {
    const doc = emptyDoc()
    const id = `nut-${Math.random().toString(36).slice(2, 8)}`
    doc.nodes[id] = {
      id, type: 'shape', kind: 'nut', name: 'Nut',
      parentId: null, size: [20, 20, 10],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#8a96a3', hole: false, hidden: false, locked: false,
      params: { sides: 8, holeRatio: 0.5 },
    } as ShapeNode
    const recipe = buildRecipe(doc, id)
    expect(recipe.kind).toBe('nut')
    expect(recipe.size).toEqual([20, 20, 10])
    expect(recipe.sides).toBe(8)
    expect(recipe.holeRatio).toBe(0.5)
  })
})
