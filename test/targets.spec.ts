import { describe, it, expect } from "vitest";
import { makeEngineFromFixture } from "./helpers.js";
import type { MachineDefinition, MeshDefinition } from "../src/index.js";

const parentDef: MachineDefinition = {
  type: "parent",
  version: 1,
  initialState: "idle",
  states: ["idle", "ack"],
  actions: {
    start: { payload: { type: "object" } },
    childDone: { payload: { type: "object" } },
  },
  outcomes: { started: { payload: { type: "object" } } },
  transitions: [
    { from: "idle", action: "start", to: "ack", outcome: "started" },
    { from: "ack", action: "childDone", to: "ack" },
  ],
};

const childDef: MachineDefinition = {
  type: "child",
  version: 1,
  initialState: "running",
  states: ["running", "complete"],
  actions: {
    run: { payload: { type: "object" } },
  },
  outcomes: { finished: { payload: { type: "object" } } },
  transitions: [{ from: "running", action: "run", to: "complete", outcome: "finished" }],
};

describe("target: trigger", () => {
  it("routes outcome back to the instance that spawned the source", () => {
    const mesh: MeshDefinition = {
      version: 1,
      wires: [
        { id: "spawn-child", from: { type: "parent", outcome: "started" }, to: { spawn: { type: "child" }, action: "run" } },
        { id: "ack-parent", from: { type: "child", outcome: "finished" }, to: { target: "trigger", action: "childDone" } },
      ],
    };
    const { engine } = makeEngineFromFixture({ defs: { parent: parentDef, child: childDef }, mesh });
    const r = engine.dispatch({ rootType: "parent", action: "start", payload: {} });
    const parent = engine.getInstance(r.instanceId)!;
    expect(parent.state).toBe("ack");
    const children = engine.instances.listByCascadeType(r.cascadeId, "child");
    expect(children.length).toBe(1);
    expect(children[0]!.state).toBe("complete");
  });
});

describe("target: byType", () => {
  it("errors when ambiguous", () => {
    // Spawn two children, then try to byType-target child — should fail.
    const mesh: MeshDefinition = {
      version: 1,
      wires: [
        { id: "s1", from: { type: "parent", outcome: "started" }, to: { spawn: { type: "child" }, action: "run" } },
        { id: "s2", from: { type: "parent", outcome: "started" }, to: { spawn: { type: "child" }, action: "run" } },
        { id: "ambig", from: { type: "child", outcome: "finished" }, to: { target: { byType: "parent", scope: "cascade" }, action: "childDone" } },
      ],
    };
    const { engine } = makeEngineFromFixture({ defs: { parent: parentDef, child: childDef }, mesh });
    // byType: "parent" is unique (only one parent), so should NOT fail.
    // Let's flip to byType: "child" which IS ambiguous after spawning two.
    expect(() => engine.dispatch({ rootType: "parent", action: "start", payload: {} })).not.toThrow();
    // Now create an explicit ambiguous case:
    const ambigMesh: MeshDefinition = {
      version: 1,
      wires: [
        { id: "s1", from: { type: "parent", outcome: "started" }, to: { spawn: { type: "child" }, action: "run" } },
        { id: "s2", from: { type: "parent", outcome: "started" }, to: { spawn: { type: "child" }, action: "run" } },
        { id: "self-target-child", from: { type: "child", outcome: "finished" }, to: { target: { byType: "child", scope: "cascade" }, action: "run" } },
      ],
    };
    const fx2 = makeEngineFromFixture({ defs: { parent: parentDef, child: childDef }, mesh: ambigMesh });
    expect(() => fx2.engine.dispatch({ rootType: "parent", action: "start", payload: {} }))
      .toThrow(/ambiguous|TargetResolutionError/);
  });
});
