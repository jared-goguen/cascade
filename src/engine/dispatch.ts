import { nanoid } from "nanoid";
import type { DB } from "../store/sqlite.js";
import type { MachineDefinition, InstanceRow } from "../defs/types.js";
import type { InstanceStore } from "../store/instances.js";
import type { CascadeStore } from "../plane/cascades.js";
import type { LineageStore } from "../plane/lineage.js";
import type { Outbox } from "../plane/outbox.js";
import type { PayloadValidator } from "./validate.js";
import type { TypedEmitter, EngineEvents } from "./events.js";
import { findTransition } from "./transitions.js";
import { evaluate, type MappingContext } from "./payloadMap.js";

export interface DispatchDeps {
  db: DB;
  instances: InstanceStore;
  cascades: CascadeStore;
  lineage: LineageStore;
  outbox: Outbox;
  validator: PayloadValidator;
  events: TypedEmitter;
  machineDefs: Map<string, MachineDefinition>;
}

export interface DispatchInput {
  // Either dispatch on an existing instance, or originate a new cascade by passing rootType.
  instanceId?: string;
  rootType?: string;
  action: string;
  payload: unknown;
}

export interface DispatchResult {
  cascadeId: string;
  instanceId: string;
  accepted: boolean;
  reason?: string;
}

// Applies one machine transition in a single tx, enqueueing any resulting outcome to the outbox.
// Does NOT drive the pump — caller handles that after commit.
export function performDispatch(deps: DispatchDeps, input: DispatchInput): DispatchResult {
  const now = Date.now();
  const tx = deps.db.transaction(() => {
    let instance: InstanceRow;
    let cascadeId: string;
    const postEmit: Array<() => void> = [];

    if (input.rootType !== undefined) {
      const def = deps.machineDefs.get(input.rootType);
      if (!def) throw new Error(`Unknown machine type: ${input.rootType}`);
      const id = nanoid();
      cascadeId = `csc_${nanoid(10)}`;
      instance = deps.instances.create(
        { id, machineType: def.type, defVersion: def.version, initialState: def.initialState, cascadeId, external: def.external === true },
        now,
      );
      deps.cascades.create({ id: cascadeId, originType: def.type, originInstance: id, now });
      deps.lineage.record({ instanceId: id, triggeringEvent: null, triggeringInstance: null, wireId: null, now });
      postEmit.push(() =>
        deps.events.emit("instanceSpawned", {
          cascadeId,
          instanceId: id,
          machineType: def.type,
          initialState: def.initialState,
          initialAction: input.action,
          actionPayload: input.payload,
        }),
      );
    } else if (input.instanceId !== undefined) {
      const row = deps.instances.get(input.instanceId);
      if (!row) throw new Error(`Unknown instance: ${input.instanceId}`);
      instance = row;
      cascadeId = row.cascade_id;
    } else {
      throw new Error("dispatch requires either instanceId or rootType");
    }

    const result = applyTransition({
      deps,
      instance,
      action: input.action,
      payload: input.payload,
      kind: "action",
      now,
    });

    return { cascadeId, instanceId: instance.id, accepted: result.accepted, reason: result.reason, postEmit };
  });

  const result = tx();
  for (const fn of result.postEmit) fn();
  return { cascadeId: result.cascadeId, instanceId: result.instanceId, accepted: result.accepted, reason: result.reason };
}

export interface ApplyTransitionInput {
  deps: DispatchDeps;
  instance: InstanceRow;
  action: string;
  payload: unknown;
  kind: "action" | "external_outcome";
  now: number;
}

export interface ApplyTransitionResult {
  accepted: boolean;
  reason?: string;
  actionEventId?: number;
  outcomeEventId?: number;
  emitted?: { name: string; payload: unknown; cascadeId: string; instanceId: string; machineType: string };
}

// Runs inside an existing transaction. Returns the result; caller persists.
export function applyTransition(args: ApplyTransitionInput): ApplyTransitionResult {
  const { deps, instance, action, payload, now } = args;
  const def = deps.machineDefs.get(instance.machine_type)!;

  const match = findTransition(def, instance.state, action);
  if (!match) {
    deps.instances.appendEvent({
      instanceId: instance.id,
      kind: "rejected",
      name: action,
      payload,
      fromState: instance.state,
      toState: null,
      now,
    });
    const reason = `no transition for (state=${instance.state}, action=${action}) on ${def.type}`;
    return { accepted: false, reason };
  }

  const validation = deps.validator.validateAction(def, action, payload);
  if (!validation.ok) {
    deps.instances.appendEvent({
      instanceId: instance.id,
      kind: "rejected",
      name: action,
      payload,
      fromState: instance.state,
      toState: null,
      now,
    });
    return { accepted: false, reason: `payload invalid: ${validation.errors}` };
  }

  const actionEventId = deps.instances.appendEvent({
    instanceId: instance.id,
    kind: args.kind,
    name: action,
    payload,
    fromState: instance.state,
    toState: match.transition.to,
    now,
  });
  deps.instances.updateState(instance.id, match.transition.to, now);

  let outcomeEventId: number | undefined;
  let emitted: ApplyTransitionResult["emitted"];
  if (match.transition.outcome) {
    const outName = match.transition.outcome;
    const outPayload = evalOutcomePayload(match.transition.outcomePayload, payload);
    const outcomeValidation = deps.validator.validateOutcome(def, outName, outPayload);
    if (!outcomeValidation.ok) {
      // Outcome validation failure rolls back the transaction.
      throw new Error(`outcome '${outName}' payload invalid: ${outcomeValidation.errors}`);
    }
    outcomeEventId = deps.instances.appendEvent({
      instanceId: instance.id,
      kind: "outcome",
      name: outName,
      payload: outPayload,
      fromState: match.transition.to,
      toState: match.transition.to,
      now,
    });
    deps.outbox.enqueue({
      cascadeId: instance.cascade_id,
      sourceEvent: outcomeEventId,
      sourceInstance: instance.id,
      sourceOutcome: outName,
      outcomePayload: outPayload,
      now,
    });
    emitted = {
      name: outName,
      payload: outPayload,
      cascadeId: instance.cascade_id,
      instanceId: instance.id,
      machineType: instance.machine_type,
    };
  }

  return { accepted: true, actionEventId, outcomeEventId, emitted };
}

// transition.outcomePayload of `undefined` means "pass through the action payload".
// $fromContext is not meaningful here (no wire/cascade context); it would yield undefined.
function evalOutcomePayload(expr: unknown, actionPayload: unknown): unknown {
  if (expr === undefined) return actionPayload;
  const stubCtx: MappingContext = { sourceInstanceId: "", sourceEventId: 0, cascadeId: "", wireId: "" };
  return evaluate(expr as never, actionPayload, stubCtx);
}
