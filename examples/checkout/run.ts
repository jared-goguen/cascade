import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Engine } from "../../src/index.js";
import { MockStripe } from "../../src/bridges/mockStripe.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  const engine = Engine.open({
    defsDir: join(__dirname, "defs"),
    meshPath: join(__dirname, "mesh.json"),
    dbPath: ":memory:",
  });

  const mockStripe = new MockStripe(engine);

  engine.on("instanceSpawned", ev => {
    console.log(`[spawned] ${ev.machineType} ${ev.instanceId} initial=${ev.initialState} action=${ev.initialAction}`);
  });
  engine.on("outcomeEmitted", ev => {
    console.log(`[outcome] ${ev.machineType} ${ev.instanceId} → ${ev.outcome}`);
  });

  // 1. Originate the cascade.
  const submit = engine.dispatch({
    rootType: "checkout",
    action: "submit",
    payload: {
      lineItems: [
        { amount: 1000, currency: "usd" },
        { amount: 500, currency: "usd" },
      ],
      customerId: "cus_demo",
    },
  });
  console.log(`Cascade ${submit.cascadeId} started. Checkout instance: ${submit.instanceId}`);

  // 2. MockStripe was registered before dispatch; instanceSpawned events fired on
  //    nextTick after the spawn commit. Drain the microtask queue so the bridge
  //    has time to record the intent before we explicitly succeed it.
  await new Promise<void>(resolve => setImmediate(resolve));

  const pendingIntents = mockStripe.listPending();
  console.log(`MockStripe pending intents: ${pendingIntents.length}`);
  for (const intentId of pendingIntents) {
    console.log(`Simulating Stripe success for ${intentId}`);
    mockStripe.simulateSuccess(intentId);
  }

  // 3. After payment success cascades back, checkout is in 'paid'. Complete it.
  const checkout = engine.getInstance(submit.instanceId)!;
  console.log(`Checkout state after payment cascade: ${checkout.state}`);
  if (checkout.state === "paid") {
    engine.dispatch({
      instanceId: submit.instanceId,
      action: "complete",
      payload: { customerId: "cus_demo" },
    });
  }

  // 4. Print final cascade state.
  console.log("\n=== Final cascade state ===");
  const cascade = engine.getCascade(submit.cascadeId)!;
  console.log(`Cascade ${cascade.id}: status=${cascade.status} steps=${cascade.step_count}`);

  console.log("\n--- Instances ---");
  const allInstances = engine.db
    .prepare("SELECT id, machine_type, state FROM instances WHERE cascade_id = ? ORDER BY created_at ASC")
    .all(submit.cascadeId) as Array<{ id: string; machine_type: string; state: string }>;
  for (const inst of allInstances) {
    console.log(`  ${inst.machine_type.padEnd(14)} ${inst.id}  state=${inst.state}`);
  }

  console.log("\n--- Lineage ---");
  const lineage = engine.db
    .prepare(`
      SELECT l.instance_id, i.machine_type, l.triggering_instance, ti.machine_type AS trigger_type, l.wire_id
      FROM lineage l
      JOIN instances i ON i.id = l.instance_id
      LEFT JOIN instances ti ON ti.id = l.triggering_instance
      WHERE i.cascade_id = ?
      ORDER BY l.created_at ASC
    `)
    .all(submit.cascadeId) as Array<{ instance_id: string; machine_type: string; triggering_instance: string | null; trigger_type: string | null; wire_id: string | null }>;
  for (const row of lineage) {
    const trigger = row.triggering_instance ? `${row.trigger_type}/${row.triggering_instance}` : "(origin)";
    console.log(`  ${row.machine_type.padEnd(14)} <- ${trigger}  wire=${row.wire_id ?? "-"}`);
  }

  console.log("\n--- Deliveries (plane → machines) ---");
  const deliveries = engine.deliveries.forCascade(submit.cascadeId);
  for (const d of deliveries) {
    const src = engine.instances.get(d.source_instance)!;
    const tgt = engine.instances.get(d.target_instance)!;
    console.log(`  ${src.machine_type}.${d.source_event} → ${tgt.machine_type}.${d.target_action}  [${d.wire_id}]`);
  }

  console.log("\n--- Event log per instance ---");
  for (const inst of allInstances) {
    console.log(`  ${inst.machine_type} ${inst.id}:`);
    const events = engine.instances.events(inst.id);
    for (const e of events) {
      console.log(`    #${e.seq} ${e.kind} ${e.name}  ${e.from_state ?? "-"} → ${e.to_state ?? "-"}`);
    }
  }

  engine.close();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
