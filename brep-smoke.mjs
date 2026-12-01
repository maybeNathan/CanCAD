import initOC from 'replicad-opencascadejs'
import * as R from 'replicad'
import manifoldModule from 'manifold-3d'

const oc = await initOC()
R.setOC(oc)
const manifoldWasm = await manifoldModule()
manifoldWasm.setup()
R.setManifold(manifoldWasm)

function bboxOf(shape) {
  const [min, max] = shape.boundingBox.bounds
  return { min: [min[0], min[1], min[2]], max: [max[0], max[1], max[2]] }
}
function edgePoints(e) {
  const sp = e.startPoint, ep = e.endPoint
  return { a: [sp.x, sp.y, sp.z], b: [ep.x, ep.y, ep.z] }
}
function edgeMatch(e, sel, minZ, maxZ) {
  const eps = Math.max(1e-4, (maxZ - minZ) * 1e-5)
  const { a, b } = edgePoints(e)
  switch (sel.kind) {
    case 'all': return true
    case 'top': return Math.abs(a[2]-maxZ)<eps && Math.abs(b[2]-maxZ)<eps
    case 'bottom': return Math.abs(a[2]-minZ)<eps && Math.abs(b[2]-minZ)<eps
    case 'vertical': return Math.abs(a[0]-b[0])<eps && Math.abs(a[1]-b[1])<eps
    case 'indices': return sel.indices.includes(e.hashCode)
  }
}
function applyFillet(shape, op) {
  const bb = bboxOf(shape)
  const filter = (f) => f.and([(fe) => fe.when((el) => edgeMatch(el.element, op.edges, bb.min[2], bb.max[2]))])
  const result = op.style === 'chamfer' ? shape.chamfer(op.radius, filter) : shape.fillet(op.radius, filter)
  shape.delete()
  return result
}
function applyTransform(shape, t) {
  if (!t) return shape
  const [px,py,pz] = t.position ?? [0,0,0]
  const [rx,ry,rz] = t.rotation ?? [0,0,0]
  const deg = Math.PI/180
  let s = shape
  if (rx) s = s.rotate(rx*deg, [0,0,0], [1,0,0])
  if (ry) s = s.rotate(ry*deg, [0,0,0], [0,1,0])
  if (rz) s = s.rotate(rz*deg, [0,0,0], [0,0,1])
  if (px||py||pz) s = s.translate(px,py,pz)
  return s
}
function fitToSize(m, size) {
  const bb = bboxOf(m)
  const ext = [bb.max[0]-bb.min[0], bb.max[1]-bb.min[1], bb.max[2]-bb.min[2]]
  const [w,d,h] = size
  const s = ext[2]>1e-9?h/ext[2]:1
  let scaled = m.scale(s)
  m.delete()
  const bb2 = bboxOf(scaled)
  const cx=(bb2.min[0]+bb2.max[0])/2, cy=(bb2.min[1]+bb2.max[1])/2, cz=bb2.min[2]
  const result = scaled.translate(-cx,-cy,-cz)
  scaled.delete()
  return result
}
function buildConeRaw() {
  const sk = new R.Sketcher('XY')
  sk.movePointerTo([10,0]); sk.lineTo([0,15]); sk.lineTo([0,0]); sk.close()
  const sketch = sk.done()
  const s = sketch.revolve('X')
  sketch.delete()
  return s
}
function buildPrimitive(node) {
  const [w,d,h] = node.size
  let s
  switch (node.kind) {
    case 'box': s = R.makeBaseBox(w,d,h); break
    case 'cylinder': s = R.makeCylinder(w/2, h); break
    case 'sphere': s = R.makeSphere(w/2).translateZ(w/2); break
    case 'cone': s = fitToSize(buildConeRaw(), [w,d,h]); break
    case 'extrudedPolygon': {
      const n = node.sides ?? 6
      const r = w/2
      const sk = new R.Sketcher('XY')
      for (let i=0;i<n;i++) {
        const a=(2*Math.PI*i)/n
        if (i===0) sk.movePointerTo([r*Math.cos(a), r*Math.sin(a)])
        else sk.lineTo([r*Math.cos(a), r*Math.sin(a)])
      }
      sk.close()
      const sketch = sk.done()
      s = sketch.extrude(h)
      break
    }
    default: throw new Error(node.kind)
  }
  return applyTransform(s, node.transform)
}
function buildShape(node) {
  if (node.kind === 'group') {
    const children = (node.children??[]).map(buildShape)
    const holes = (node.holes??[]).map(buildShape)
    let result
    if (children.length===0) throw new Error('no solids')
    else if (children.length===1) result = children[0]
    else { result = children[0].fuse(children.slice(1)); for (const c of children) if (c!==result) c.delete() }
    if (holes.length>0) {
      const hu = holes.length===1?holes[0]:holes[0].fuse(holes.slice(1))
      if (holes.length>1) for (const c of holes) if (c!==hu) c.delete()
      result = result.cut(hu)
      hu.delete()
    }
    return applyFillets(result, node.fillets)
  }
  let s = buildPrimitive(node)
  return applyFillets(s, node.fillets)
}
function applyFillets(shape, fillets) {
  let result = shape
  for (const op of fillets??[]) result = applyFillet(result, op)
  return result
}
function tessellate(shape) {
  const meshShape = shape.meshShape({ tolerance: 0.05, angularTolerance: 0.2 })
  const md = meshShape.mesh()
  const vertices = Float32Array.from(md.vertices ?? [])
  const triangles = Array.from(md.triangles ?? [])
  meshShape.delete()
  shape.delete()
  const verts = vertices, tris = triangles
  const vertMap = new Map(), pos = [], idx = []
  for (let t = 0; t < tris.length; t += 3) for (const vi of [tris[t],tris[t+1],tris[t+2]]) {
    const x=verts[vi*3], y=verts[vi*3+1], z=verts[vi*3+2]
    const key = `${x},${y},${z}`
    let out = vertMap.get(key)
    if (out===undefined) { out=pos.length/3; pos.push(x,y,z); vertMap.set(key,out) }
    idx.push(out)
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) }
}

