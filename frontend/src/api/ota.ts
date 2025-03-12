import { api } from "./client";

export interface OtaManifest {
  update_available: boolean;
  target_version: string;
  delta_url: string;
  size_bytes: number;
  sha256: string;
}

export async function getManifest(
  vin: string,
  current_version: string
): Promise<OtaManifest> {
  const params = new URLSearchParams({ vin, current_version });
  const r = await api.get<OtaManifest>(`/api/ota/manifest?${params.toString()}`);
  return r.data;
}
