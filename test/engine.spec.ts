import { describe, it, expect } from "vitest";
import { makeEngineFromFixture } from "./helpers.js";
import type { MachineDefinition, MeshDefinition } from "../src/index.js";

const trivialMachine: MachineDefinition = {
  type: "thing",
  version: 1,
  initialState: "a",
  states: ["a", "b", "c"],
  actions: {
    go: { payload: { type: "object", required: ["n"], properties: { n: { type: "integer" } } } },
    nudge: { payload: { type: "object" } },
  },
  outcomes: {
    moved: { payload: { type: "object", properties: { n: { type: "integer" } } } },
  },
  transitions: [
    { from: "a", action: "go", to: "b", outcome: "moved", outcomePayload: { n: { $from: "$.n" } } },
    { from: "b", action: "nudge", to: "c" },
  ],
};

const emptyMesh: MeshDefinition = { version: 1, wires: [] };

describe("engine.dispatch", () => {
  it("applies a transition and records events", () => {
    const { engine } = makeEngineFromFixture({ defs: { thing: trivialMachine }, mesh: emptyMesh });
    const r = engine.dispatch({ rootType: "thing", action: "go", payload: { n: 42 } });
    expect(r.accepted).toBe(true);
    const inst = engine.getInstance(r.instanceId)!;
    expect(inst.state).toBe("b");
    const events = engine.instances.events(r.instanceId);
    expect(events.map(e => e.kind)).toEqual(["action", "outcome"]);
    expect(JSON.parse(events[1]!.payload_json)).toEqual({ n: 42 });
  });

  it("rejects an action with no matching transition", () => {
    const { engine } = makeEngineFromFixture({ defs: { thing: trivialMachine }, mesh: emptyMesh });
    const r = engine.dispatch({ rootType: "thing", action: "go", payload: { n: 1 } });
    const r2 = engine.dispatch({ instanceId: r.instanceId, action: "go", payload: { n: 1 } });
    expect(r2.accepted).toBe(false);
    expect(r2.reason).toMatch(/no transition/);
    const events = engine.instances.events(r.instanceId);
    expect(events.some(e => e.kind === "rejected")).toBe(true);
  });

  it("rejects an action with invalid payload", () => {
    const { engine } = makeEngineFromFixture({ defs: { thing: trivialMachine }, mesh: emptyMesh });
    const r = engine.dispatch({ rootType: "thing", action: "go", payload: { wrong: true } });
    expect(r.accepted).toBe(false);
    expect(r.reason).toMatch(/payload invalid/);
  });
});
