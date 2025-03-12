import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";

export const BASE_URL = import.meta.env.DEV ? "" : "";
// Dev: Vite proxies /api to http://localhost:13760.
// Prod: same-origin via nginx.

export const api = axios.create({
  baseURL: BASE_URL,
  timeout: 8000,
});

let accessToken: string | null = null;
let refreshToken: string | null = null;
let onTokensRefreshed: ((t: { access: string; refresh: string; expires_in: number }) => void) | null = null;
let onAuthLost: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function setRefreshToken(token: string | null): void {
  refreshToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function onTokenRefresh(cb: typeof onTokensRefreshed): void {
  onTokensRefreshed = cb;
}

export function onAuthLostSet(cb: typeof onAuthLost): void {
  onAuthLost = cb;
}

// Request interceptor: attach bearer at send time. Avoids the race where a
// React query fires before the auth provider finishes plumbing the header.
api.interceptors.request.use((config) => {
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  } else {
    delete config.headers.Authorization;
  }
  return config;
});

// One in-flight refresh at a time. Other 401s wait on the same promise.
let refreshInFlight: Promise<string | null> | null = null;

async function runRefresh(): Promise<string | null> {
  if (!refreshToken) return null;
  try {
    const r = await axios.post(
      `${BASE_URL}/api/auth/refresh`,
      { refresh_token: refreshToken },
      { timeout: 8000 }
    );
    const data = r.data as { access_token: string; refresh_token: string; expires_in: number };
    accessToken = data.access_token;
    refreshToken = data.refresh_token;
    onTokensRefreshed?.({
      access: data.access_token,
      refresh: data.refresh_token,
      expires_in: data.expires_in,
    });
    return data.access_token;
  } catch {
    return null;
  }
}

// Response interceptor: on a 401 from any authed call, try to refresh once
// with the stored refresh token, then replay the original request. If the
// refresh itself fails, bubble up and let the auth store react.
api.interceptors.response.use(
  (r) => r,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retried?: boolean }) | undefined;
    const status = error.response?.status;
    const isRefreshCall = original?.url?.includes("/api/auth/refresh");
    const isLoginCall = original?.url?.includes("/api/auth/login");

    if (status === 401 && original && !original._retried && !isRefreshCall && !isLoginCall) {
      original._retried = true;
      if (!refreshInFlight) refreshInFlight = runRefresh();
      const newToken = await refreshInFlight;
      refreshInFlight = null;
      if (newToken) {
        original.headers = original.headers ?? {};
        (original.headers as Record<string, string>).Authorization = `Bearer ${newToken}`;
        return api(original);
      }
      // Refresh failed. Drop the session.
      accessToken = null;
      refreshToken = null;
      onAuthLost?.();
    }
    return Promise.reject(error);
  }
);

export interface ApiError {
  detail: string;
  code?: string;
  status: number;
}

export function toApiError(e: unknown): ApiError {
  if (e instanceof AxiosError) {
    const status = e.response?.status ?? 0;
    const data = e.response?.data as { detail?: string; code?: string } | undefined;
    return {
      detail: data?.detail ?? e.message ?? "Unknown error",
      code: data?.code,
      status,
    };
  }
  if (e instanceof Error) return { detail: e.message, status: 0 };
  return { detail: "Unknown error", status: 0 };
}
