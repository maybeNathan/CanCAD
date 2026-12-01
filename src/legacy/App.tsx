import React, { useState, useEffect, useRef, useCallback } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls'
import { DAG } from './core/dag'
import { UndoRedoManager, CreateNodeCommand, DeleteNodeCommand, UpdateNodeCommand } from './core/undoRedo'
import { ForgeNode } from './core/types'
import {
  computeBoolean,
  computeFillet,
  computeChamfer,
  computeShear,
  computeExtrude,
  computeHole,
} from './core/csgWorker'

// Solarized dark + orange accents
const THEME = {
  bg: '#002b36',        // base03 - app background
  panel: '#073642',     // base02 - left panel
  panelBorder: '#586e75', // base01
  text: '#839496',      // base0 - body text
  textMuted: '#586e75', // base01 - muted text
  accent: '#cb4b16',    // orange - accent
  accentHover: '#dc5b2a',
  selectedBg: '#cb4b16', // orange - selected item background
  selectedText: '#002b36', // base03 - text on selected
  unselected: '#657b83', // base00 - unselected object color
  gridLight: '#073642',  // base02
  gridDark: '#586e75',   // base01
  clearColor: 0x002b36,
  gridColor1: 0x073642,
  gridColor2: 0x586e75,
} as const

const PRIMITIVE_TYPES: Array<'box' | 'cylinder' | 'sphere' | 'cone' | 'torus'> = [
  'box', 'cylinder', 'sphere', 'cone', 'torus'
]

// Extract vertex positions from a Three.js mesh geometry as Float32Array, in world space
function meshToVertices(mesh: THREE.Mesh): Float32Array | null {
  const geo = mesh.geometry
  const pos = geo.attributes.position
  if (!pos) return null
  mesh.updateMatrixWorld()
  const count = pos.count
  const out = new Float32Array(count * 3)
  const v = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(mesh.matrixWorld)
    out[i * 3] = v.x
    out[i * 3 + 1] = v.y
    out[i * 3 + 2] = v.z
  }
  return out
}

// Create a Three.js mesh from raw vertex Float32Array (triples = triangles)
function verticesToMesh(vertices: Float32Array, name: string): THREE.Mesh {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
  geo.computeVertexNormals()
  const material = new THREE.MeshStandardMaterial({ color: 0x657b83 })
  const mesh = new THREE.Mesh(geo, material)
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.name = name
  return mesh
}

