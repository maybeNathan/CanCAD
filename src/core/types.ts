export type NodeType = 'box' | 'cylinder' | 'sphere' | 'cone' | 'torus' | 'boolean' | 'derivative'

export interface ForgeNode {
  id: string
  type: NodeType
  name: string
  parent: string | null
  children: string[]
  parameters: Record<string, any>
  transform: {
    position: [number, number, number]
    rotation: [number, number, number]
    scale: [number, number, number]
  }
  visible: boolean
  selected: boolean
}

export interface DerivativeParams {
  operation: 'fillet' | 'chamfer' | 'shear' | 'extrude' | 'hole'
  target: number // face or edge index
  amount: number
  segments?: number
}
