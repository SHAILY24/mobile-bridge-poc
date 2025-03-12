import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNowStrict } from "date-fns";
import { useAuth } from "../store/auth";
import { useTelemetryWs, type TelemetryFrame } from "../store/ws";
import { getVehicle } from "../api/telemetry";
import { OfflineBanner } from "../components/OfflineBanner";
import { ExplainBox } from "../components/ExplainBox";
import { toApiError } from "../api/client";

const SEEDED_VINS = [
  "1ZVBP8AM5C0000001",  // Compact EV
  "2T1BURHE0J0000002",  // Mid-size Sedan
  "3VWLL7AJ9B0000003",  // Crossover EV
];

interface VinState {
  vin: string;
  last_seen: string | null;
  speed_kph: number | null;
  battery_soc: number | null;
  model: string | null;
}

function mergeFrames(frames: TelemetryFrame[]): Map<string, VinState> {
  const map = new Map<string, VinState>();
  for (const v of SEEDED_VINS) {
    map.set(v, { vin: v, last_seen: null, speed_kph: null, battery_soc: null, model: null });
  }
  for (const f of frames) {
    const prev = map.get(f.vin) ?? {
      vin: f.vin,
      last_seen: null,
      speed_kph: null,
      battery_soc: null,
      model: null,
    };
    map.set(f.vin, {
      ...prev,
      last_seen: f.ts,
      speed_kph: f.speed_kph,
      battery_soc: f.battery_soc,
    });
  }
  return map;
}

function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

