import { ForgeNode } from './types'

export class DAG {
  private nodes: Map<string, ForgeNode> = new Map()
  private roots: string[] = []

  addNode(node: ForgeNode): void {
    this.nodes.set(node.id, node)
    if (!node.parent) {
      this.roots.push(node.id)
    }
  }

  removeNode(id: string): void {
    const node = this.nodes.get(id)
    if (!node) return

    // Remove from parent's children
    if (node.parent) {
      const parent = this.nodes.get(node.parent)
      if (parent) {
        parent.children = parent.children.filter(c => c !== id)
      }
    }

    // Remove children references
    for (const childId of node.children) {
      const child = this.nodes.get(childId)
      if (child) {
        child.parent = null
      }
    }

    // Remove from roots
    this.roots = this.roots.filter(r => r !== id)
    this.nodes.delete(id)
  }

  getNode(id: string): ForgeNode | undefined {
    return this.nodes.get(id)
  }

  getRoots(): string[] {
    return this.roots
  }

  getAllNodes(): ForgeNode[] {
    return Array.from(this.nodes.values())
  }

  hasNode(id: string): boolean {
    return this.nodes.has(id)
  }
}
