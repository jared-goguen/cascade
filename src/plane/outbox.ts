import type { DB } from "../store/sqlite.js";
import type { PendingDeliveryRow } from "../defs/types.js";

export class Outbox {
  private readonly enqueueStmt;
  private readonly nextUndelivered;
  private readonly markDelivered;
  private readonly countUndelivered;

  constructor(private readonly db: DB) {
    this.enqueueStmt = db.prepare(`
      INSERT INTO pending_deliveries (cascade_id, source_event, source_instance, source_outcome, outcome_payload, enqueued_at)
      VALUES (@cascade_id, @source_event, @source_instance, @source_outcome, @outcome_payload, @ts)
    `);
    this.nextUndelivered = db.prepare(`
      SELECT * FROM pending_deliveries
      WHERE cascade_id = ? AND delivered_at IS NULL
      ORDER BY enqueued_at ASC, id ASC
      LIMIT 1
    `);
    this.markDelivered = db.prepare(`UPDATE pending_deliveries SET delivered_at = @ts WHERE id = @id`);
    this.countUndelivered = db.prepare(`
      SELECT COUNT(*) AS n FROM pending_deliveries WHERE cascade_id = ? AND delivered_at IS NULL
    `);
  }

  enqueue(args: {
    cascadeId: string;
    sourceEvent: number;
    sourceInstance: string;
    sourceOutcome: string;
    outcomePayload: unknown;
    now: number;
  }): number {
    const r = this.enqueueStmt.run({
      cascade_id: args.cascadeId,
      source_event: args.sourceEvent,
      source_instance: args.sourceInstance,
      source_outcome: args.sourceOutcome,
      outcome_payload: JSON.stringify(args.outcomePayload ?? null),
      ts: args.now,
    });
    return Number(r.lastInsertRowid);
  }

  next(cascadeId: string): PendingDeliveryRow | undefined {
    return this.nextUndelivered.get(cascadeId) as PendingDeliveryRow | undefined;
  }

  markDone(id: number, now: number): void {
    this.markDelivered.run({ id, ts: now });
  }

  pendingCount(cascadeId: string): number {
    const r = this.countUndelivered.get(cascadeId) as { n: number };
    return r.n;
  }
}
