import { ForgeNode } from './types'
import { DAG as DAGClass } from './dag'

export interface Command {
  execute(): void
  undo(): void
  description: string
}

export class UndoRedoManager {
  private history: Command[] = []
  private index: number = -1
  private maxHistory: number = 50

  execute(command: Command): void {
    this.history = this.history.slice(0, this.index + 1)
    this.history.push(command)
    this.index++
    command.execute()

    if (this.history.length > this.maxHistory) {
      this.history.shift()
      this.index--
    }
  }

  undo(): boolean {
    if (this.index < 0) return false
    const command = this.history[this.index]
    command.undo()
    this.index--
    return true
  }

  redo(): boolean {
    if (this.index >= this.history.length - 1) return false
    const command = this.history[this.index + 1]
    command.execute()
    this.index++
    return true
  }

  canUndo(): boolean {
    return this.index >= 0
  }

  canRedo(): boolean {
    return this.index < this.history.length - 1
  }

  getHistory(): Command[] {
    return this.history
  }

  clear(): void {
    this.history = []
    this.index = -1
  }
}

export class CreateNodeCommand implements Command {
  description: string;

  constructor(
    private dag: DAGClass,
    private node: ForgeNode,
  ) {
    this.description = `Create node: ${this.node.name}`;
  }
  execute(): void {
    this.dag.addNode(this.node)
  }
  undo(): void {
    this.dag.removeNode(this.node.id)
  }
}

export class UpdateNodeCommand implements Command {
  constructor(
    private dag: DAGClass,
    private nodeId: string,
    private oldData: Partial<ForgeNode>,
    private newData: Partial<ForgeNode>,
  ) {}
  execute(): void {
    const node = this.dag.getNode(this.nodeId)
    if (node) {
      Object.assign(node, this.newData)
    }
  }
  undo(): void {
    const node = this.dag.getNode(this.nodeId)
    if (node) {
      Object.assign(node, this.oldData)
    }
  }
  description: string = `Update node: ${this.nodeId}`
}

export class DeleteNodeCommand implements Command {
  description: string;

  constructor(
    private dag: DAGClass,
    private node: ForgeNode,
  ) {
    this.description = `Delete node: ${this.node.name}`;
  }
  execute(): void {
    this.dag.removeNode(this.node.id)
  }
  undo(): void {
    this.dag.addNode(this.node)
  }
}

export class SelectNodeCommand implements Command {
  constructor(
    private nodeId: string,
    private previousId: string | null,
  ) {}
  execute(): void {}
  undo(): void {}
  description: string = `Select node: ${this.nodeId}`
}

export class UpdateParameterCommand implements Command {
  description: string;

  constructor(
    private dag: DAGClass,
    private nodeId: string,
    private param: string,
    private oldValue: any,
    private newValue: any,
  ) {
    this.description = `Update parameter: ${this.nodeId}.${this.param}`;
  }
  execute(): void {
    const node = this.dag.getNode(this.nodeId)
    if (node) {
      node.parameters[this.param] = this.newValue
    }
  }
  undo(): void {
    const node = this.dag.getNode(this.nodeId)
    if (node) {
      node.parameters[this.param] = this.oldValue
    }
  }
}
