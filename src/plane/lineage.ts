import type { DB } from "../store/sqlite.js";
import type { LineageRow } from "../defs/types.js";

export class LineageStore {
  private readonly insert;
  private readonly get;

  constructor(private readonly db: DB) {
    this.insert = db.prepare(`
      INSERT INTO lineage (instance_id, triggering_event, triggering_instance, wire_id, created_at)
      VALUES (@instance_id, @triggering_event, @triggering_instance, @wire_id, @ts)
    `);
    this.get = db.prepare(`SELECT * FROM lineage WHERE instance_id = ?`);
  }

  record(args: {
    instanceId: string;
    triggeringEvent: number | null;
    triggeringInstance: string | null;
    wireId: string | null;
    now: number;
  }): void {
    this.insert.run({
      instance_id: args.instanceId,
      triggering_event: args.triggeringEvent,
      triggering_instance: args.triggeringInstance,
      wire_id: args.wireId,
      ts: args.now,
    });
  }

  for(instanceId: string): LineageRow | undefined {
    return this.get.get(instanceId) as LineageRow | undefined;
  }
}
