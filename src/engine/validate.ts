// eslint-disable-next-line @typescript-eslint/no-explicit-any
import AjvImport, { type ValidateFunction } from "ajv";
import addFormatsImport from "ajv-formats";
import type { MachineDefinition } from "../defs/types.js";

// NodeNext synthesizes the default differently than TS sees it; resolve at runtime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const AjvCtor: any = (AjvImport as any)?.default ?? AjvImport;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const addFormatsFn: any = (addFormatsImport as any)?.default ?? addFormatsImport;

export class PayloadValidator {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly ajv: any;
  private readonly cache = new Map<string, ValidateFunction>();

  constructor() {
    this.ajv = new AjvCtor({ allErrors: true, strict: false });
    addFormatsFn(this.ajv);
  }

  validateAction(def: MachineDefinition, action: string, payload: unknown): { ok: true } | { ok: false; errors: string } {
    const port = def.actions[action];
    if (!port) return { ok: false, errors: `unknown action '${action}' for ${def.type}` };
    return this.run(`${def.type}.action.${action}`, port.payload, payload);
  }

  validateOutcome(def: MachineDefinition, outcome: string, payload: unknown): { ok: true } | { ok: false; errors: string } {
    const port = def.outcomes[outcome];
    if (!port) return { ok: false, errors: `unknown outcome '${outcome}' for ${def.type}` };
    return this.run(`${def.type}.outcome.${outcome}`, port.payload, payload);
  }

  private run(key: string, schema: Record<string, unknown>, payload: unknown): { ok: true } | { ok: false; errors: string } {
    let v = this.cache.get(key);
    if (!v) {
      v = this.ajv.compile(schema) as ValidateFunction;
      this.cache.set(key, v);
    }
    const fn = v!;
    const ok = fn(payload);
    if (ok) return { ok: true };
    return { ok: false, errors: this.ajv.errorsText(fn.errors) };
  }
}
