import type { DB } from "./sqlite.js";
import type {
  InstanceRow,
  InstanceEventRow,
  EventKind,
} from "../defs/types.js";

export interface NewInstance {
  id: string;
  machineType: string;
  defVersion: number;
  initialState: string;
  cascadeId: string;
  external: boolean;
}

export class InstanceStore {
  private readonly insertInstance;
  private readonly getInstance;
  private readonly updateInstanceState;
  private readonly insertEvent;
  private readonly maxSeq;
  private readonly listByCascadeAndType;
  private readonly listEventsForInstance;

  constructor(private readonly db: DB) {
    this.insertInstance = db.prepare(`
      INSERT INTO instances (id, machine_type, def_version, state, cascade_id, external, created_at, updated_at, version)
      VALUES (@id, @machine_type, @def_version, @state, @cascade_id, @external, @ts, @ts, 0)
    `);
    this.getInstance = db.prepare(`SELECT * FROM instances WHERE id = ?`);
    this.updateInstanceState = db.prepare(`
      UPDATE instances SET state = @state, updated_at = @ts, version = version + 1
      WHERE id = @id
    `);
    this.insertEvent = db.prepare(`
      INSERT INTO instance_events (instance_id, seq, kind, name, payload_json, from_state, to_state, created_at)
      VALUES (@instance_id, @seq, @kind, @name, @payload_json, @from_state, @to_state, @ts)
    `);
    this.maxSeq = db.prepare(`SELECT COALESCE(MAX(seq), 0) AS s FROM instance_events WHERE instance_id = ?`);
    this.listByCascadeAndType = db.prepare(`
      SELECT * FROM instances WHERE cascade_id = ? AND machine_type = ?
    `);
    this.listEventsForInstance = db.prepare(`
      SELECT * FROM instance_events WHERE instance_id = ? ORDER BY seq ASC
    `);
  }

  create(n: NewInstance, now: number): InstanceRow {
    this.insertInstance.run({
      id: n.id,
      machine_type: n.machineType,
      def_version: n.defVersion,
      state: n.initialState,
      cascade_id: n.cascadeId,
      external: n.external ? 1 : 0,
      ts: now,
    });
    return this.get(n.id)!;
  }

  get(id: string): InstanceRow | undefined {
    return this.getInstance.get(id) as InstanceRow | undefined;
  }

  updateState(id: string, state: string, now: number): void {
    this.updateInstanceState.run({ id, state, ts: now });
  }

  appendEvent(args: {
    instanceId: string;
    kind: EventKind;
    name: string;
    payload: unknown;
    fromState: string | null;
    toState: string | null;
    now: number;
  }): number {
    const seqRow = this.maxSeq.get(args.instanceId) as { s: number };
    const seq = seqRow.s + 1;
    const result = this.insertEvent.run({
      instance_id: args.instanceId,
      seq,
      kind: args.kind,
      name: args.name,
      payload_json: JSON.stringify(args.payload ?? null),
      from_state: args.fromState,
      to_state: args.toState,
      ts: args.now,
    });
    return Number(result.lastInsertRowid);
  }

  listByCascadeType(cascadeId: string, machineType: string): InstanceRow[] {
    return this.listByCascadeAndType.all(cascadeId, machineType) as InstanceRow[];
  }

  events(instanceId: string): InstanceEventRow[] {
    return this.listEventsForInstance.all(instanceId) as InstanceEventRow[];
  }
}
