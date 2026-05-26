import type { MachineDefinition, Transition } from "../defs/types.js";

export interface TransitionMatch {
  transition: Transition;
}

export function findTransition(
  def: MachineDefinition,
  fromState: string,
  action: string,
): TransitionMatch | null {
  for (const t of def.transitions) {
    if (t.from === fromState && t.action === action) return { transition: t };
  }
  return null;
}
