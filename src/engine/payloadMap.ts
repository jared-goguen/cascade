import type { PayloadExpression, PayloadValue } from "../defs/types.js";

export interface MappingContext {
  sourceInstanceId: string;
  sourceEventId: number;
  cascadeId: string;
  wireId: string;
}

export function evaluate(expr: PayloadExpression | undefined, input: unknown, ctx: MappingContext): unknown {
  if (expr === undefined) return input;
  return evalValue(expr as PayloadValue, input, ctx);
}

function evalValue(node: PayloadValue, input: unknown, ctx: MappingContext): unknown {
  if (node === null) return null;
  if (typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map(n => evalValue(n as PayloadValue, input, ctx));

  if ("$from" in node) {
    const path = (node as { $from: string }).$from;
    const reduce = (node as { $reduce?: "sum" }).$reduce;
    const picked = pickPath(input, path);
    if (reduce === "sum") return sum(picked);
    return picked;
  }
  if ("$fromContext" in node) {
    const k = (node as { $fromContext: keyof MappingContext }).$fromContext;
    return ctx[k];
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    out[k] = evalValue(v as PayloadValue, input, ctx);
  }
  return out;
}

function sum(v: unknown): number {
  if (Array.isArray(v)) return v.reduce<number>((acc, x) => acc + (typeof x === "number" ? x : 0), 0);
  if (typeof v === "number") return v;
  return 0;
}

type Tok =
  | { kind: "key"; name: string }
  | { kind: "index"; idx: number }
  | { kind: "wildcard" };

// Minimal JSONPath: $, .key, [n], [*]. Wildcard fans out to an array of values for remaining tokens.
export function pickPath(input: unknown, path: string): unknown {
  if (!path.startsWith("$")) throw new Error(`Path must start with $: ${path}`);
  const tokens = tokenize(path.slice(1));
  return descend(input, tokens, 0);
}

function descend(current: unknown, tokens: Tok[], i: number): unknown {
  if (i >= tokens.length) return current;
  if (current === null || current === undefined) return undefined;
  const tok = tokens[i]!;
  if (tok.kind === "key") {
    if (typeof current !== "object" || Array.isArray(current)) return undefined;
    return descend((current as Record<string, unknown>)[tok.name], tokens, i + 1);
  }
  if (tok.kind === "index") {
    if (!Array.isArray(current)) return undefined;
    return descend(current[tok.idx], tokens, i + 1);
  }
  // wildcard
  if (!Array.isArray(current)) return undefined;
  return current.map(el => descend(el, tokens, i + 1));
}

function tokenize(rest: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < rest.length) {
    const ch = rest[i]!;
    if (ch === ".") {
      i++;
      let name = "";
      while (i < rest.length && rest[i] !== "." && rest[i] !== "[") name += rest[i++];
      if (!name) throw new Error(`Empty key after . at ${i}`);
      out.push({ kind: "key", name });
    } else if (ch === "[") {
      const end = rest.indexOf("]", i);
      if (end < 0) throw new Error(`Unclosed [ in path`);
      const inner = rest.slice(i + 1, end);
      if (inner === "*") out.push({ kind: "wildcard" });
      else {
        const n = Number(inner);
        if (!Number.isInteger(n)) throw new Error(`Invalid array index: ${inner}`);
        out.push({ kind: "index", idx: n });
      }
      i = end + 1;
    } else {
      throw new Error(`Unexpected character at ${i}: ${ch}`);
    }
  }
  return out;
}