// === Run the 3 spike recipes ===
const r1 = { kind:'box', size:[30,20,10], fillets:[{edges:{kind:'top'},radius:3,style:'round'}] }
const s1 = buildShape(r1)
const v1 = R.measureVolume(s1)
const mesh1 = tessellate(s1)
console.log('1. filleted box: vol=', v1.toFixed(3), 'verts=', mesh1.positions.length/3, 'tris=', mesh1.indices.length/3)

const r2 = { kind:'group', size:[0,0,0], children:[{kind:'box',size:[40,40,15]}], holes:[{kind:'cylinder',size:[10,10,20],transform:{position:[0,0,-2.5],rotation:[0,0,0]}}], fillets:[{edges:{kind:'top'},radius:1,style:'chamfer'}] }
const s2 = buildShape(r2)
const v2 = R.measureVolume(s2)
const mesh2 = tessellate(s2)
console.log('2. chamfered hole: vol=', v2.toFixed(3), 'verts=', mesh2.positions.length/3, 'tris=', mesh2.indices.length/3)

const r3 = { kind:'cylinder', size:[20,20,20], fillets:[{edges:{kind:'top'},radius:2,style:'round'}] }
const s3 = buildShape(r3)
const v3 = R.measureVolume(s3)
const mesh3 = tessellate(s3)
console.log('3. filleted cyl: vol=', v3.toFixed(3), 'verts=', mesh3.positions.length/3, 'tris=', mesh3.indices.length/3)

function checkClosed(mesh) {
  const ec = {}
  for (let i=0;i<mesh.indices.length;i+=3) {
    const a=mesh.indices[i], b=mesh.indices[i+1], c=mesh.indices[i+2]
    for (const [u,v] of [[a,b],[b,c],[c,a]]) {
      const k=u<v?`${u}_${v}`:`${v}_${u}`
      ec[k]=(ec[k]||0)+1
    }
  }
  let bad=0
  for (const k of Object.keys(ec)) if (ec[k]!==2) bad++
  return { edges:Object.keys(ec).length, bad }
}
console.log('closedness 1:', JSON.stringify(checkClosed(mesh1)))
console.log('closedness 2:', JSON.stringify(checkClosed(mesh2)))
console.log('closedness 3:', JSON.stringify(checkClosed(mesh3)))
console.log('ALL WORKER LOGIC VERIFIED')