export function Dashboard() {
  const { auth, me, loginError, backendOffline, demoLogin, loggingIn } = useAuth();
  const token = auth?.access_token ?? null;
  const now = useNow();

  const { status, lastError, frames, latestAlert, clearAlert } = useTelemetryWs(token);

  const vehicleQuery = useQuery({
    queryKey: ["vehicles", "seeded", !!token],
    enabled: !!token,
    queryFn: async () => {
      const results = await Promise.allSettled(SEEDED_VINS.map((v) => getVehicle(v)));
      return results.map((r, i) => {
        if (r.status === "fulfilled") return r.value;
        const vin = SEEDED_VINS[i] ?? "unknown";
        return { vin, model: "unknown", last_seen: "", battery_soc: 0, _err: toApiError(r.reason) };
      });
    },
  });

  const telemetryFrames = useMemo(
    () => frames.filter((f): f is TelemetryFrame => f.type === "telemetry"),
    [frames]
  );
  const merged = useMemo(() => mergeFrames(telemetryFrames), [telemetryFrames]);

  const vehicleFetchFailedAll =
    vehicleQuery.isSuccess &&
    vehicleQuery.data.every((v) => (v as { _err?: unknown })._err);

  const secondsLeft = auth ? Math.max(0, Math.floor((auth.expires_at - now) / 1000)) : 0;
  const minutesLeft = Math.floor(secondsLeft / 60);
  const sLeft = secondsLeft % 60;

  return (
    <div>
      <h1>Dashboard</h1>

      {backendOffline && <OfflineBanner message={loginError ?? undefined} />}

      {!auth && (
        <div className="panel">
          <p style={{ marginTop: 0 }}>
            This tab has no demo session yet, so the authenticated endpoints will
            refuse requests. Click <b>Start demo session</b> in the top-right nav
            to issue a short-lived JWT. That also opens the WebSocket at{" "}
            <code>/ws/telemetry</code>.
          </p>
          <button className="primary" onClick={demoLogin} disabled={loggingIn}>
            {loggingIn ? "Starting..." : "Start demo session"}
          </button>
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            Seeded credentials are <code>demo / demo</code> (role:{" "}
            <code>fleet-driver</code>) and <code>admin / admin</code> (role:{" "}
            <code>fleet-admin</code>).
          </p>
        </div>
      )}

      {latestAlert && (
        <div className="alert-banner">
          <b>Alert [{latestAlert.code}]</b> {latestAlert.vin}: {latestAlert.message}{" "}
          <button onClick={clearAlert} style={{ marginLeft: 8 }}>
            Dismiss
          </button>
        </div>
      )}

      <ExplainBox>
        <ul>
          <li>
            A <b>WebSocket</b> is a long-lived connection the server can push
            messages down without being asked again.
          </li>
          <li>
            This page opens one to <code>/ws/telemetry</code> and renders every
            frame as it arrives. Count shows frames buffered this session.
          </li>
        </ul>
      </ExplainBox>

      <div className="grid-2">
        <div className="panel">
          <h3>
            <span
              className={`status-dot ${
                status === "open" ? "on" : status === "connecting" ? "warn" : "off"
              }`}
            />
            WebSocket /ws/telemetry
          </h3>
          <p className="muted" style={{ margin: "4px 0 8px" }}>
            State: <b>{status}</b>
            {lastError ? (
              <>
                {" "}
                · last error: <code>{lastError}</code>
              </>
            ) : null}
            <br />
            Frames buffered: {frames.length}
          </p>
        </div>
        <div className="panel">
          <h3>Session</h3>
          {auth ? (
            <p className="muted" style={{ margin: "4px 0" }}>
              User: <b style={{ color: "var(--fg)" }}>{auth.username}</b>
              {me ? (
                <>
                  {" "}
                  · role: <code>{me.role}</code> · id: <code>{me.user_id}</code>
                </>
              ) : null}
              <br />
              Access token expires in{" "}
              <b>
                {minutesLeft}m {sLeft.toString().padStart(2, "0")}s
              </b>
              . A refresh runs automatically 60 seconds before expiry.
            </p>
          ) : (
            <p className="muted" style={{ margin: "4px 0" }}>
              No session. Authed endpoints will return 401 until{" "}
              <b>Start demo session</b> is clicked.
            </p>
          )}
        </div>
      </div>

      <ExplainBox>
        <ul>
          <li>
            Each vehicle publishes <b>telemetry</b> frames — speed, battery
            state of charge, location — every few seconds.
          </li>
          <li>
            This table merges the latest live frame per VIN with the
            persisted snapshot from <code>GET /api/vehicle/&#123;vin&#125;</code>.
          </li>
          <li>Rows update in place as new frames arrive.</li>
        </ul>
      </ExplainBox>

      <div className="panel">
        <h2>Fleet</h2>
        {vehicleFetchFailedAll && (
          <OfflineBanner message="Vehicle snapshot endpoint returned errors for every seeded VIN. WebSocket frames will still render if the stream is up." />
        )}
        <table>
          <thead>
            <tr>
              <th>VIN</th>
              <th>Model</th>
              <th>Last seen</th>
              <th>Speed (kph)</th>
              <th>Battery SoC</th>
            </tr>
          </thead>
          <tbody>
            {[...merged.values()].map((v) => {
              const summary = vehicleQuery.data?.find(
                (s) => s.vin === v.vin
              ) as (VinState & { _err?: unknown }) | undefined;
              const model = summary?.model && summary.model !== "unknown" ? summary.model : "—";
              const ls = v.last_seen ?? summary?.last_seen ?? null;
              const soc = v.battery_soc ?? summary?.battery_soc ?? null;
              return (
                <tr key={v.vin}>
                  <td>
                    <code>{v.vin}</code>
                  </td>
                  <td>{model}</td>
                  <td>
                    {ls
                      ? `${formatDistanceToNowStrict(new Date(ls))} ago`
                      : <span className="muted">never</span>}
                  </td>
                  <td>{v.speed_kph !== null ? v.speed_kph.toFixed(1) : <span className="muted">—</span>}</td>
                  <td>
                    {soc !== null && soc !== undefined ? (
                      `${Math.round(soc * 100)}%`
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ExplainBox>
        <ul>
          <li>Raw JSON printed as it arrives over the WebSocket.</li>
          <li>
            Left visible so the exact frame shape can be checked against{" "}
            <code>docs/API_CONTRACTS.md</code> without opening a debugger.
          </li>
        </ul>
      </ExplainBox>

      <div className="panel">
        <h2>Live frame log</h2>
        {frames.length === 0 ? (
          <p className="muted">
            No frames buffered yet.{" "}
            {auth ? "Waiting for the next server push..." : "Start a demo session to subscribe."}
          </p>
        ) : (
          <pre style={{ maxHeight: 240 }}>
            {frames
              .slice(-40)
              .reverse()
              .map((f) => JSON.stringify(f))
              .join("\n")}
          </pre>
        )}
      </div>
    </div>
  );
}
