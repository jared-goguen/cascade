import { describe, it, expect } from "vitest";
import { makeEngineFromFixture } from "./helpers.js";
import type { MachineDefinition, MeshDefinition } from "../src/index.js";
import { StepBudgetExceededError } from "../src/engine/pump.js";

// Self-spawning machine to exercise step budget.
const looperDef: MachineDefinition = {
  type: "looper",
  version: 1,
  initialState: "go",
  states: ["go"],
  actions: { tick: { payload: { type: "object" } } },
  outcomes: { tock: { payload: { type: "object" } } },
  transitions: [{ from: "go", action: "tick", to: "go", outcome: "tock" }],
};

const mesh: MeshDefinition = {
  version: 1,
  wires: [
    { id: "loop", from: { type: "looper", outcome: "tock" }, to: { spawn: { type: "looper" }, action: "tick" } },
  ],
};

describe("step budget", () => {
  it("fails the cascade once budget is exceeded", () => {
    const { engine } = makeEngineFromFixture({ defs: { looper: looperDef }, mesh });
    expect(() => engine.dispatch({ rootType: "looper", action: "tick", payload: {} }))
      .toThrow(StepBudgetExceededError);
    // The cascade should be marked failed.
    // (We can't fetch cascadeId from a throw, but we can scan)
    const rows = engine.db.prepare("SELECT id, status FROM cascades").all() as Array<{ id: string; status: string }>;
    expect(rows.length).toBe(1);
    expect(rows[0]!.status).toBe("failed");
  });
});

describe("outbox drain", () => {
  it("processes deliveries one at a time and records them", () => {
    const emitter: MachineDefinition = {
      type: "emitter",
      version: 1,
      initialState: "idle",
      states: ["idle", "done"],
      actions: { fire: { payload: { type: "object" } } },
      outcomes: { boom: { payload: { type: "object" } } },
      transitions: [{ from: "idle", action: "fire", to: "done", outcome: "boom" }],
    };
    const sink: MachineDefinition = {
      type: "sink",
      version: 1,
      initialState: "open",
      states: ["open", "closed"],
      actions: { receive: { payload: { type: "object" } } },
      outcomes: {},
      transitions: [{ from: "open", action: "receive", to: "closed" }],
    };
    const m: MeshDefinition = {
      version: 1,
      wires: [{ id: "w", from: { type: "emitter", outcome: "boom" }, to: { spawn: { type: "sink" }, action: "receive" } }],
    };
    const { engine } = makeEngineFromFixture({ defs: { emitter, sink }, mesh: m });
    const r = engine.dispatch({ rootType: "emitter", action: "fire", payload: {} });
    const c = engine.getCascade(r.cascadeId)!;
    expect(c.status).toBe("idle");
    // step_count = number of deliveries processed (1 here).
    expect(c.step_count).toBe(1);
    const pending = engine.outbox.pendingCount(r.cascadeId);
    expect(pending).toBe(0);
  });
});
