import { EventEmitter } from "node:events";

export interface EngineEvents {
  instanceSpawned: {
    cascadeId: string;
    instanceId: string;
    machineType: string;
    initialState: string;
    initialAction: string;
    actionPayload: unknown;
  };
  outcomeEmitted: {
    cascadeId: string;
    instanceId: string;
    machineType: string;
    outcome: string;
    payload: unknown;
  };
  rejected: {
    cascadeId: string | null;
    instanceId: string;
    action: string;
    reason: string;
  };
  cascadeStatusChanged: {
    cascadeId: string;
    status: "active" | "idle" | "failed";
  };
}

export class TypedEmitter {
  private readonly em = new EventEmitter();

  on<K extends keyof EngineEvents>(name: K, handler: (payload: EngineEvents[K]) => void): void {
    this.em.on(name, handler);
  }

  emit<K extends keyof EngineEvents>(name: K, payload: EngineEvents[K]): void {
    this.em.emit(name, payload);
  }
}
