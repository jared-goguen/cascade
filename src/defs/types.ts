// Shape of authored JSON config — kept deliberately close to the on-disk form.

export interface MachineDefinition {
  type: string;
  version: number;
  external?: boolean;
  initialState: string;
  states: string[];
  actions: Record<string, ActionPort>;
  outcomes: Record<string, OutcomePort>;
  transitions: Transition[];
}

export interface ActionPort {
  payload: JsonSchema;
}

export interface OutcomePort {
  payload: JsonSchema;
  setsState?: string;
}

export interface Transition {
  from: string;
  action: string;
  to: string;
  outcome?: string;
  outcomePayload?: PayloadExpression;
}

export interface MeshDefinition {
  version: number;
  wires: Wire[];
}

export interface Wire {
  id: string;
  from: { type: string; outcome: string };
  to: WireTo;
}

export type WireTo = {
  action: string;
  payload?: PayloadExpression;
} & (
  | { spawn: { type: string } }
  | { target: "trigger" | "self" }
  | { target: { byType: string; scope: "cascade" } }
  | { target: { byInstanceId: string } }
);

export type JsonSchema = Record<string, unknown>;

export type PayloadExpression =
  | Record<string, PayloadValue>
  | PayloadValue;

export type PayloadValue =
  | string
  | number
  | boolean
  | null
  | { $from: string; $reduce?: "sum" }
  | { $fromContext: "sourceInstanceId" | "sourceEventId" | "cascadeId" | "wireId" }
  | { [k: string]: PayloadValue };

// Runtime row shapes

export type CascadeStatus = "active" | "idle" | "failed";

export interface InstanceRow {
  id: string;
  machine_type: string;
  def_version: number;
  state: string;
  cascade_id: string;
  external: 0 | 1;
  created_at: number;
  updated_at: number;
  version: number;
}

export type EventKind = "action" | "outcome" | "external_outcome" | "rejected";

export interface InstanceEventRow {
  id: number;
  instance_id: string;
  seq: number;
  kind: EventKind;
  name: string;
  payload_json: string;
  from_state: string | null;
  to_state: string | null;
  created_at: number;
}

export interface CascadeRow {
  id: string;
  origin_type: string;
  origin_instance: string;
  status: CascadeStatus;
  step_count: number;
  created_at: number;
  updated_at: number;
}

export interface LineageRow {
  instance_id: string;
  triggering_event: number | null;
  triggering_instance: string | null;
  wire_id: string | null;
  created_at: number;
}

export interface PendingDeliveryRow {
  id: number;
  cascade_id: string;
  source_event: number;
  source_instance: string;
  source_outcome: string;
  outcome_payload: string;
  enqueued_at: number;
  delivered_at: number | null;
}

export interface DeliveryRow {
  id: number;
  cascade_id: string;
  source_event: number;
  source_instance: string;
  target_instance: string;
  target_action: string;
  wire_id: string;
  result_event: number | null;
  delivered_at: number;
}
