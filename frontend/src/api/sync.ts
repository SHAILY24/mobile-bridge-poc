import { api } from "./client";

export interface SyncOperation {
  idempotency_key: string;
  op: string;
  payload: Record<string, unknown>;
}

export interface SyncRequest {
  operations: SyncOperation[];
  client_last_sync_ts: string;
}

export interface SyncApplied {
  idempotency_key: string;
  server_id: number;
}

export interface SyncConflict {
  idempotency_key: string;
  reason: string;
}

export interface SyncPull {
  op: string;
  server_id: number;
  payload: Record<string, unknown>;
}

export interface SyncResponse {
  applied: SyncApplied[];
  conflicts: SyncConflict[];
  server_ts: string;
  pulls: SyncPull[];
}

export async function sync(body: SyncRequest): Promise<SyncResponse> {
  const r = await api.post<SyncResponse>("/api/sync", body);
  return r.data;
}
