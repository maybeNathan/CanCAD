// wasm-bindgen glue for Rust CSG engine
// Generated from rust-csg/src/lib.rs via wasm-bindgen CLI.
// The .js glue and .wasm binary live in src/core/ and are copied to public/ at build time.

// Import the generated glue (default export is the async init function)
import init, {
  csg as rustCsg,
  compute_fillet as rustComputeFillet,
  compute_chamfer as rustComputeChamfer,
  compute_shear as rustComputeShear,
  compute_extrude as rustComputeExtrude,
  compute_hole as rustComputeHole,
} from './rust_csg.glue.js'

// Singleton WASM engine instance
let wasmReady: Promise<void> | null = null

async function ensureWasm(): Promise<void> {
  if (!wasmReady) {
    wasmReady = (async () => {
      await init('./rust_csg_bg.wasm')
    })()
  }
  return wasmReady
}

// Operation codes match the Rust csg() function:
// 0 = union, 1 = difference, 2 = intersection
const OP_CODE = {
  union: 0,
  difference: 1,
  intersection: 2,
} as const

// Convert Float32Array -> Float64Array for WASM (Rust uses f64)
function f32ToF64(arr: Float32Array): Float64Array {
  const out = new Float64Array(arr.length)
  for (let i = 0; i < arr.length; i++) {
    out[i] = arr[i]
  }
  return out
}

function f64ToF32(arr: Float64Array): Float32Array {
  const out = new Float32Array(arr.length)
  for (let i = 0; i < arr.length; i++) {
    out[i] = arr[i]
  }
  return out
}

export async function csg(
  operation: 'union' | 'difference' | 'intersection',
  vertices1: Float32Array,
  vertices2: Float32Array,
): Promise<Float32Array> {
  await ensureWasm()
  const v1 = f32ToF64(vertices1)
  const v2 = f32ToF64(vertices2)
  const result = rustCsg(OP_CODE[operation], v1, v2)
  return f64ToF32(result)
}

export async function computeFillet(
  vertices: Float32Array,
  targetIndex: number,
  amount: number,
  segments: number,
): Promise<Float32Array> {
  await ensureWasm()
  const v = f32ToF64(vertices)
  const result = rustComputeFillet(v, targetIndex, amount, segments)
  return f64ToF32(result)
}

export async function computeChamfer(
  vertices: Float32Array,
  targetIndex: number,
  amount: number,
  segments: number,
): Promise<Float32Array> {
  await ensureWasm()
  const v = f32ToF64(vertices)
  const result = rustComputeChamfer(v, targetIndex, amount, segments)
  return f64ToF32(result)
}

export async function computeShear(
  vertices: Float32Array,
  amount: number,
  axis: 'x' | 'y' | 'z',
): Promise<Float32Array> {
  await ensureWasm()
  const axisCode = axis === 'x' ? 0 : axis === 'y' ? 1 : 2
  const v = f32ToF64(vertices)
  const result = rustComputeShear(v, amount, axisCode)
  return f64ToF32(result)
}

export async function computeExtrude(
  vertices: Float32Array,
  amount: number,
  direction: [number, number, number],
): Promise<Float32Array> {
  await ensureWasm()
  const v = f32ToF64(vertices)
  const result = rustComputeExtrude(v, amount, direction[0], direction[1], direction[2])
  return f64ToF32(result)
}

export async function computeHole(
  vertices: Float32Array,
  targetIndex: number,
  amount: number,
): Promise<Float32Array> {
  await ensureWasm()
  const v = f32ToF64(vertices)
  const result = rustComputeHole(v, targetIndex, amount)
  return f64ToF32(result)
}

// Backwards-compatible sync wrappers that return the input unchanged
// if WASM isn't ready yet. Async callers should use the exported async fns above.
export function csgSync(
  operation: 'union' | 'difference' | 'intersection',
  vertices1: Float32Array,
  vertices2: Float32Array,
): Float32Array {
  // Simple fallback: concatenate vertices (no real boolean)
  const combined = new Float32Array(vertices1.length + vertices2.length)
  combined.set(vertices1, 0)
  combined.set(vertices2, vertices1.length)
  return combined
}
