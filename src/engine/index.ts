import type { DB } from "../store/sqlite.js";
import { openDatabase } from "../store/sqlite.js";
import { InstanceStore } from "../store/instances.js";
import { CascadeStore } from "../plane/cascades.js";
import { LineageStore } from "../plane/lineage.js";
import { Outbox } from "../plane/outbox.js";
import { DeliveryLog } from "../plane/deliveries.js";
import { MeshIndex } from "../mesh/index.js";
import { loadDefs } from "../defs/loader.js";
import type { MachineDefinition, MeshDefinition, InstanceRow, CascadeRow } from "../defs/types.js";
import { PayloadValidator } from "./validate.js";
import { TypedEmitter, type EngineEvents } from "./events.js";
import { performDispatch, applyTransition, type DispatchDeps, type DispatchInput, type DispatchResult } from "./dispatch.js";
import { pump, type PumpDeps } from "./pump.js";

export interface EngineOptions {
  defsDir: string;
  meshPath: string;
  dbPath: string;
}

export class Engine {
  readonly db: DB;
  readonly instances: InstanceStore;
  readonly cascades: CascadeStore;
  readonly lineage: LineageStore;
  readonly outbox: Outbox;
  readonly deliveries: DeliveryLog;
  readonly machineDefs: Map<string, MachineDefinition>;
  readonly mesh: MeshIndex;
  readonly meshDef: MeshDefinition;
  readonly validator: PayloadValidator;
  readonly events: TypedEmitter;

  private constructor(args: {
    db: DB;
    machineDefs: Map<string, MachineDefinition>;
    meshDef: MeshDefinition;
  }) {
    this.db = args.db;
    this.instances = new InstanceStore(args.db);
    this.cascades = new CascadeStore(args.db);
    this.lineage = new LineageStore(args.db);
    this.outbox = new Outbox(args.db);
    this.deliveries = new DeliveryLog(args.db);
    this.machineDefs = args.machineDefs;
    this.meshDef = args.meshDef;
    this.mesh = new MeshIndex(args.meshDef);
    this.validator = new PayloadValidator();
    this.events = new TypedEmitter();
  }

  static open(opts: EngineOptions): Engine {
    const db = openDatabase(opts.dbPath);
    const { machines, mesh } = loadDefs(opts.defsDir, opts.meshPath);
    return new Engine({ db, machineDefs: machines, meshDef: mesh });
  }

  close(): void {
    this.db.close();
  }

  on<K extends keyof EngineEvents>(name: K, handler: (payload: EngineEvents[K]) => void): void {
    this.events.on(name, handler);
  }

  // Dispatch on an existing instance (action), or originate a new cascade with rootType.
  dispatch(input: DispatchInput): DispatchResult {
    const deps = this.deps();
    const result = performDispatch(deps, input);
    if (result.accepted) {
      pump(this.pumpDeps(), result.cascadeId);
    }
    return result;
  }

  // Bridge entrypoint: external system reports an outcome on a proxy instance.
  // The outcome's setsState (if any) is applied, the outcome is enqueued, pump drains.
  deliverExternalOutcome(args: {
    instanceId: string;
    outcome: string;
    payload: unknown;
  }): { cascadeId: string; accepted: boolean; reason?: string } {
    const instance = this.instances.get(args.instanceId);
    if (!instance) throw new Error(`Unknown instance: ${args.instanceId}`);
    if (!instance.external) throw new Error(`Instance ${args.instanceId} is not external`);

    const def = this.machineDefs.get(instance.machine_type)!;
    const port = def.outcomes[args.outcome];
    if (!port) throw new Error(`Unknown outcome '${args.outcome}' for ${def.type}`);

    const validation = this.validator.validateOutcome(def, args.outcome, args.payload);
    if (!validation.ok) {
      return { cascadeId: instance.cascade_id, accepted: false, reason: validation.errors };
    }

    const now = Date.now();
    const postEmits: Array<() => void> = [];

    const tx = this.db.transaction(() => {
      const newState = port.setsState ?? instance.state;
      const eventId = this.instances.appendEvent({
        instanceId: instance.id,
        kind: "external_outcome",
        name: args.outcome,
        payload: args.payload,
        fromState: instance.state,
        toState: newState,
        now,
      });
      if (port.setsState) this.instances.updateState(instance.id, port.setsState, now);
      this.outbox.enqueue({
        cascadeId: instance.cascade_id,
        sourceEvent: eventId,
        sourceInstance: instance.id,
        sourceOutcome: args.outcome,
        outcomePayload: args.payload,
        now,
      });
      postEmits.push(() =>
        this.events.emit("outcomeEmitted", {
          cascadeId: instance.cascade_id,
          instanceId: instance.id,
          machineType: instance.machine_type,
          outcome: args.outcome,
          payload: args.payload,
        }),
      );
    });
    tx();
    for (const fn of postEmits) process.nextTick(fn);
    pump(this.pumpDeps(), instance.cascade_id);
    return { cascadeId: instance.cascade_id, accepted: true };
  }

  getInstance(id: string): InstanceRow | undefined {
    return this.instances.get(id);
  }

  getCascade(id: string): CascadeRow | undefined {
    return this.cascades.fetch(id);
  }

  private deps(): DispatchDeps {
    return {
      db: this.db,
      instances: this.instances,
      cascades: this.cascades,
      lineage: this.lineage,
      outbox: this.outbox,
      validator: this.validator,
      events: this.events,
      machineDefs: this.machineDefs,
    };
  }

  private pumpDeps(): PumpDeps {
    return { ...this.deps(), deliveries: this.deliveries, mesh: this.mesh };
  }
}

export { applyTransition };
