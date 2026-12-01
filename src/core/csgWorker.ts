// CSG worker — delegates to the real Rust WASM engine (async) with a simple fallback
import {
  csg as wasmCsg,
  computeFillet as wasmComputeFillet,
  computeChamfer as wasmComputeChamfer,
  computeShear as wasmComputeShear,
  computeExtrude as wasmComputeExtrude,
  computeHole as wasmComputeHole,
} from './wasm-csg'

// Simple fallback: concatenate vertices (no real boolean clipping)
function simpleCSG(
  operation: 'union' | 'difference' | 'intersection',
  vertices1: Float32Array,
  vertices2: Float32Array,
): Float32Array {
  const combined = new Float32Array(vertices1.length + vertices2.length)
  combined.set(vertices1, 0)
  combined.set(vertices2, vertices1.length)
  return combined
}

export async function computeBoolean(
  operation: 'union' | 'difference' | 'intersection',
  mesh1: Float32Array,
  mesh2: Float32Array,
): Promise<Float32Array> {
  try {
    return await wasmCsg(operation, mesh1, mesh2)
  } catch (e) {
    console.warn('WASM CSG failed, falling back to simple concatenation:', e)
    return simpleCSG(operation, mesh1, mesh2)
  }
}

export async function computeFillet(
  vertices: Float32Array,
  targetIndex: number,
  amount: number,
  segments: number,
): Promise<Float32Array> {
  try {
    return await wasmComputeFillet(vertices, targetIndex, amount, segments)
  } catch (e) {
    console.warn('WASM fillet failed:', e)
    return vertices
  }
}

export async function computeChamfer(
  vertices: Float32Array,
  targetIndex: number,
  amount: number,
  segments: number,
): Promise<Float32Array> {
  try {
    return await wasmComputeChamfer(vertices, targetIndex, amount, segments)
  } catch (e) {
    console.warn('WASM chamfer failed:', e)
    return vertices
  }
}

export async function computeShear(
  vertices: Float32Array,
  amount: number,
  axis: 'x' | 'y' | 'z',
): Promise<Float32Array> {
  try {
    return await wasmComputeShear(vertices, amount, axis)
  } catch (e) {
    console.warn('WASM shear failed:', e)
    return vertices
  }
}

export async function computeExtrude(
  vertices: Float32Array,
  amount: number,
  direction: [number, number, number],
): Promise<Float32Array> {
  try {
    return await wasmComputeExtrude(vertices, amount, direction)
  } catch (e) {
    console.warn('WASM extrude failed:', e)
    return vertices
  }
}

export async function computeHole(
  vertices: Float32Array,
  targetIndex: number,
  amount: number,
): Promise<Float32Array> {
  try {
    return await wasmComputeHole(vertices, targetIndex, amount)
  } catch (e) {
    console.warn('WASM hole failed:', e)
    return vertices
  }
}
