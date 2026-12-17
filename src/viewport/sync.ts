// CanCAD viewport — keeps THREE meshes in sync with the zustand store.
// One Mesh per visible TOP-LEVEL node (rootOrder, !hidden). Geometry comes from
// evaluateWorld(doc, id) → toBufferGeometry, cached by a content hash of the
// node subtree so only changed nodes rebuild.
import * as THREE from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial'
import { useStore } from '../model/store'
import { evaluateWorld, worldBBox, subtreeHasShell } from '../geometry/evaluate'
import { useShellStore } from '../geometry/shellStore'
import { useBrepStore } from '../geometry/brepStore'
import { toBufferGeometry } from '../geometry/kernel'
import { THEME, type ViewportScene } from './scene'
import type { Doc, DocNode } from '../model/types'

// Content hash of a node subtree (JSON of the node; for groups, recursive
// hashes of its children — same idea as evaluate.ts).
function nodeHash(node: DocNode, doc: Doc): string {
  if (node.type === 'shape') return JSON.stringify(node)
  const childHashes = node.children
    .map((cid) => (doc.nodes[cid] ? nodeHash(doc.nodes[cid], doc) : null))
    .filter((h): h is string => h !== null)
  return JSON.stringify({
    type: node.type,
    transform: node.transform,
    name: node.name,
    color: node.color,
    hole: node.hole,
    hidden: node.hidden,
    fillets: node.fillets,
    shell: node.shell,
    blend: node.blend,
    children: childHashes,
  })
}

// Does any node in this subtree carry B-rep fillets? (its mesh then also depends on brepStore.version)
function subtreeHasFillets(node: DocNode, doc: Doc): boolean {
  if (node.fillets?.length) return true
  return node.type === 'group' && node.children.some((c) => !!doc.nodes[c] && subtreeHasFillets(doc.nodes[c], doc))
}

interface Entry {
  mesh: THREE.Mesh
  hash: string
  holeEdges: THREE.LineSegments | null // hole outline (non-interactive)
  selEdges: LineSegments2 | null // selection outline (2 px, non-interactive)
}

// Shared 2 px selection-outline material (LineMaterial resolves resolution per render).
const selectionLineMat = new LineMaterial({
  color: new THREE.Color(THEME.selection),
  linewidth: 2, // pixels (worldUnits false)
  transparent: true,
  opacity: 0.95,
})

export interface ViewportSync {
  dispose(): void
  /**
   * Render node meshes double-sided (so section cuts show a shaded interior —
   * v1 has no cap geometry, the backfaces stand in for the cut surface) or
   * front-sided (the normal, cheaper, look). Existing node meshes are updated
   * and every material created afterwards matches until called again.
   */
  setDoubleSided(v: boolean): void
}

function disposeObject(obj: THREE.Object3D): void {
  const o = obj as THREE.Mesh
  if (o.geometry) o.geometry.dispose()
  if (o.material) {
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    mats.forEach((m) => m.dispose())
  }
}

