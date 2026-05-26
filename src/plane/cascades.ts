import type { DB } from "../store/sqlite.js";
import type { CascadeRow, CascadeStatus } from "../defs/types.js";

export class CascadeStore {
  private readonly insert;
  private readonly get;
  private readonly setStatus;
  private readonly bumpStep;

  constructor(private readonly db: DB) {
    this.insert = db.prepare(`
      INSERT INTO cascades (id, origin_type, origin_instance, status, step_count, created_at, updated_at)
      VALUES (@id, @origin_type, @origin_instance, 'active', 0, @ts, @ts)
    `);
    this.get = db.prepare(`SELECT * FROM cascades WHERE id = ?`);
    this.setStatus = db.prepare(`UPDATE cascades SET status = @status, updated_at = @ts WHERE id = @id`);
    this.bumpStep = db.prepare(`
      UPDATE cascades SET step_count = step_count + 1, updated_at = @ts WHERE id = @id
    `);
  }

  create(args: { id: string; originType: string; originInstance: string; now: number }): void {
    this.insert.run({
      id: args.id,
      origin_type: args.originType,
      origin_instance: args.originInstance,
      ts: args.now,
    });
  }

  fetch(id: string): CascadeRow | undefined {
    return this.get.get(id) as CascadeRow | undefined;
  }

  updateStatus(id: string, status: CascadeStatus, now: number): void {
    this.setStatus.run({ id, status, ts: now });
  }

  incrementStep(id: string, now: number): void {
    this.bumpStep.run({ id, ts: now });
  }
}
