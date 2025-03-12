import { api } from "./client";

export interface LoginRequest {
  username: string;
  password: string;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
  expires_in: number;
}

export interface MeResponse {
  user_id: number;
  username: string;
  role: "fleet-driver" | "fleet-admin" | string;
}

export async function login(body: LoginRequest): Promise<TokenResponse> {
  const r = await api.post<TokenResponse>("/api/auth/login", body);
  return r.data;
}

export async function refresh(refresh_token: string): Promise<TokenResponse> {
  const r = await api.post<TokenResponse>("/api/auth/refresh", { refresh_token });
  return r.data;
}

export async function me(): Promise<MeResponse> {
  const r = await api.get<MeResponse>("/api/auth/me");
  return r.data;
}
