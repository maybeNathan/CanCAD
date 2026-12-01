import * as THREE from 'three'

export function createBox(size: [number, number, number]): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(...size)
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x444444 }))
}

export function createCylinder(size: [number, number, number]): THREE.Mesh {
  const [radius, height, segments = 32] = size
  const geometry = new THREE.CylinderGeometry(radius, radius, height, segments)
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x444444 }))
}

export function createSphere(size: [number, number, number]): THREE.Mesh {
  const [radius, widthSegments = 32, heightSegments = 16] = size
  const geometry = new THREE.SphereGeometry(radius, widthSegments, heightSegments)
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x444444 }))
}

export function createCone(size: [number, number, number]): THREE.Mesh {
  const [radius, height, segments = 32] = size
  const geometry = new THREE.ConeGeometry(radius, height, segments)
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x444444 }))
}

export function createTorus(size: [number, number, number]): THREE.Mesh {
  const [radius, tubeRadius, radialSegments = 16, tubularSegments = 100] = size
  const geometry = new THREE.TorusGeometry(radius, tubeRadius, radialSegments, tubularSegments)
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x444444 }))
}
