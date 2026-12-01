import { it, expect } from 'vitest'
import { createNodeBrepApi } from '../src/brep/index'
import { emptyDoc } from '../src/model/types'
import { addShape, groupNodes, updateNode } from '../src/model/ops'
import { initKernel } from '../src/geometry/kernel'
import initOC from 'replicad-opencascadejs'
import * as R from 'replicad'
import Module from 'manifold-3d'
it('group (box − cylinder hole): picked hole-rim edge chamfers (edges are in the group LOCAL frame)', async () => {
  const oc = await initOC(); const { initCore } = await import('../src/brep/core'); initCore(oc)
  const mf = await Module(); mf.setup(); (R as any).setManifold(mf); await initKernel()
  const api = createNodeBrepApi()
  let doc = emptyDoc()
  const a = addShape(doc, { kind: 'box', size: [40, 40, 15], params: {}, color: '#f00' }); doc = a.doc
  const b = addShape(doc, { kind: 'cylinder', size: [15, 15, 30], params: {}, color: '#0f0', hole: true, transform: { position: [0, 0, -5], rotation: [0, 0, 0] } }); doc = b.doc
  const g = groupNodes(doc, [a.id, b.id]); doc = g.doc
  console.log('support', JSON.stringify(api.supported(doc, g.id)))
  const edges = await api.edges(doc, g.id)
  console.log('edges', edges.length, JSON.stringify(edges.map((e) => e.mid.map((v) => +v.toFixed(1)))))
  const rim = edges.filter((e) => Math.abs(e.mid[2] - 20) < 0.1 && Math.hypot(e.mid[0], e.mid[1]) < 9)
  console.log('rim', rim.length, JSON.stringify(rim.map((e) => e.ref)))
  doc = updateNode(doc, g.id, { fillets: [{ id: 'f', edges: { kind: 'refs', refs: rim.map((e) => e.ref) }, radius: 1.5, style: 'chamfer' }] } as any)
  const m = await api.mesh(doc, g.id)
  console.log('tris', m.indices.length / 3)
  expect(m.indices.length).toBeGreaterThan(0)
}, 60000)
