import { api } from "./client";

export interface NotifyRequest {
  device_id: number;
  title: string;
  body: string;
  silent: boolean;
}

export interface NotifyResponse {
  dispatched: boolean;
  provider: "apns" | "fcm" | string;
  simulated: boolean;
}

export async function notify(body: NotifyRequest): Promise<NotifyResponse> {
  const r = await api.post<NotifyResponse>("/api/notify", body);
  return r.data;
}
