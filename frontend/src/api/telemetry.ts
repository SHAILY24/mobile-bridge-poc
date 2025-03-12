import { api } from "./client";

export interface TelemetryEvent {
  ts: string;
  speed_kph: number;
  battery_soc: number;
  lat: number;
  lon: number;
  fault_codes: string[];
}

export interface IngestRequest {
  vin: string;
  events: TelemetryEvent[];
}

export interface IngestResponse {
  accepted: number;
  queued: number;
}

export interface VehicleSummary {
  vin: string;
  model: string;
  last_seen: string;
  battery_soc: number;
}

export interface Trip {
  trip_id: number;
  start_ts: string;
  end_ts: string;
  distance_km: number;
}

export interface TripPage {
  trips: Trip[];
  next_cursor: string | null;
}

export async function ingest(body: IngestRequest): Promise<IngestResponse> {
  const r = await api.post<IngestResponse>("/api/telemetry/ingest", body);
  return r.data;
}

export async function getVehicle(vin: string): Promise<VehicleSummary> {
  const r = await api.get<VehicleSummary>(`/api/vehicle/${encodeURIComponent(vin)}`);
  return r.data;
}

export async function getTrips(
  vin: string,
  cursor?: string,
  limit = 20
): Promise<TripPage> {
  const params = new URLSearchParams();
  if (cursor) params.set("cursor", cursor);
  params.set("limit", String(limit));
  const r = await api.get<TripPage>(
    `/api/vehicle/${encodeURIComponent(vin)}/trips?${params.toString()}`
  );
  return r.data;
}
