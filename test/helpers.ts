import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Engine } from "../src/index.js";
import type { MachineDefinition, MeshDefinition } from "../src/index.js";

export interface FixtureFiles {
  defs: Record<string, MachineDefinition>;
  mesh: MeshDefinition;
}

export function makeEngineFromFixture(fx: FixtureFiles): { engine: Engine; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "cascade-test-"));
  const defsDir = join(dir, "defs");
  mkdirSync(defsDir);
  for (const [name, def] of Object.entries(fx.defs)) {
    writeFileSync(join(defsDir, `${name}.json`), JSON.stringify(def, null, 2));
  }
  const meshPath = join(dir, "mesh.json");
  writeFileSync(meshPath, JSON.stringify(fx.mesh, null, 2));
  const engine = Engine.open({ defsDir, meshPath, dbPath: ":memory:" });
  return { engine, dir };
}

// Returns a promise that resolves after the nextTick queue has drained — useful
// for waiting on engine event handlers fired post-commit.
export function drainNextTicks(): Promise<void> {
  return new Promise<void>(resolve => setImmediate(resolve));
}
