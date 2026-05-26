import { nanoid } from "nanoid";
import type { DispatchDeps } from "./dispatch.js";
import { applyTransition } from "./dispatch.js";
import { resolveTarget } from "./targets.js";
import { evaluate } from "./payloadMap.js";
import type { DeliveryLog } from "../plane/deliveries.js";
import type { MeshIndex } from "../mesh/index.js";
import type { PendingDeliveryRow } from "../defs/types.js";

export const STEP_BUDGET = 1000;

export class StepBudgetExceededError extends Error {
  readonly code = "CASCADE_STEP_BUDGET_EXCEEDED";
  constructor(public readonly cascadeId: string) {
    super(`Cascade ${cascadeId} exceeded step budget of ${STEP_BUDGET}`);
    this.name = "StepBudgetExceededError";
  }
}

export interface PumpDeps extends DispatchDeps {
  deliveries: DeliveryLog;
  mesh: MeshIndex;
}

export function pump(deps: PumpDeps, cascadeId: string): void {
  // Iterative drain: each iteration is one delivery in one transaction.
  // Post-commit, fire deferred events for that delivery (via process.nextTick).
  while (true) {
    const cascade = deps.cascades.fetch(cascadeId);
    if (!cascade) return;
    if (cascade.status === "failed") return;

    const next = deps.outbox.next(cascadeId);
    if (!next) {
      deps.cascades.updateStatus(cascadeId, "idle", Date.now());
      deps.events.emit("cascadeStatusChanged", { cascadeId, status: "idle" });
      return;
    }

    if (cascade.step_count >= STEP_BUDGET) {
      deps.cascades.updateStatus(cascadeId, "failed", Date.now());
      deps.events.emit("cascadeStatusChanged", { cascadeId, status: "failed" });
      throw new StepBudgetExceededError(cascadeId);
    }

    const postEmits = processDelivery(deps, next);
    for (const fn of postEmits) {
      process.nextTick(fn);
    }
  }
}

function processDelivery(deps: PumpDeps, pending: PendingDeliveryRow): Array<() => void> {
  const now = Date.now();
  const sourceInstance = deps.instances.get(pending.source_instance);
  if (!sourceInstance) throw new Error(`Source instance ${pending.source_instance} not found`);
  const outcomePayload = JSON.parse(pending.outcome_payload);
  const wires = deps.mesh.wiresFor(sourceInstance.machine_type, pending.source_outcome);

  const postEmits: Array<() => void> = [];

  const tx = deps.db.transaction(() => {
    deps.cascades.incrementStep(pending.cascade_id, now);

    for (const wire of wires) {
      const target = resolveTarget({
        db: deps.db,
        wire,
        sourceInstance,
        outcomePayload,
        instances: deps.instances,
        lineage: deps.lineage,
      });

      const mappingCtx = {
        sourceInstanceId: sourceInstance.id,
        sourceEventId: pending.source_event,
        cascadeId: pending.cascade_id,
        wireId: wire.id,
      };
      const mappedPayload = evaluate(wire.to.payload as never, outcomePayload, mappingCtx);

      let targetInstanceId: string;
      let targetType: string;
      let isFreshSpawn = false;
      let targetDefVersion = 0;
      let initialState = "";

      if (target.kind === "spawn") {
        const def = deps.machineDefs.get(target.targetType);
        if (!def) throw new Error(`Unknown machine type for spawn: ${target.targetType}`);
        targetInstanceId = nanoid();
        targetType = def.type;
        targetDefVersion = def.version;
        initialState = def.initialState;
        deps.instances.create(
          {
            id: targetInstanceId,
            machineType: def.type,
            defVersion: def.version,
            initialState: def.initialState,
            cascadeId: pending.cascade_id,
            external: def.external === true,
          },
          now,
        );
        deps.lineage.record({
          instanceId: targetInstanceId,
          triggeringEvent: pending.source_event,
          triggeringInstance: pending.source_instance,
          wireId: wire.id,
          now,
        });
        isFreshSpawn = true;
      } else {
        targetInstanceId = target.instanceId!;
        targetType = target.targetType;
      }

      const targetInstance = deps.instances.get(targetInstanceId);
      if (!targetInstance) throw new Error(`Target instance ${targetInstanceId} not found mid-tx`);

      const result = applyTransition({
        deps,
        instance: targetInstance,
        action: wire.to.action,
        payload: mappedPayload,
        kind: "action",
        now,
      });

      deps.deliveries.record({
        cascadeId: pending.cascade_id,
        sourceEvent: pending.source_event,
        sourceInstance: pending.source_instance,
        targetInstance: targetInstanceId,
        targetAction: wire.to.action,
        wireId: wire.id,
        resultEvent: result.actionEventId ?? null,
        now,
      });

      if (isFreshSpawn) {
        postEmits.push(() =>
          deps.events.emit("instanceSpawned", {
            cascadeId: pending.cascade_id,
            instanceId: targetInstanceId,
            machineType: targetType,
            initialState,
            initialAction: wire.to.action,
            actionPayload: mappedPayload,
          }),
        );
        void targetDefVersion;
      }

      if (result.emitted) {
        const emitted = result.emitted;
        postEmits.push(() =>
          deps.events.emit("outcomeEmitted", {
            cascadeId: emitted.cascadeId,
            instanceId: emitted.instanceId,
            machineType: emitted.machineType,
            outcome: emitted.name,
            payload: emitted.payload,
          }),
        );
      }
      if (!result.accepted) {
        postEmits.push(() =>
          deps.events.emit("rejected", {
            cascadeId: pending.cascade_id,
            instanceId: targetInstanceId,
            action: wire.to.action,
            reason: result.reason ?? "rejected",
          }),
        );
      }
    }

    deps.outbox.markDone(pending.id, now);
  });

  tx();
  return postEmits;
}
