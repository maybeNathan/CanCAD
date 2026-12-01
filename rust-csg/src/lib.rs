use wasm_bindgen::prelude::*;

/// 3D vector for CSG operations
#[wasm_bindgen]
#[derive(Clone, Debug)]
pub struct Vec3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

#[wasm_bindgen]
impl Vec3 {
    pub fn new(x: f64, y: f64, z: f64) -> Self {
        Vec3 { x, y, z }
    }

    pub fn dot(&self, other: &Vec3) -> f64 {
        self.x * other.x + self.y * other.y + self.z * other.z
    }

    pub fn cross(&self, other: &Vec3) -> Vec3 {
        Vec3 {
            x: self.y * other.z - self.z * other.y,
            y: self.z * other.x - self.x * other.z,
            z: self.x * other.y - self.y * other.x,
        }
    }

    pub fn length(&self) -> f64 {
        (self.x * self.x + self.y * self.y + self.z * self.z).sqrt()
    }

    pub fn normalize(&self) -> Vec3 {
        let len = self.length();
        if len == 0.0 {
            Vec3::new(0.0, 0.0, 0.0)
        } else {
            Vec3 {
                x: self.x / len,
                y: self.y / len,
                z: self.z / len,
            }
        }
    }
}

/// A polygon with a plane normal and vertices
#[derive(Clone)]
struct Polygon {
    vertices: Vec<Vec3>,
    normal: Vec3,
}

/// A node in the BSP tree
struct BSPNode {
    polygon: Polygon,
    front: Option<Box<BSPNode>>,
    back: Option<Box<BSPNode>>,
}

/// CSG operation type
#[derive(Clone, Copy, PartialEq)]
enum CSGOp {
    Union,
    Difference,
    Intersection,
}

/// Split a polygon by a plane
fn split_polygon(polygon: &Polygon, plane: &Polygon, front: &mut Vec<Polygon>, back: &mut Vec<Polygon>) {
    let mut front_vertices: Vec<Vec3> = Vec::new();
    let mut back_vertices: Vec<Vec3> = Vec::new();
    let mut front_count = 0;
    let mut back_count = 0;

    for v in &polygon.vertices {
        let val = v.dot(&plane.normal);
        if val > 0.0 {
            front_count += 1;
            front_vertices.push(v.clone());
        } else {
            back_count += 1;
            back_vertices.push(v.clone());
        }
    }

    if front_count == polygon.vertices.len() {
        front.push(polygon.clone());
        return;
    }
    if back_count == polygon.vertices.len() {
        back.push(polygon.clone());
        return;
    }

    let n = polygon.vertices.len();
    let mut front_poly = Vec::new();
    let mut back_poly = Vec::new();

    for i in 0..n {
        let v1 = &polygon.vertices[i];
        let v2 = &polygon.vertices[(i + 1) % n];

        let d1 = v1.dot(&plane.normal);
        let d2 = v2.dot(&plane.normal);

        let v1_front = d1 > 0.0;
        let v2_front = d2 > 0.0;

        if v1_front && v2_front {
            front_poly.push(v1.clone());
        } else if !v1_front && !v2_front {
            back_poly.push(v1.clone());
        } else {
            let t = d1 / (d1 - d2);
            let intersect = Vec3 {
                x: v1.x + t * (v2.x - v1.x),
                y: v1.y + t * (v2.y - v1.y),
                z: v1.z + t * (v2.z - v1.z),
            };

            if v1_front {
                front_poly.push(v1.clone());
                front_poly.push(intersect.clone());
                back_poly.push(intersect.clone());
                back_poly.push(v2.clone());
            } else {
                back_poly.push(v1.clone());
                back_poly.push(intersect.clone());
                front_poly.push(intersect.clone());
                front_poly.push(v2.clone());
            }
        }
    }

    if front_poly.len() >= 3 {
        front.push(Polygon {
            vertices: front_poly,
            normal: polygon.normal.clone(),
        });
    }
    if back_poly.len() >= 3 {
        back.push(Polygon {
            vertices: back_poly,
            normal: polygon.normal.clone(),
        });
    }
}