function App() {
  const [dag, setDag] = useState(() => new DAG())
  const [undoRedo] = useState(() => new UndoRedoManager())
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [booleanToolId, setBooleanToolId] = useState<string | null>(null)
  const [derivativeType, setDerivativeType] = useState<'fillet' | 'chamfer' | 'shear' | 'extrude' | 'hole' | null>(null)
  const [derivativeParams, setDerivativeParams] = useState({
    targetIndex: 0,
    amount: 0.2,
    segments: 8,
    axis: 'x' as 'x' | 'y' | 'z',
    direction: 'x' as 'x' | 'y' | 'z',
  })
  const [transformMode, setTransformMode] = useState<'translate' | 'rotate' | 'scale' | null>('translate')
  const [snapEnabled, setSnapEnabled] = useState(true)
  const [gridStep, setGridStep] = useState(0.5)
  const TRANSFORM_FIELDS: ('position' | 'rotation' | 'scale')[] = ['position', 'rotation', 'scale']
  const [error, setError] = useState<string | null>(null)

  // Auto-dismiss error banner after 5 seconds
  useEffect(() => {
    if (!error) return
    const t = window.setTimeout(() => setError(null), 5000)
    return () => window.clearTimeout(t)
  }, [error])

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const sceneRef = useRef<THREE.Scene | null>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)
  const transformControlsRef = useRef<TransformControls | null>(null)
  const meshMapRef = useRef<Map<string, THREE.Mesh>>(new Map())
  const meshDataRef = useRef<Map<string, Float32Array>>(new Map())

  // Build a new DAG by copying all current nodes, then applying a mutation
  const withDag = useCallback((mutate: (d: DAG) => void): DAG => {
    const newDag = new DAG()
    dag.getAllNodes().forEach(n => newDag.addNode(n))
    mutate(newDag)
    return newDag
  }, [dag])

  // Initialize scene
  useEffect(() => {
    try {
      const canvas = canvasRef.current!
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      renderer.setSize(w, h, false)
      renderer.setPixelRatio(window.devicePixelRatio)
      renderer.setClearColor(THEME.clearColor)
      renderer.shadowMap.enabled = true

      const scene = new THREE.Scene()

      const ambientLight = new THREE.AmbientLight(0xffffff, 0.6)
      scene.add(ambientLight)

      const light = new THREE.DirectionalLight(0xffffff, 0.8)
      light.position.set(5, 10, 7)
      light.castShadow = true
      scene.add(light)

      const camera = new THREE.PerspectiveCamera(75, canvas.clientWidth / canvas.clientHeight, 0.1, 1000)
      camera.position.set(8, 8, 8)

      const orbitControls = new OrbitControls(camera, canvas)
      orbitControls.enableDamping = true
      orbitControls.dampingFactor = 0.05

      const transformControls = new TransformControls(camera, canvas)
      transformControls.setSize(0.5)

      rendererRef.current = renderer
      sceneRef.current = scene
      cameraRef.current = camera
      controlsRef.current = orbitControls
      transformControlsRef.current = transformControls

      // Grid helper (Solarized)
      const gridHelper = new THREE.GridHelper(20, 40, THEME.gridColor1, THEME.gridColor2)
      gridHelper.position.y = 0
      scene.add(gridHelper)

      function animate() {
        requestAnimationFrame(animate)
        orbitControls.update()
        renderer.render(scene, camera)
      }
      animate()

      // Resize handler
      const onResize = () => {
        const w = canvas.clientWidth
        const h = canvas.clientHeight
        camera.aspect = w / h
        camera.updateProjectionMatrix()
        renderer.setSize(w, h, false)
      }
      window.addEventListener('resize', onResize)

      return () => {
        window.removeEventListener('resize', onResize)
        orbitControls.dispose()
        transformControls.dispose()
        renderer.dispose()
      }
    } catch (e) {
      console.error('Init error:', e)
      setError((e as Error).message)
    }
  }, [])

  // Render meshes from DAG
  useEffect(() => {
    try {
      const scene = sceneRef.current!
      const transformControls = transformControlsRef.current!
      if (!scene) return

      const nodes = dag.getAllNodes()

      // Remove meshes for nodes no longer in DAG
      meshMapRef.current.forEach((mesh, id) => {
        if (!nodes.some(n => n.id === id)) {
          scene.remove(mesh)
          meshMapRef.current.delete(id)
          meshDataRef.current.delete(id)
          mesh.geometry.dispose()
          ;(mesh.material as THREE.Material).dispose()
        }
      })

      // Add/update meshes for DAG nodes
      nodes.forEach((node) => {
        if (!node.visible) {
          const existing = meshMapRef.current.get(node.id)
          if (existing) {
            scene.remove(existing)
            meshMapRef.current.delete(node.id)
            meshDataRef.current.delete(node.id)
          }
          return
        }

        let existing = meshMapRef.current.get(node.id)
        if (!existing) {
          let geometry: any
          switch (node.type) {
            case 'box':
              geometry = new THREE.BoxGeometry(
                node.parameters.size?.[0] || 1,
                node.parameters.size?.[1] || 1,
                node.parameters.size?.[2] || 1
              )
              break
            case 'cylinder':
              geometry = new THREE.CylinderGeometry(
                node.parameters.size?.[0] || 1,
                node.parameters.size?.[0] || 1,
                node.parameters.size?.[1] || 2,
                32
              )
              break
            case 'sphere':
              geometry = new THREE.SphereGeometry(node.parameters.size?.[0] || 1, 32, 16)
              break
            case 'cone':
              geometry = new THREE.ConeGeometry(node.parameters.size?.[0] || 1, node.parameters.size?.[1] || 2, 32)
              break
            case 'torus':
              geometry = new THREE.TorusGeometry(node.parameters.size?.[0] || 1, node.parameters.size?.[1] || 0.5, 16, 100)
              break
            case 'boolean':
            case 'derivative': {
              // Use stored mesh data if available, fall back to box
              const data = meshDataRef.current.get(node.id)
              if (data) {
                const geo = new THREE.BufferGeometry()
                geo.setAttribute('position', new THREE.BufferAttribute(data, 3))
                geo.computeVertexNormals()
                geometry = geo
              } else {
                geometry = new THREE.BoxGeometry(1, 1, 1)
              }
              break
            }
            default:
              geometry = new THREE.BoxGeometry(1, 1, 1)
          }

          const isSelected = selectedNodeId === node.id
          const isTool = booleanToolId === node.id
          const material = new THREE.MeshStandardMaterial({
            color: isSelected ? 0xcb4b16 : isTool ? 0x2aa198 : 0x657b83,
            wireframe: isSelected,
          })
          existing = new THREE.Mesh(geometry, material)
          existing.castShadow = true
          existing.receiveShadow = true
          existing.name = node.id
          scene.add(existing)
          meshMapRef.current.set(node.id, existing)
        }

        // Update transform
        existing.position.set(...node.transform.position)
        existing.rotation.set(...node.transform.rotation)
        existing.scale.set(...node.transform.scale)

        // Update material for selection / tool state
        const isSelected = selectedNodeId === node.id
        const isTool = booleanToolId === node.id
        const material = existing.material as THREE.MeshStandardMaterial
        const targetHex = isSelected ? 0xcb4b16 : isTool ? 0x2aa198 : 0x657b83
        if (material.color.getHex() !== targetHex) {
          material.color.setHex(targetHex)
          material.wireframe = isSelected
          material.needsUpdate = true
        }
      })

      // Attach TransformControls to selected object
      const selectedMesh = selectedNodeId ? meshMapRef.current.get(selectedNodeId) : null
      if (selectedMesh && transformControls.object !== selectedMesh) {
        transformControls.attach(selectedMesh)
      } else if (!selectedMesh && transformControls.object) {
        transformControls.detach()
      }
    } catch (e) {
      console.error('Render error:', e)
      setError((e as Error).message)
    }
  }, [dag, selectedNodeId, booleanToolId, transformMode])

  // TransformControls change handler
  useEffect(() => {
    const transformControls = transformControlsRef.current
    if (!transformControls) return

    const handler = () => {
      const obj = transformControls.object
      if (!obj || !obj.name) return

      const node = dag.getNode(obj.name)
      if (!node) return

      const updated: ForgeNode = {
        ...node,
        transform: {
          position: [obj.position.x, obj.position.y, obj.position.z],
          rotation: [obj.rotation.x, obj.rotation.y, obj.rotation.z],
          scale: [obj.scale.x, obj.scale.y, obj.scale.z],
        },
      }

      const command = new UpdateNodeCommand(dag, obj.name, node, updated)
      undoRedo.execute(command)

      const newDag = new DAG()
      dag.getAllNodes().forEach(n => newDag.addNode(n))
      setDag(newDag)
    }
    transformControls.addEventListener('objectChange', handler)

    return () => {
      transformControls.removeEventListener('objectChange', handler)
    }
  }, [dag, undoRedo])

  // Add primitive
  const addPrimitive = useCallback(
    async (type: 'box' | 'cylinder' | 'sphere' | 'cone' | 'torus', size: [number, number, number]) => {
      try {
        const node: ForgeNode = {
          id: Math.random().toString(36).substr(2, 9),
          type,
          name: type,
          parent: null,
          children: [],
          parameters: { size },
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          visible: true,
          selected: false,
        }

        const command = new CreateNodeCommand(dag, node)
        undoRedo.execute(command)

        setDag(withDag(d => d.addNode(node)))
        setSelectedNodeId(node.id)

        // Cache initial vertex data for this primitive after render
        setTimeout(() => {
          const mesh = meshMapRef.current.get(node.id)
          if (mesh) {
            const vertices = meshToVertices(mesh)
            if (vertices) meshDataRef.current.set(node.id, vertices)
          }
        }, 0)
      } catch (e) {
        console.error('addPrimitive error:', e)
        setError((e as Error).message)
      }
    },
    [dag, undoRedo]
  )

  // Delete selected node
  const deleteSelected = useCallback(() => {
    if (!selectedNodeId) return
    const node = dag.getNode(selectedNodeId)
    if (!node) return

    const command = new DeleteNodeCommand(dag, node)
    undoRedo.execute(command)

    setDag(withDag(d => d.removeNode(selectedNodeId)))
    setSelectedNodeId(null)
    if (booleanToolId === selectedNodeId) setBooleanToolId(null)
  }, [dag, selectedNodeId, undoRedo, booleanToolId])

  // Select node
  const selectNode = useCallback((id: string | null) => {
    setSelectedNodeId(id)
    if (id && transformMode) {
      transformControlsRef.current?.setMode(transformMode)
    }
  }, [transformMode])

  // Apply grid snap to TransformControls
  useEffect(() => {
    const tc = transformControlsRef.current
    if (!tc) return
    tc.setTranslationSnap(snapEnabled ? gridStep : 0)
    tc.setRotationSnap(snapEnabled ? gridStep : 0)
    tc.setScaleSnap(snapEnabled ? gridStep : 0)
  }, [snapEnabled, gridStep])

  // Numeric transform input for the selected object
  const updateSelectedTransform = useCallback(
    (field: 'position' | 'rotation' | 'scale', axis: number, value: number) => {
      if (!selectedNodeId) return
      const node = dag.getNode(selectedNodeId)
      if (!node) return
      const arr = [...node.transform[field]] as number[]
      arr[axis] = value
      const updated: ForgeNode = {
        ...node,
        transform: { ...node.transform, [field]: arr as [number, number, number] },
      }
      const command = new UpdateNodeCommand(dag, selectedNodeId, node, updated)
      undoRedo.execute(command)
      setDag(withDag(d => d.addNode(updated)))
    },
    [dag, selectedNodeId, undoRedo, withDag]
  )

  // Duplicate the selected object with a small offset
  const duplicateSelected = useCallback(() => {
    if (!selectedNodeId) return
    const node = dag.getNode(selectedNodeId)
    if (!node) return
    const copy: ForgeNode = {
      ...node,
      id: Math.random().toString(36).substr(2, 9),
      transform: {
        ...node.transform,
        position: [
          node.transform.position[0] + 1,
          node.transform.position[1] + 1,
          node.transform.position[2],
        ],
      },
    }
    const command = new CreateNodeCommand(dag, copy)
    undoRedo.execute(command)
    setDag(withDag(d => d.addNode(copy)))
    setSelectedNodeId(copy.id)
  }, [dag, selectedNodeId, undoRedo, withDag])

  // Camera presets
  const setCameraPreset = useCallback((preset: 'iso' | 'top' | 'front' | 'side') => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    if (!camera || !controls) return
    const pos: [number, number, number] = preset === 'iso' ? [8, 8, 8] : preset === 'top' ? [0, 12, 1] : preset === 'front' ? [0, 0, 12] : [12, 0, 0]
    camera.position.set(...pos)
    controls.target.set(0, 0, 0)
    controls.update()
  }, [])

  // Raycast for object selection on canvas click
  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current!
      const camera = cameraRef.current!
      const scene = sceneRef.current!
      if (!canvas || !camera || !scene) return

      const rect = canvas.getBoundingClientRect()
      const x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      const y = -((e.clientY - rect.top) / rect.height) * 2 + 1

      const raycaster = new THREE.Raycaster()
      raycaster.setFromCamera(new THREE.Vector2(x, y), camera)

      const meshes = Array.from(meshMapRef.current.values())
      const intersects = raycaster.intersectObjects(meshes, true)
      if (intersects.length > 0) {
        const clickedMesh = intersects[0].object as THREE.Mesh
        selectNode(clickedMesh.name || null)
      } else {
        selectNode(null)
      }
    },
    [selectNode]
  )

  // Run boolean operation: selectedNodeId (target) op booleanToolId (tool)
  const runBoolean = useCallback(
    async (operation: 'union' | 'difference' | 'intersection') => {
      if (!selectedNodeId || !booleanToolId) {
        setError('Select a target object, set a boolean tool, then click Union/Difference/Intersection')
        return
      }
      if (selectedNodeId === booleanToolId) {
        setError('Target and tool must be different objects')
        return
      }

      const targetMesh = meshMapRef.current.get(selectedNodeId)
      const toolMesh = meshMapRef.current.get(booleanToolId)
      if (!targetMesh || !toolMesh) {
        setError('Missing mesh data')
        return
      }

      const v1 = meshToVertices(targetMesh)
      const v2 = meshToVertices(toolMesh)
      if (!v1 || !v2) {
        setError('Could not read vertex data')
        return
      }

      try {
        const result = await computeBoolean(operation, v1, v2)

        const newNode: ForgeNode = {
          id: Math.random().toString(36).substr(2, 9),
          type: 'boolean',
          name: `${operation}`,
          parent: null,
          children: [],
          parameters: { operation, target: selectedNodeId, tool: booleanToolId },
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          visible: true,
          selected: false,
        }

        const command = new CreateNodeCommand(dag, newNode)
        undoRedo.execute(command)

        setDag(withDag(d => d.addNode(newNode)))
        setSelectedNodeId(newNode.id)
        setBooleanToolId(null)

        // Cache result vertex data and create mesh immediately
        meshDataRef.current.set(newNode.id, result)
        const mesh = verticesToMesh(result, newNode.id)
        meshMapRef.current.set(newNode.id, mesh)
        const scene = sceneRef.current!
        if (scene) scene.add(mesh)
      } catch (e) {
        console.error('boolean error:', e)
        setError((e as Error).message)
      }
    },
    [dag, undoRedo, selectedNodeId, booleanToolId]
  )

  // Run derivative operation on the selected node
  const applyDerivative = useCallback(
    async () => {
      if (!selectedNodeId) {
        setError('Select an object first')
        return
      }
      if (!derivativeType) {
        setError('Choose a derivative type')
        return
      }

      const mesh = meshMapRef.current.get(selectedNodeId)
      if (!mesh) {
        setError('Missing mesh data')
        return
      }

      const vertices = meshToVertices(mesh)
      if (!vertices) {
        setError('Could not read vertex data')
        return
      }

      const { targetIndex, amount, segments, axis, direction } = derivativeParams

      try {
        let result: Float32Array
        switch (derivativeType) {
          case 'fillet':
            result = await computeFillet(vertices, targetIndex, amount, segments)
            break
          case 'chamfer':
            result = await computeChamfer(vertices, targetIndex, amount, segments)
            break
          case 'shear':
            result = await computeShear(vertices, amount, axis)
            break
          case 'extrude': {
            const dir: [number, number, number] = direction === 'x' ? [1, 0, 0] : direction === 'y' ? [0, 1, 0] : [0, 0, 1]
            result = await computeExtrude(vertices, amount, dir)
            break
          }
          case 'hole':
            result = await computeHole(vertices, targetIndex, amount)
            break
          default:
            return
        }

        const newNode: ForgeNode = {
          id: Math.random().toString(36).substr(2, 9),
          type: 'derivative',
          name: derivativeType,
          parent: null,
          children: [],
          parameters: { derivativeType, targetIndex, amount, segments, axis, direction, source: selectedNodeId },
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          visible: true,
          selected: false,
        }

        const command = new CreateNodeCommand(dag, newNode)
        undoRedo.execute(command)

        setDag(withDag(d => d.addNode(newNode)))
        setSelectedNodeId(newNode.id)

        // Cache result vertex data and create mesh immediately
        meshDataRef.current.set(newNode.id, result)
        const resultMesh = verticesToMesh(result, newNode.id)
        meshMapRef.current.set(newNode.id, resultMesh)
        const scene = sceneRef.current!
        if (scene) scene.add(resultMesh)
      } catch (e) {
        console.error('derivative error:', e)
        setError((e as Error).message)
      }
    },
    [dag, undoRedo, selectedNodeId, derivativeType, derivativeParams]
  )

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedNodeId(null)
        setBooleanToolId(null)
        setDerivativeType(null)
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSelected()
      } else if (e.ctrlKey && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        duplicateSelected()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deleteSelected, duplicateSelected])

  const btnStyle = (active: boolean) => ({
    flex: 1 as const,
    padding: '6px',
    background: active ? THEME.accent : THEME.panelBorder,
    color: active ? THEME.selectedText : '#fff',
    border: `1px solid ${THEME.accent}`,
    cursor: 'pointer' as const,
  })

  return (
    <div style={{ display: 'flex', height: '100vh', fontFamily: 'sans-serif', margin: 0, background: THEME.bg, color: THEME.text, overflow: 'hidden' }}>
      {error && (
        <div
          onClick={() => setError(null)}
          style={{
            position: 'absolute',
            top: 10,
            left: 10,
            color: '#dc322f',
            background: '#073642',
            padding: '10px',
            zIndex: 1000,
            border: `1px solid ${THEME.accent}`,
            cursor: 'pointer',
          }}
        >
          ERROR: {error}
        </div>
      )}

      {/* Left panel: Outliner + toolbar */}
      <div
        style={{
          width: '260px',
          minWidth: '260px',
          maxWidth: '260px',
          borderRight: `1px solid ${THEME.panelBorder}`,
          background: THEME.panel,
          color: THEME.text,
          padding: '8px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          overflow: 'hidden',
        }}
      >
        <h1 style={{ margin: 0, fontSize: '1.1rem', color: THEME.accent }}>BoolForge</h1>

        <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
          {PRIMITIVE_TYPES.map(type => (
            <button
              key={type}
              onClick={() => {
                let size: [number, number, number]
                switch (type) {
                  case 'box': size = [1, 1, 1]; break
                  case 'cylinder': size = [1, 2, 1]; break
                  case 'sphere': size = [1, 1, 1]; break
                  case 'cone': size = [1, 2, 1]; break
                  case 'torus': size = [1, 0.5, 1]; break
                }
                addPrimitive(type, size)
              }}
              style={btnStyle(false)}
            >
              +{type.charAt(0).toUpperCase() + type.slice(1)}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: '4px', marginBottom: '6px', flexWrap: 'wrap' }}>
          <button onClick={() => setCameraPreset('top')} style={btnStyle(false)}>Top</button>
          <button onClick={() => setCameraPreset('front')} style={btnStyle(false)}>Front</button>
          <button onClick={() => setCameraPreset('side')} style={btnStyle(false)}>Side</button>
          <button onClick={() => setCameraPreset('iso')} style={btnStyle(false)}>Iso</button>
        </div>

        <div style={{ display: 'flex', gap: '5px' }}>
          <button onClick={() => setTransformMode('translate')} style={btnStyle(transformMode === 'translate')}>Move</button>
          <button onClick={() => setTransformMode('rotate')} style={btnStyle(transformMode === 'rotate')}>Rotate</button>
          <button onClick={() => setTransformMode('scale')} style={btnStyle(transformMode === 'scale')}>Scale</button>
        </div>

        <div style={{ display: 'flex', gap: '4px', marginTop: '6px' }}>
          <button onClick={() => duplicateSelected()} style={btnStyle(false)}>Duplicate</button>
          <button onClick={() => deleteSelected()} style={{ ...btnStyle(false), background: '#dc322f' }}>Delete</button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px' }}>
          <label style={{ fontSize: '0.7rem', color: THEME.textMuted, whiteSpace: 'nowrap' }}>Grid snap</label>
          <input
            type="checkbox"
            checked={snapEnabled}
            onChange={e => setSnapEnabled(e.target.checked)}
            style={{ width: '14px', height: '14px', cursor: 'pointer' }}
          />
          <input
            type="number"
            value={gridStep}
            onChange={e => setGridStep(Math.max(0.01, parseFloat(e.target.value) || 0.5))}
            step="0.01"
            min="0.01"
            style={{ width: '52px', fontSize: '0.75rem', padding: '2px', background: THEME.bg, color: '#fff', border: `1px solid ${THEME.panelBorder}` }}
          />
        </div>

        <div style={{ borderTop: `1px solid ${THEME.panelBorder}`, paddingTop: '8px', marginTop: '8px' }}>
          <div style={{ fontSize: '0.75rem', color: THEME.textMuted, marginBottom: '4px' }}>Transform</div>
          {TRANSFORM_FIELDS.map(field => {
            const node = selectedNodeId ? dag.getNode(selectedNodeId) : null
            const vals = node ? node.transform[field] : [0, 0, 0]
            return (
              <div key={field} style={{ display: 'flex', gap: '4px', marginBottom: '2px', alignItems: 'center' }}>
                <label style={{ fontSize: '0.7rem', color: THEME.textMuted, width: '26px' }}>{field}</label>
                {['x', 'y', 'z'].map((axis, i) => (
                  <input
                    key={axis}
                    type="number"
                    value={vals[i]}
                    onBlur={e => updateSelectedTransform(field, i, parseFloat((e.target as HTMLInputElement).value) || 0)}
                    onKeyDown={e => { if (e.key === 'Enter') updateSelectedTransform(field, i, parseFloat((e.target as HTMLInputElement).value) || 0) }}
                    style={{ width: '42px', fontSize: '0.75rem', padding: '2px', background: THEME.bg, color: '#fff', border: `1px solid ${THEME.panelBorder}` }}
                  />
                ))}
              </div>
            )
          })}
        </div>

        {/* Boolean tools */}
        <div style={{ borderTop: `1px solid ${THEME.panelBorder}`, paddingTop: '8px', gap: '6px', display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: '0.75rem', color: THEME.textMuted, marginBottom: '4px' }}>Booleans</div>
          <button
            onClick={() => {
              if (selectedNodeId) {
                setBooleanToolId(selectedNodeId)
                setSelectedNodeId(null)
              }
            }}
            style={{
              flex: 1 as const,
              padding: '5px',
              background: booleanToolId ? THEME.accent : THEME.panelBorder,
              color: booleanToolId ? THEME.selectedText : '#fff',
              border: `1px solid ${THEME.accent}`,
              cursor: 'pointer',
              fontSize: '0.8rem',
            }}
          >
            {booleanToolId ? 'Clear tool' : 'Set as boolean tool'}
          </button>
          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
            <button
              onClick={() => runBoolean('union')}
              style={{
                flex: 1 as const,
                padding: '5px',
                background: THEME.panelBorder,
                color: '#fff',
                border: `1px solid ${THEME.accent}`,
                cursor: 'pointer',
                fontSize: '0.8rem',
              }}
            >
              ∪ Union
            </button>
            <button
              onClick={() => runBoolean('difference')}
              style={{
                flex: 1 as const,
                padding: '5px',
                background: THEME.panelBorder,
                color: '#fff',
                border: `1px solid ${THEME.accent}`,
                cursor: 'pointer',
                fontSize: '0.8rem',
              }}
            >
              − Difference
            </button>
            <button
              onClick={() => runBoolean('intersection')}
              style={{
                flex: 1 as const,
                padding: '5px',
                background: THEME.panelBorder,
                color: '#fff',
                border: `1px solid ${THEME.accent}`,
                cursor: 'pointer',
                fontSize: '0.8rem',
              }}
            >
              ∩ Intersection
            </button>
          </div>
          {booleanToolId && (
            <div style={{ fontSize: '0.7rem', color: '#2aa198', marginTop: '4px' }}>
              Tool: {dag.getNode(booleanToolId)?.name || booleanToolId.slice(0, 6)}
            </div>
          )}
        </div>

        {/* Derivative tools */}
        <div style={{ borderTop: `1px solid ${THEME.panelBorder}`, paddingTop: '8px', gap: '6px', display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: '0.75rem', color: THEME.textMuted, marginBottom: '4px' }}>Derivatives</div>
          <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap', marginBottom: '6px' }}>
          {(['fillet', 'chamfer', 'shear', 'extrude', 'hole'] as const).map(dt => (
              <button
                key={dt}
                onClick={() => setDerivativeType(dt)}
                style={{
                  flex: 1 as const,
                  padding: '4px',
                  background: derivativeType === dt ? THEME.accent : THEME.panelBorder,
                  color: derivativeType === dt ? THEME.selectedText : '#fff',
                  border: `1px solid ${THEME.accent}`,
                  cursor: 'pointer',
                  fontSize: '0.75rem',
                }}
              >
                {dt.charAt(0).toUpperCase() + dt.slice(1)}
              </button>
            ))}
          </div>
          {derivativeType && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type="number"
                  placeholder="target idx"
                  value={derivativeParams.targetIndex}
                  onChange={e => setDerivativeParams({ ...derivativeParams, targetIndex: parseInt(e.target.value) || 0 })}
                  style={{ flex: 1, padding: '4px', background: '#002b36', color: '#fff', border: `1px solid ${THEME.panelBorder}`, fontSize: '0.75rem' }}
                />
                <input
                  type="number"
                  step="0.1"
                  placeholder="amount"
                  value={derivativeParams.amount}
                  onChange={e => setDerivativeParams({ ...derivativeParams, amount: parseFloat(e.target.value) || 0 })}
                  style={{ flex: 1, padding: '4px', background: '#002b36', color: '#fff', border: `1px solid ${THEME.panelBorder}`, fontSize: '0.75rem' }}
                />
              </div>
              {derivativeType === 'fillet' || derivativeType === 'chamfer' ? (
                <input
                  type="number"
                  placeholder="segments"
                  value={derivativeParams.segments}
                  onChange={e => setDerivativeParams({ ...derivativeParams, segments: parseInt(e.target.value) || 8 })}
                  style={{ padding: '4px', background: '#002b36', color: '#fff', border: `1px solid ${THEME.panelBorder}`, fontSize: '0.75rem' }}
                />
              ) : derivativeType === 'shear' || derivativeType === 'extrude' ? (
                <div style={{ display: 'flex', gap: '4px' }}>
                  {(['x', 'y', 'z'] as const).map(ax => (
                    <button
                      key={ax}
                      onClick={() => setDerivativeParams({ ...derivativeParams, axis: ax, direction: ax })}
                      style={{
                        padding: '4px',
                        background: derivativeParams.axis === ax ? THEME.accent : THEME.panelBorder,
                        color: derivativeParams.axis === ax ? THEME.selectedText : '#fff',
                        border: `1px solid ${THEME.accent}`,
                        cursor: 'pointer',
                        fontSize: '0.75rem',
                      }}
                    >
                      {ax.toUpperCase()}
                    </button>
                  ))}
                </div>
              ) : null}
              <button
                onClick={applyDerivative}
                style={{
                  padding: '5px',
                  background: THEME.accent,
                  color: THEME.selectedText,
                  border: `1px solid ${THEME.accent}`,
                  cursor: 'pointer',
                  fontSize: '0.8rem',
                }}
              >
                Apply {derivativeType.charAt(0).toUpperCase() + derivativeType.slice(1)}
              </button>
            </div>
          )}
          {derivativeType && (
            <div style={{ fontSize: '0.7rem', color: '#2aa198', marginTop: '4px' }}>
              Source: {dag.getNode(selectedNodeId || '')?.name || (selectedNodeId || 'none').slice(0, 6)}
            </div>
          )}
        </div>
          <div style={{ fontSize: '0.8rem', marginBottom: '5px', color: THEME.textMuted }}>Objects ({dag.getAllNodes().length})</div>
          {dag.getAllNodes().map(node => {
            const isSelected = selectedNodeId === node.id
            const isTool = booleanToolId === node.id
            const isDerivative = node.type === 'derivative'
            return (
              <div
                key={node.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '6px',
                  background: isSelected ? THEME.accent : isTool ? '#2aa198' : isDerivative ? '#d33682' : THEME.panelBorder,
                  color: isSelected || isTool || isDerivative ? THEME.selectedText : THEME.text,
                  cursor: 'pointer',
                  border: `1px solid ${THEME.accent}`,
                  marginBottom: '4px',
                  fontSize: '0.85rem',
                }}
                onClick={() => selectNode(node.id)}
                onDoubleClick={deleteSelected}
              >
                <span>{node.type}</span>
                <span style={{ flex: 1 }}>{node.name}</span>
                <span style={{ fontSize: '0.7rem', color: THEME.textMuted }}>{node.id.slice(0, 6)}</span>
              </div>
            )
          })}
          <div style={{ marginTop: '10px', color: THEME.textMuted, fontSize: '0.8rem' }}>
            Undo: {undoRedo.canUndo() ? '✓' : '✗'} | Redo: {undoRedo.canRedo() ? '✓' : '✗'}<br />
            Selected: {selectedNodeId || 'none'}<br />
            Tool: {booleanToolId || 'none'}<br />
            Derivative: {derivativeType || 'none'}<br />
            Click object to select · Double-click to delete
          </div>
        </div>

      {/* Main 3D view */}
      <div style={{ flex: 1, position: 'relative', background: THEME.bg, overflow: 'hidden' }}>
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: '100%', display: 'block' }}
          onClick={handleCanvasClick}
        />
      </div>
    </div>
  )
}

export default App
