import * as THREE from 'three'

export interface FaceIntersection {
  faceIndex: number
  point: THREE.Vector3
  normal: THREE.Vector3
  distance: number
}

export interface EdgeIntersection {
  edgeIndex: number
  point: THREE.Vector3
  distance: number
}

export class FaceEdgeSelector {
  private raycaster: THREE.Raycaster
  private mouseVector: THREE.Vector2

  constructor() {
    this.raycaster = new THREE.Raycaster()
    this.mouseVector = new THREE.Vector2()
  }

  setMousePosition(x: number, y: number, width: number, height: number): void {
    this.mouseVector.set(
      (x / width) * 2 - 1,
      -(y / height) * 2 + 1
    )
  }

  findIntersectedFace(
    camera: THREE.Camera,
    mesh: THREE.Mesh,
    x: number,
    y: number,
    width: number,
    height: number
  ): FaceIntersection | null {
    this.setMousePosition(x, y, width, height)
    this.raycaster.setFromCamera(this.mouseVector, camera)

    const intersects = this.raycaster.intersectObject(mesh, true)
    if (intersects.length === 0) return null

    const hit = intersects[0]
    if (hit.faceIndex === undefined) return null

    return {
      faceIndex: hit.faceIndex,
      point: hit.point.clone(),
      normal: hit.face!.normal.clone(),
      distance: hit.distance,
    }
  }

  findIntersectedEdge(
    camera: THREE.Camera,
    mesh: THREE.Mesh,
    x: number,
    y: number,
    width: number,
    height: number
  ): EdgeIntersection | null {
    this.setMousePosition(x, y, width, height)
    this.raycaster.setFromCamera(this.mouseVector, camera)

    const geometry = mesh.geometry as THREE.BufferGeometry
    const positions = geometry.attributes.position
    const indices = geometry.index

    if (!positions || !indices) return null

    let bestEdge: EdgeIntersection | null = null
    let bestDistance = Infinity

    const rayOrigin = this.raycaster.ray.origin
    const rayDirection = this.raycaster.ray.direction

    const count = indices.count

    for (let i = 0; i < count - 2; i += 3) {
      const i0 = indices.getX(i) as number
      const i1 = indices.getX(i + 1) as number
      const i2 = indices.getX(i + 2) as number

      const p0 = new THREE.Vector3()
      const p1 = new THREE.Vector3()
      const p2 = new THREE.Vector3()

      p0.fromBufferAttribute(positions, i0)
      p1.fromBufferAttribute(positions, i1)
      p2.fromBufferAttribute(positions, i2)

      // Check each edge of the triangle
      const edges = [[p0, p1], [p1, p2], [p2, p0]]

      for (const [start, end] of edges) {
        const distance = this.pointToSegmentDistance(
          rayOrigin,
          rayDirection,
          start,
          end
        )
        if (distance < bestDistance && distance < 0.1) {
          bestDistance = distance
          bestEdge = {
            edgeIndex: i / 3,
            point: start.clone(),
            distance,
          }
        }
      }
    }

    return bestEdge
  }

  private pointToSegmentDistance(
    point: THREE.Vector3,
    direction: THREE.Vector3,
    start: THREE.Vector3,
    end: THREE.Vector3
  ): number {
    // Distance from ray to line segment
    const ab = end.clone().sub(start)
    const ap = point.clone().sub(start)
    const bp = point.clone().sub(end)
    const ab2 = ab.lengthSq()
    const t = ap.dot(ab) / ab2
    const clampedT = Math.max(0, Math.min(1, t))
    const closest = start.clone().add(ab.multiplyScalar(clampedT))
    return point.distanceTo(closest)
  }
}
