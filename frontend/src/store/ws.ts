import { useEffect, useRef, useState } from "react";

export interface TelemetryFrame {
  type: "telemetry";
  vin: string;
  ts: string;
  speed_kph: number;
  battery_soc: number;
}

export interface AlertFrame {
  type: "alert";
  vin: string;
  code: string;
  message: string;
}

export type WsFrame = TelemetryFrame | AlertFrame;

export type WsStatus = "idle" | "connecting" | "open" | "closed" | "error";

export interface UseTelemetryWs {
  status: WsStatus;
  lastError: string | null;
  frames: WsFrame[];
  latestAlert: AlertFrame | null;
  clearAlert: () => void;
}

/**
 * Connects to /ws/telemetry?token=... with exponential backoff.
 * In dev, Vite proxies the ws upgrade to the FastAPI backend.
 */
export function useTelemetryWs(token: string | null): UseTelemetryWs {
  const [status, setStatus] = useState<WsStatus>("idle");
  const [lastError, setLastError] = useState<string | null>(null);
  const [frames, setFrames] = useState<WsFrame[]>([]);
  const [latestAlert, setLatestAlert] = useState<AlertFrame | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<number | null>(null);
  const attemptsRef = useRef(0);
  const stoppedRef = useRef(false);

  useEffect(() => {
    if (!token) return;
    stoppedRef.current = false;

    const connect = (): void => {
      if (stoppedRef.current) return;
      setStatus("connecting");
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const host = window.location.host;
      const url = `${protocol}//${host}/ws/telemetry?token=${encodeURIComponent(token)}`;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch (e) {
        setStatus("error");
        setLastError(e instanceof Error ? e.message : "ws construct failed");
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        attemptsRef.current = 0;
        setStatus("open");
        setLastError(null);
      };
      ws.onmessage = (ev: MessageEvent<string>) => {
        try {
          const frame = JSON.parse(ev.data) as WsFrame;
          setFrames((prev) => {
            const next = [...prev, frame];
            return next.length > 200 ? next.slice(next.length - 200) : next;
          });
          if (frame.type === "alert") setLatestAlert(frame);
        } catch {
          // ignore malformed
        }
      };
      ws.onerror = () => {
        setStatus("error");
        setLastError("websocket error");
      };
      ws.onclose = () => {
        setStatus("closed");
        scheduleReconnect();
      };
    };

    const scheduleReconnect = (): void => {
      if (stoppedRef.current) return;
      attemptsRef.current += 1;
      const delay = Math.min(15_000, 500 * Math.pow(2, attemptsRef.current));
      reconnectRef.current = window.setTimeout(connect, delay);
    };

    connect();

    return () => {
      stoppedRef.current = true;
      if (reconnectRef.current) window.clearTimeout(reconnectRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [token]);

  const clearAlert = (): void => setLatestAlert(null);

  return { status, lastError, frames, latestAlert, clearAlert };
}