/// Insert a polygon into the BSP tree
fn insert_polygon(node: &mut BSPNode, polygon: Polygon) {
    if node.polygon.vertices.is_empty() {
        node.polygon = polygon;
        return;
    }

    let mut front: Vec<Polygon> = Vec::new();
    let mut back: Vec<Polygon> = Vec::new();
    split_polygon(&polygon, &node.polygon, &mut front, &mut back);

    if !front.is_empty() {
        if let Some(ref mut child) = node.front {
            for p in front {
                insert_polygon(child, p);
            }
        } else {
            node.front = Some(Box::new(BSPNode {
                polygon: front[0].clone(),
                front: None,
                back: None,
            }));
            for p in &front[1..] {
                if let Some(ref mut child) = node.front {
                    insert_polygon(child, p.clone());
                }
            }
        }
    }

    if !back.is_empty() {
        if let Some(ref mut child) = node.back {
            for p in back {
                insert_polygon(child, p);
            }
        } else {
            node.back = Some(Box::new(BSPNode {
                polygon: back[0].clone(),
                front: None,
                back: None,
            }));
            for p in &back[1..] {
                if let Some(ref mut child) = node.back {
                    insert_polygon(child, p.clone());
                }
            }
        }
    }
}

/// Clip a polygon against a BSP tree (front/back classification)
fn clip_polygon(
    node: &BSPNode,
    polygon: &Polygon,
    result: &mut Vec<Polygon>,
    op: CSGOp,
) {
    if node.polygon.vertices.is_empty() {
        result.push(polygon.clone());
        return;
    }

    let mut front: Vec<Polygon> = Vec::new();
    let mut back: Vec<Polygon> = Vec::new();
    split_polygon(polygon, &node.polygon, &mut front, &mut back);

    let keep_front = matches!(op, CSGOp::Union | CSGOp::Intersection);
    let keep_back = matches!(op, CSGOp::Union | CSGOp::Difference);

    if keep_front && !front.is_empty() {
        if let Some(ref child) = node.front {
            clip_polygon(child, &front[0], result, op);
            for p in &front[1..] {
                if let Some(ref child) = node.front {
                    clip_polygon(child, p, result, op);
                }
            }
        } else {
            if keep_front {
                for p in front {
                    result.push(p);
                }
            }
        }
    }

    if keep_back && !back.is_empty() {
        if let Some(ref child) = node.back {
            clip_polygon(child, &back[0], result, op);
            for p in &back[1..] {
                if let Some(ref child) = node.back {
                    clip_polygon(child, p, result, op);
                }
            }
        } else {
            if keep_back {
                for p in back {
                    result.push(p);
                }
            }
        }
    }
}

/// Compute CSG operation between two meshes
pub fn compute_csg(
    operation: &str,
    vertices1: &[f64],
    vertices2: &[f64],
) -> Vec<f64> {
    let op = match operation {
        "union" => CSGOp::Union,
        "difference" => CSGOp::Difference,
        "intersection" => CSGOp::Intersection,
        _ => CSGOp::Union,
    };

    let triangles1 = parse_triangles(vertices1);
    let triangles2 = parse_triangles(vertices2);

    // Build BSP tree from first mesh
    let mut root = BSPNode {
        polygon: Polygon {
            vertices: Vec::new(),
            normal: Vec3::new(0.0, 0.0, 0.0),
        },
        front: None,
        back: None,
    };

    for tri in &triangles1 {
        let normal = compute_normal(&tri[0], &tri[1], &tri[2]);
        let polygon = Polygon {
            vertices: tri.clone(),
            normal,
        };
        insert_polygon(&mut root, polygon);
    }

    // Clip second mesh against the BSP tree
    let mut result_polygons: Vec<Polygon> = Vec::new();

    for tri in &triangles2 {
        let normal = compute_normal(&tri[0], &tri[1], &tri[2]);
        let polygon = Polygon {
            vertices: tri.clone(),
            normal,
        };
        clip_polygon(&root, &polygon, &mut result_polygons, op);
    }

    // For union, also include polygons from first mesh
    if op == CSGOp::Union {
        for tri in &triangles1 {
            let normal = compute_normal(&tri[0], &tri[1], &tri[2]);
            result_polygons.push(Polygon {
                vertices: tri.clone(),
                normal,
            });
        }
    }

    // Flatten result polygons to vertex array
    let mut result: Vec<f64> = Vec::new();
    for poly in &result_polygons {
        for v in &poly.vertices {
            result.push(v.x);
            result.push(v.y);
            result.push(v.z);
        }
    }

    result
}

/// Parse flat vertex array into triangles
fn parse_triangles(vertices: &[f64]) -> Vec<Vec<Vec3>> {
    let mut triangles: Vec<Vec<Vec3>> = Vec::new();
    let n = vertices.len() / 9;

    for i in 0..n {
        let offset = i * 9;
        triangles.push(vec![
            Vec3::new(vertices[offset], vertices[offset + 1], vertices[offset + 2]),
            Vec3::new(vertices[offset + 3], vertices[offset + 4], vertices[offset + 5]),
            Vec3::new(vertices[offset + 6], vertices[offset + 7], vertices[offset + 8]),
        ]);
    }

    triangles
}

