import type { DB } from "../store/sqlite.js";
import type { DeliveryRow } from "../defs/types.js";

export class DeliveryLog {
  private readonly insert;
  private readonly list;

  constructor(private readonly db: DB) {
    this.insert = db.prepare(`
      INSERT INTO deliveries (cascade_id, source_event, source_instance, target_instance, target_action, wire_id, result_event, delivered_at)
      VALUES (@cascade_id, @source_event, @source_instance, @target_instance, @target_action, @wire_id, @result_event, @ts)
    `);
    this.list = db.prepare(`SELECT * FROM deliveries WHERE cascade_id = ? ORDER BY id ASC`);
  }

  record(args: {
    cascadeId: string;
    sourceEvent: number;
    sourceInstance: string;
    targetInstance: string;
    targetAction: string;
    wireId: string;
    resultEvent: number | null;
    now: number;
  }): void {
    this.insert.run({
      cascade_id: args.cascadeId,
      source_event: args.sourceEvent,
      source_instance: args.sourceInstance,
      target_instance: args.targetInstance,
      target_action: args.targetAction,
      wire_id: args.wireId,
      result_event: args.resultEvent,
      ts: args.now,
    });
  }

  forCascade(cascadeId: string): DeliveryRow[] {
    return this.list.all(cascadeId) as DeliveryRow[];
  }
}
