import type { Engine } from "../engine/index.js";

interface PendingIntent {
  paymentInstanceId: string;
  cascadeId: string;
  amount: number;
  currency: string;
}

/**
 * Mock Stripe bridge. Subscribes to engine instanceSpawned events; when a payment
 * machine is spawned, records the pending intent and exposes simulateSuccess/simulateFailure
 * to drive the proxy instance via engine.deliverExternalOutcome.
 */
export class MockStripe {
  private readonly pending = new Map<string, PendingIntent>();
  private intentCounter = 0;
  private readonly autoSucceed: boolean;

  constructor(private readonly engine: Engine, opts: { autoSucceed?: boolean } = {}) {
    this.autoSucceed = opts.autoSucceed ?? false;
    engine.on("instanceSpawned", ({ instanceId, machineType, actionPayload, cascadeId }) => {
      if (machineType !== "payment") return;
      const payload = actionPayload as { amount: number; currency: string };
      const intentId = this.nextIntentId();
      this.pending.set(intentId, {
        paymentInstanceId: instanceId,
        cascadeId,
        amount: payload.amount,
        currency: payload.currency,
      });
      // Engine fired this on process.nextTick after commit, so callbacks are safe.
      if (this.autoSucceed) {
        process.nextTick(() => this.simulateSuccess(intentId));
      }
    });
  }

  private nextIntentId(): string {
    this.intentCounter += 1;
    return `pi_mock_${Date.now()}_${this.intentCounter}`;
  }

  listPending(): string[] {
    return [...this.pending.keys()];
  }

  intentFor(paymentInstanceId: string): string | undefined {
    for (const [id, p] of this.pending) {
      if (p.paymentInstanceId === paymentInstanceId) return id;
    }
    return undefined;
  }

  simulateSuccess(intentId: string): void {
    const intent = this.pending.get(intentId);
    if (!intent) throw new Error(`Unknown intent: ${intentId}`);
    this.pending.delete(intentId);
    this.engine.deliverExternalOutcome({
      instanceId: intent.paymentInstanceId,
      outcome: "succeeded",
      payload: { paymentIntentId: intentId },
    });
  }

  simulateFailure(intentId: string, reason: string): void {
    const intent = this.pending.get(intentId);
    if (!intent) throw new Error(`Unknown intent: ${intentId}`);
    this.pending.delete(intentId);
    this.engine.deliverExternalOutcome({
      instanceId: intent.paymentInstanceId,
      outcome: "failed",
      payload: { paymentIntentId: intentId, reason },
    });
  }
}
