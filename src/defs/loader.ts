import { readdirSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import AjvImport, { type ValidateFunction } from "ajv";
import addFormatsImport from "ajv-formats";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const AjvCtor: any = (AjvImport as any)?.default ?? AjvImport;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const addFormatsFn: any = (addFormatsImport as any)?.default ?? addFormatsImport;
import type { MachineDefinition, MeshDefinition } from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export class DefLoadError extends Error {
  constructor(message: string, readonly path?: string) {
    super(message);
    this.name = "DefLoadError";
  }
}

interface Validators {
  machine: ValidateFunction;
  mesh: ValidateFunction;
}

function buildValidators(): Validators {
  const ajv = new AjvCtor({ allErrors: true, strict: false });
  addFormatsFn(ajv);
  const machineSchema = JSON.parse(readFileSync(join(__dirname, "schemas", "machine.schema.json"), "utf8"));
  const meshSchema = JSON.parse(readFileSync(join(__dirname, "schemas", "mesh.schema.json"), "utf8"));
  return {
    machine: ajv.compile(machineSchema) as ValidateFunction,
    mesh: ajv.compile(meshSchema) as ValidateFunction,
  };
}

export interface LoadedDefs {
  machines: Map<string, MachineDefinition>;
  mesh: MeshDefinition;
}

export function loadDefs(defsDir: string, meshPath: string): LoadedDefs {
  const validators = buildValidators();
  const machines = new Map<string, MachineDefinition>();

  for (const file of readdirSync(defsDir)) {
    if (extname(file) !== ".json") continue;
    const path = join(defsDir, file);
    const raw = readFileSync(path, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new DefLoadError(`Invalid JSON: ${(err as Error).message}`, path);
    }
    if (!validators.machine(parsed)) {
      throw new DefLoadError(
        `Machine def failed validation: ${JSON.stringify(validators.machine.errors)}`,
        path,
      );
    }
    const def = parsed as MachineDefinition;
    validateMachineInternal(def, path);
    if (machines.has(def.type)) {
      throw new DefLoadError(`Duplicate machine type: ${def.type}`, path);
    }
    machines.set(def.type, def);
  }

  const meshRaw = readFileSync(meshPath, "utf8");
  let meshParsed: unknown;
  try {
    meshParsed = JSON.parse(meshRaw);
  } catch (err) {
    throw new DefLoadError(`Invalid JSON: ${(err as Error).message}`, meshPath);
  }
  if (!validators.mesh(meshParsed)) {
    throw new DefLoadError(
      `Mesh def failed validation: ${JSON.stringify(validators.mesh.errors)}`,
      meshPath,
    );
  }
  const mesh = meshParsed as MeshDefinition;
  validateMeshAgainstMachines(mesh, machines, meshPath);

  return { machines, mesh };
}

function validateMachineInternal(def: MachineDefinition, path: string): void {
  const states = new Set(def.states);
  if (!states.has(def.initialState)) {
    throw new DefLoadError(`initialState '${def.initialState}' not in states[]`, path);
  }
  for (const [name, port] of Object.entries(def.outcomes)) {
    if (port.setsState !== undefined && !states.has(port.setsState)) {
      throw new DefLoadError(`outcome '${name}' setsState '${port.setsState}' not in states[]`, path);
    }
  }
  for (const t of def.transitions) {
    if (!states.has(t.from)) throw new DefLoadError(`transition.from '${t.from}' not in states[]`, path);
    if (!states.has(t.to)) throw new DefLoadError(`transition.to '${t.to}' not in states[]`, path);
    if (!(t.action in def.actions)) throw new DefLoadError(`transition.action '${t.action}' not in actions{}`, path);
    if (t.outcome !== undefined && !(t.outcome in def.outcomes)) {
      throw new DefLoadError(`transition.outcome '${t.outcome}' not in outcomes{}`, path);
    }
  }
}

function validateMeshAgainstMachines(
  mesh: MeshDefinition,
  machines: Map<string, MachineDefinition>,
  path: string,
): void {
  const wireIds = new Set<string>();
  for (const wire of mesh.wires) {
    if (wireIds.has(wire.id)) throw new DefLoadError(`Duplicate wire id: ${wire.id}`, path);
    wireIds.add(wire.id);

    const srcDef = machines.get(wire.from.type);
    if (!srcDef) throw new DefLoadError(`wire '${wire.id}': unknown source type '${wire.from.type}'`, path);
    if (!(wire.from.outcome in srcDef.outcomes)) {
      throw new DefLoadError(`wire '${wire.id}': source outcome '${wire.from.outcome}' not in ${wire.from.type}.outcomes`, path);
    }

    const targetType = "spawn" in wire.to ? wire.to.spawn.type : resolveTargetType(wire);
    if (targetType !== null) {
      const tgtDef = machines.get(targetType);
      if (!tgtDef) throw new DefLoadError(`wire '${wire.id}': unknown target type '${targetType}'`, path);
      if (!(wire.to.action in tgtDef.actions)) {
        throw new DefLoadError(`wire '${wire.id}': action '${wire.to.action}' not in ${targetType}.actions`, path);
      }
    }
  }
}

function resolveTargetType(wire: import("./types.js").Wire): string | null {
  if ("spawn" in wire.to) return wire.to.spawn.type;
  if ("target" in wire.to) {
    const t = wire.to.target;
    if (typeof t === "object" && "byType" in t) return t.byType;
  }
  return null;
}
