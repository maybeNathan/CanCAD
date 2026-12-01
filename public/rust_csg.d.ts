/* tslint:disable */
/* eslint-disable */

/**
 * 3D vector for CSG operations
 */
export class Vec3 {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    cross(other: Vec3): Vec3;
    dot(other: Vec3): number;
    length(): number;
    static new(x: number, y: number, z: number): Vec3;
    normalize(): Vec3;
    x: number;
    y: number;
    z: number;
}

/**
 * Compute chamfer operation (beveled edge)
 */
export function compute_chamfer(vertices: Float64Array, target_index: number, amount: number, _segments: number): Float64Array;

/**
 * Compute extrusion operation
 */
export function compute_extrude(vertices: Float64Array, amount: number, dir_x: number, dir_y: number, dir_z: number): Float64Array;

/**
 * Compute fillet operation (rounded edge)
 */
export function compute_fillet(vertices: Float64Array, target_index: number, amount: number, _segments: number): Float64Array;

/**
 * Compute hole operation
 */
export function compute_hole(vertices: Float64Array, target_index: number, amount: number): Float64Array;

/**
 * Compute shear operation
 */
export function compute_shear(vertices: Float64Array, amount: number, axis: number): Float64Array;

/**
 * Main CSG entry point - takes operation code and two vertex arrays
 */
export function csg(operation: number, vertices1: Float64Array, vertices2: Float64Array): Float64Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_get_vec3_x: (a: number) => number;
    readonly __wbg_get_vec3_y: (a: number) => number;
    readonly __wbg_get_vec3_z: (a: number) => number;
    readonly __wbg_set_vec3_x: (a: number, b: number) => void;
    readonly __wbg_set_vec3_y: (a: number, b: number) => void;
    readonly __wbg_set_vec3_z: (a: number, b: number) => void;
    readonly __wbg_vec3_free: (a: number, b: number) => void;
    readonly compute_chamfer: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly compute_extrude: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly compute_fillet: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly compute_hole: (a: number, b: number, c: number, d: number) => [number, number];
    readonly compute_shear: (a: number, b: number, c: number, d: number) => [number, number];
    readonly csg: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly vec3_cross: (a: number, b: number) => number;
    readonly vec3_dot: (a: number, b: number) => number;
    readonly vec3_length: (a: number) => number;
    readonly vec3_new: (a: number, b: number, c: number) => number;
    readonly vec3_normalize: (a: number) => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