export function createSync(scene: ViewportScene): ViewportSync {
  const { objectsRoot, overlayRoot } = scene
  const entries = new Map<string, Entry>()
  let selectionBoxLines: THREE.LineSegments | null = null
  let disposed = false
  // DoubleSide only while the section view is on (see setDoubleSided): a
  // two-sided pass doubles fragment work and changes the look of every solid.
  let doubleSided = false

  const materialSide = (): THREE.Side => (doubleSided ? THREE.DoubleSide : THREE.FrontSide)

  const makeMaterial = (node: DocNode): THREE.MeshStandardMaterial => {
    if (node.hole) {
      return new THREE.MeshStandardMaterial({
        color: new THREE.Color(THEME.holeColor),
        roughness: 0.55,
        metalness: 0.05,
        flatShading: true,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
        // DoubleSide while sectioning so cuts show a shaded interior (v1 has
        // no cap geometry; the backfaces stand in for the cut surface).
        side: materialSide(),
      })
    }
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(node.color),
      roughness: 0.55,
      metalness: 0.05,
      flatShading: true,
      // DoubleSide while sectioning so cuts show a shaded interior (v1 has
      // no cap geometry; the backfaces stand in for the cut surface).
      side: materialSide(),
    })
  }

  // Flip the culling mode of every live node mesh in place. `needsUpdate` is
  // required — `side` feeds the shader program, not a uniform.
  const setDoubleSided = (v: boolean): void => {
    if (disposed || v === doubleSided) return
    doubleSided = v
    const side = materialSide()
    for (const entry of entries.values()) {
      const mats = Array.isArray(entry.mesh.material) ? entry.mesh.material : [entry.mesh.material]
      for (const m of mats) {
        m.side = side
        m.needsUpdate = true
      }
    }
    scene.requestRender()
  }

  const makeLines = (
    geometry: THREE.BufferGeometry,
    color: string,
    dashed = false,
  ): THREE.LineSegments => {
    const eg = new THREE.EdgesGeometry(geometry, 20)
    const material = dashed
      ? new THREE.LineDashedMaterial({
          color: new THREE.Color(color),
          dashSize: 1.5,
          gapSize: 1,
          transparent: true,
          opacity: 0.7,
        })
      : new THREE.LineBasicMaterial({ color: new THREE.Color(color) })
    const lines = new THREE.LineSegments(eg, material)
    lines.raycast = () => {} // overlays never intercept picking
    lines.computeLineDistances()
    return lines
  }

  // Tinkercad-like selection outline: crisp #1e88ff edges at ~2 px (LineSegments2),
  // no emissive tint — the mesh keeps its true color.
  const makeSelectionLines = (geometry: THREE.BufferGeometry): LineSegments2 => {
    const eg = new THREE.EdgesGeometry(geometry, 20)
    const positions: number[] = []
    const posAttr = eg.getAttribute('position')
    for (let i = 0; i < posAttr.count; i++) {
      positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i))
    }
    eg.dispose()
    const lines = new LineSegments2(
      new LineSegmentsGeometry().setPositions(positions),
      selectionLineMat,
    )
    lines.raycast = () => {} // overlay never intercepts picking
    lines.renderOrder = 10
    return lines
  }

  const disposeEntry = (entry: Entry): void => {
    objectsRoot.remove(entry.mesh)
    disposeObject(entry.mesh)
    if (entry.holeEdges) {
      objectsRoot.remove(entry.holeEdges)
      disposeObject(entry.holeEdges)
    }
    if (entry.selEdges) {
      objectsRoot.remove(entry.selEdges)
      disposeObject(entry.selEdges)
    }
  }

  const updateSelectionBox = (): void => {
    if (selectionBoxLines) {
      overlayRoot.remove(selectionBoxLines)
      disposeObject(selectionBoxLines)
      selectionBoxLines = null
    }
    const state = useStore.getState()
    if (state.selection.length === 0) return
    const doc = state.doc
    const box = new THREE.Box3()
    let any = false
    for (const id of state.selection) {
      if (!doc.nodes[id]) continue
      try {
        const bb = worldBBox(doc, id)
        box.expandByPoint(new THREE.Vector3(bb.min[0], bb.min[1], bb.min[2]))
        box.expandByPoint(new THREE.Vector3(bb.max[0], bb.max[1], bb.max[2]))
        any = true
      } catch (err) {
        console.error(`selection bbox failed for ${id}`, err)
      }
    }
    if (!any || box.isEmpty()) return
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    const geo = new THREE.BoxGeometry(size.x, size.y, size.z)
    const edges = new THREE.EdgesGeometry(geo)
    geo.dispose()
    const lines = new THREE.LineSegments(
      edges,
      new THREE.LineDashedMaterial({
        color: new THREE.Color(THEME.selection),
        dashSize: 1.5,
        gapSize: 1,
        transparent: true,
        opacity: 0.65,
      }),
    )
    lines.raycast = () => {}
    lines.computeLineDistances()
    lines.position.copy(center)
    overlayRoot.add(lines)
    selectionBoxLines = lines
  }

  const sync = (): void => {
    if (disposed) return
    const state = useStore.getState()
    const doc = state.doc
    const selected = new Set(state.selection)

    // Workplane tracks doc settings.
    scene.setWorkplane(doc.settings.workplaneSize)

    // Drop meshes for removed / hidden nodes.
    const liveIds = new Set(
      doc.rootOrder.filter((id) => {
        const n = doc.nodes[id]
        return n && !n.hidden
      }),
    )
    for (const [id, entry] of entries) {
      if (!liveIds.has(id)) {
        disposeEntry(entry)
        entries.delete(id)
      }
    }

    // Build or update a mesh per live node.
    for (const id of doc.rootOrder) {
      const node = doc.nodes[id]
      if (!node || node.hidden) continue

      // Subtrees with fillets also depend on the async B-rep result (version bumps when it lands).
      const baseHash = nodeHash(node, doc)
      let hash = subtreeHasFillets(node, doc) ? `${baseHash}|brep:${useBrepStore.getState().version}` : baseHash
      if (subtreeHasShell(node, doc)) hash += `|shell:${useShellStore.getState().version}`
      const existing = entries.get(id)
      const isSelected = selected.has(id)
      const hasOutline = existing?.selEdges != null

      // Cached entry: geometry unchanged, but selection may have changed
      // (this runs on every store update, not only on geometry changes).
      if (existing && existing.hash === hash) {
        if (isSelected && !hasOutline) {
          const lines = makeSelectionLines(existing.mesh.geometry)
          lines.userData.nodeId = id
          objectsRoot.add(lines)
          existing.selEdges = lines
        } else if (!isSelected && hasOutline) {
          objectsRoot.remove(existing.selEdges)
          disposeObject(existing.selEdges)
          existing.selEdges = null
        }
        continue
      }

      let geometry: THREE.BufferGeometry
      try {
        const world = evaluateWorld(doc, id) // fresh wasm object: we own it
        try { geometry = toBufferGeometry(world) } finally { world.delete() }
        geometry.computeBoundingSphere() // required for raycasting
      } catch (err) {
        console.error(`evaluate failed for ${id}`, err)
        continue
      }

      if (existing) {
        // Replace geometry + material; dispose the old ones (including any
        // outline, which is rebuilt below if the node is still selected).
        objectsRoot.remove(existing.mesh)
        disposeObject(existing.mesh)
        if (existing.holeEdges) {
          objectsRoot.remove(existing.holeEdges)
          disposeObject(existing.holeEdges)
        }
        if (existing.selEdges) {
          objectsRoot.remove(existing.selEdges)
          disposeObject(existing.selEdges)
        }
      }

      const mesh = new THREE.Mesh(geometry, makeMaterial(node))
      mesh.userData.nodeId = id
      objectsRoot.add(mesh)
      mesh.updateMatrixWorld(true) // ensure world matrix is current for raycasting

      const holeEdges = node.hole ? makeLines(geometry, THEME.holeEdge) : null
      if (holeEdges) {
        holeEdges.userData.nodeId = id
        objectsRoot.add(holeEdges)
      }

      const selEdges = isSelected ? makeSelectionLines(geometry) : null
      if (selEdges) {
        selEdges.userData.nodeId = id
        objectsRoot.add(selEdges)
      }

      entries.set(id, { mesh, hash, holeEdges, selEdges })
    }

    updateSelectionBox()
    scene.requestRender()
  }

  // LineMaterial needs the drawing-buffer resolution to compute pixel-width
  // lines; without it the shader degenerates into a fullscreen quad.
  const updateLineResolution = (): void => {
    selectionLineMat.resolution.set(scene.renderer.domElement.width, scene.renderer.domElement.height)
  }
  scene.onRenderNeeded(updateLineResolution)
  updateLineResolution()

  const unsub = useStore.subscribe(sync)
  // B-rep fillet results arrive asynchronously: re-sync (same rebuild path as
  // doc changes) whenever a worker mesh resolves and bumps the version.
  const unsubBrep = useBrepStore.subscribe((state, prev) => {
    if (state.version !== prev.version) sync()
  })
  // Shell worker results likewise.
  const unsubShell = useShellStore.subscribe((state, prev) => {
    if (state.version !== prev.version) sync()
  })
  sync()

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    unsub()
    unsubBrep()
    unsubShell()
    for (const entry of entries.values()) disposeEntry(entry)
    entries.clear()
    if (selectionBoxLines) {
      overlayRoot.remove(selectionBoxLines)
      disposeObject(selectionBoxLines)
      selectionBoxLines = null
    }
  }

  return { dispose, setDoubleSided }
}
