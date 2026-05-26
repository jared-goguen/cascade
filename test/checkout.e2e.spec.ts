import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Engine } from "../src/index.js";
import { MockStripe } from "../src/bridges/mockStripe.js";
import { drainNextTicks } from "./helpers.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const examplesDir = join(__dirname, "..", "examples", "checkout");

describe("checkout cascade end-to-end", () => {
  it("flows from checkout.submit through subscription.activate", async () => {
    const engine = Engine.open({
      defsDir: join(examplesDir, "defs"),
      meshPath: join(examplesDir, "mesh.json"),
      dbPath: ":memory:",
    });

    const stripe = new MockStripe(engine);
    const r = engine.dispatch({
      rootType: "checkout",
      action: "submit",
      payload: {
        lineItems: [{ amount: 700, currency: "usd" }, { amount: 300, currency: "usd" }],
        customerId: "cus_test",
      },
    });
    await drainNextTicks();

    // After submit: checkout awaitingPayment, invoice finalized, payment processing.
    const checkout = engine.getInstance(r.instanceId)!;
    expect(checkout.state).toBe("awaitingPayment");
    const invoices = engine.instances.listByCascadeType(r.cascadeId, "invoice");
    expect(invoices.length).toBe(1);
    expect(invoices[0]!.state).toBe("finalized");
    const payments = engine.instances.listByCascadeType(r.cascadeId, "payment");
    expect(payments.length).toBe(1);
    expect(payments[0]!.state).toBe("processing");

    // Verify line-item sum was reduced.
    const finalizeEvents = engine.instances.events(invoices[0]!.id);
    const finalizeAction = finalizeEvents.find(e => e.kind === "action" && e.name === "finalize")!;
    expect(JSON.parse(finalizeAction.payload_json)).toEqual({ amount: 1000, currency: "usd" });

    // Simulate Stripe success → cascade continues to invoice.paid → checkout.paid.
    const intentId = stripe.intentFor(payments[0]!.id)!;
    stripe.simulateSuccess(intentId);

    expect(engine.getInstance(payments[0]!.id)!.state).toBe("succeeded");
    expect(engine.getInstance(invoices[0]!.id)!.state).toBe("paid");
    expect(engine.getInstance(r.instanceId)!.state).toBe("paid");

    // Complete the checkout → spawns subscription.
    engine.dispatch({ instanceId: r.instanceId, action: "complete", payload: { customerId: "cus_test" } });
    expect(engine.getInstance(r.instanceId)!.state).toBe("completed");
    const subs = engine.instances.listByCascadeType(r.cascadeId, "subscription");
    expect(subs.length).toBe(1);
    expect(subs[0]!.state).toBe("active");

    const cascade = engine.getCascade(r.cascadeId)!;
    expect(cascade.status).toBe("idle");
    expect(engine.outbox.pendingCount(r.cascadeId)).toBe(0);

    engine.close();
  });
});