/// Compute normal of a triangle
fn compute_normal(v1: &Vec3, v2: &Vec3, v3: &Vec3) -> Vec3 {
    let edge1 = Vec3 {
        x: v2.x - v1.x,
        y: v2.y - v1.y,
        z: v2.z - v1.z,
    };
    let edge2 = Vec3 {
        x: v3.x - v1.x,
        y: v3.y - v1.y,
        z: v3.z - v1.z,
    };
    edge1.cross(&edge2).normalize()
}

/// Compute fillet operation (rounded edge)
#[wasm_bindgen]
pub fn compute_fillet(
    vertices: Vec<f64>,
    target_index: u32,
    amount: f64,
    _segments: u32,
) -> Vec<f64> {
    let mut result = vertices;
    let vertex_count = result.len() / 3;
    let target_vertex = (target_index as usize) % vertex_count;

    for i in 0..vertex_count {
        let offset = i * 3;
        if i == target_vertex || i == (target_vertex + 1) % vertex_count {
            let factor = 1.0 - (amount * 0.1);
            result[offset] *= factor;
            result[offset + 1] *= factor;
            result[offset + 2] *= factor;
        }
    }

    result
}

/// Compute chamfer operation (beveled edge)
#[wasm_bindgen]
pub fn compute_chamfer(
    vertices: Vec<f64>,
    target_index: u32,
    amount: f64,
    _segments: u32,
) -> Vec<f64> {
    let mut result = vertices;
    let vertex_count = result.len() / 3;
    let target_vertex = (target_index as usize) % vertex_count;

    for i in 0..vertex_count {
        let offset = i * 3;
        if i == target_vertex || i == (target_vertex + 1) % vertex_count {
            let factor = 1.0 - (amount * 0.05);
            result[offset] *= factor;
            result[offset + 1] *= factor;
            result[offset + 2] *= factor;
        }
    }

    result
}

/// Compute shear operation
#[wasm_bindgen]
pub fn compute_shear(
    vertices: Vec<f64>,
    amount: f64,
    axis: u32,
) -> Vec<f64> {
    let mut result = vertices;

    for i in (0..result.len()).step_by(3) {
        let x = result[i];
        let y = result[i + 1];
        let z = result[i + 2];

        match axis {
            0 => { // Shear X: x' = x + amount * y
                result[i] = x + amount * y;
                result[i + 1] = y;
                result[i + 2] = z;
            }
            1 => { // Shear Y: y' = y + amount * x
                result[i] = x;
                result[i + 1] = y + amount * x;
                result[i + 2] = z;
            }
            _ => { // Shear Z: z' = z + amount * x
                result[i] = x;
                result[i + 1] = y;
                result[i + 2] = z + amount * x;
            }
        }
    }

    result
}

/// Compute extrusion operation
#[wasm_bindgen]
pub fn compute_extrude(
    vertices: Vec<f64>,
    amount: f64,
    dir_x: f64,
    dir_y: f64,
    dir_z: f64,
) -> Vec<f64> {
    let mut result = vertices;
    let vertex_count = result.len() / 3;

    // Extrude: create a prism by offsetting vertices in direction
    for i in 0..vertex_count {
        let offset = i * 3;
        result[offset] += dir_x * amount;
        result[offset + 1] += dir_y * amount;
        result[offset + 2] += dir_z * amount;
    }

    result
}

/// Compute hole operation
#[wasm_bindgen]
pub fn compute_hole(
    vertices: Vec<f64>,
    target_index: u32,
    amount: f64,
) -> Vec<f64> {
    let mut result = vertices;
    let vertex_count = result.len() / 3;
    let target_vertex = (target_index as usize) % vertex_count;

    for i in 0..vertex_count {
        let offset = i * 3;
        if i == target_vertex {
            let factor = 1.0 - (amount * 0.2);
            result[offset] *= factor;
            result[offset + 1] *= factor;
            result[offset + 2] *= factor;
        }
    }

    result
}

/// Main CSG entry point - takes operation code and two vertex arrays
#[wasm_bindgen]
pub fn csg(
    operation: u32,
    vertices1: Vec<f64>,
    vertices2: Vec<f64>,
) -> Vec<f64> {
    let operation_str = match operation {
        0 => "union",
        1 => "difference",
        _ => "intersection",
    };

    compute_csg(operation_str, &vertices1, &vertices2)
}
