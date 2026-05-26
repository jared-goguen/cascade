import type { MeshDefinition, Wire } from "../defs/types.js";

export class MeshIndex {
  private readonly byOutcome = new Map<string, Wire[]>();

  constructor(mesh: MeshDefinition) {
    for (const wire of mesh.wires) {
      const key = `${wire.from.type}::${wire.from.outcome}`;
      const list = this.byOutcome.get(key) ?? [];
      list.push(wire);
      this.byOutcome.set(key, list);
    }
  }

  // Returns wires in declaration order.
  wiresFor(machineType: string, outcome: string): Wire[] {
    return this.byOutcome.get(`${machineType}::${outcome}`) ?? [];
  }
}
