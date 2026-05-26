import { describe, it, expect } from "vitest";
import { makeEngineFromFixture } from "./helpers.js";
import type { MachineDefinition, MeshDefinition } from "../src/index.js";

const emitter: MachineDefinition = {
  type: "emitter",
  version: 1,
  initialState: "idle",
  states: ["idle", "done"],
  actions: { fire: { payload: { type: "object" } } },
  outcomes: { boom: { payload: { type: "object" } } },
  transitions: [{ from: "idle", action: "fire", to: "done", outcome: "boom" }],
};

const sinkDef: MachineDefinition = {
  type: "sink",
  version: 1,
  initialState: "open",
  states: ["open", "closed"],
  actions: { receive: { payload: { type: "object" } } },
  outcomes: {},
  transitions: [{ from: "open", action: "receive", to: "closed" }],
};

describe("mesh wiring", () => {
  it("fires all matching wires in declaration order", () => {
    const mesh: MeshDefinition = {
      version: 1,
      wires: [
        { id: "w1", from: { type: "emitter", outcome: "boom" }, to: { spawn: { type: "sink" }, action: "receive" } },
        { id: "w2", from: { type: "emitter", outcome: "boom" }, to: { spawn: { type: "sink" }, action: "receive" } },
      ],
    };
    const { engine } = makeEngineFromFixture({ defs: { emitter, sink: sinkDef }, mesh });
    const r = engine.dispatch({ rootType: "emitter", action: "fire", payload: {} });
    const sinks = engine.instances.listByCascadeType(r.cascadeId, "sink");
    expect(sinks.length).toBe(2);
    const deliveries = engine.deliveries.forCascade(r.cascadeId);
    expect(deliveries.map(d => d.wire_id)).toEqual(["w1", "w2"]);
  });
});
