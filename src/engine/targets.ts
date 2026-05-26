import type { DB } from "../store/sqlite.js";
import type { Wire, InstanceRow } from "../defs/types.js";
import type { InstanceStore } from "../store/instances.js";
import type { LineageStore } from "../plane/lineage.js";
import { pickPath } from "./payloadMap.js";

export class TargetResolutionError extends Error {
  constructor(message: string, readonly wireId: string) {
    super(message);
    this.name = "TargetResolutionError";
  }
}

export interface ResolvedTarget {
  kind: "spawn" | "existing";
  targetType: string;
  // For "existing": the resolved instance id. For "spawn": undefined (caller creates).
  instanceId?: string;
}

export function resolveTarget(args: {
  db: DB;
  wire: Wire;
  sourceInstance: InstanceRow;
  outcomePayload: unknown;
  instances: InstanceStore;
  lineage: LineageStore;
}): ResolvedTarget {
  const { wire } = args;
  if ("spawn" in wire.to) {
    return { kind: "spawn", targetType: wire.to.spawn.type };
  }
  const t = wire.to.target;
  if (t === "self") {
    return { kind: "existing", targetType: args.sourceInstance.machine_type, instanceId: args.sourceInstance.id };
  }
  if (t === "trigger") {
    const lin = args.lineage.for(args.sourceInstance.id);
    if (!lin || !lin.triggering_instance) {
      throw new TargetResolutionError(
        `wire '${wire.id}': source instance ${args.sourceInstance.id} has no lineage (cascade origin) — 'trigger' target invalid`,
        wire.id,
      );
    }
    const tgt = args.instances.get(lin.triggering_instance);
    if (!tgt) {
      throw new TargetResolutionError(`wire '${wire.id}': triggering instance ${lin.triggering_instance} not found`, wire.id);
    }
    return { kind: "existing", targetType: tgt.machine_type, instanceId: tgt.id };
  }
  if (typeof t === "object" && "byType" in t) {
    const rows = args.instances.listByCascadeType(args.sourceInstance.cascade_id, t.byType);
    if (rows.length === 0) {
      throw new TargetResolutionError(`wire '${wire.id}': byType '${t.byType}' found no instances in cascade`, wire.id);
    }
    if (rows.length > 1) {
      throw new TargetResolutionError(`wire '${wire.id}': byType '${t.byType}' is ambiguous (${rows.length} matches)`, wire.id);
    }
    return { kind: "existing", targetType: t.byType, instanceId: rows[0]!.id };
  }
  if (typeof t === "object" && "byInstanceId" in t) {
    const picked = pickPath(args.outcomePayload, t.byInstanceId);
    if (typeof picked !== "string" || picked.length === 0) {
      throw new TargetResolutionError(`wire '${wire.id}': byInstanceId path '${t.byInstanceId}' did not yield a string`, wire.id);
    }
    const inst = args.instances.get(picked);
    if (!inst) {
      throw new TargetResolutionError(`wire '${wire.id}': byInstanceId '${picked}' not found`, wire.id);
    }
    return { kind: "existing", targetType: inst.machine_type, instanceId: inst.id };
  }
  throw new TargetResolutionError(`wire '${wire.id}': unknown target shape`, wire.id);
}
