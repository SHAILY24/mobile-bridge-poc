import { api } from "./client";

export interface RegisterDeviceRequest {
  platform: "ios" | "android";
  device_token: string;
  app_version: string;
}

export interface RegisterDeviceResponse {
  device_id: number;
  registered_at: string;
}

export async function registerDevice(
  body: RegisterDeviceRequest
): Promise<RegisterDeviceResponse> {
  const r = await api.post<RegisterDeviceResponse>("/api/devices/register", body);
  return r.data;
}
