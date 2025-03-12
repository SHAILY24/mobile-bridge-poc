import { useCallback, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { useAuth } from "../store/auth";
import { registerDevice } from "../api/devices";
import { ingest } from "../api/telemetry";
import { sync, type SyncOperation } from "../api/sync";
import { toApiError } from "../api/client";
import { OfflineBanner } from "../components/OfflineBanner";
import { ExplainBox } from "../components/ExplainBox";

type Platform = "ios" | "android";
type ActionKind =
  | "idle"
  | "login"
  | "refresh"
  | "logout"
  | "register"
  | "ingest"
  | "queue"
  | "sync";

const SEEDED_VINS = [
  "1ZVBP8AM5C0000001",  // Compact EV
  "2T1BURHE0J0000002",  // Mid-size Sedan
  "3VWLL7AJ9B0000003",  // Crossover EV
];

interface LogEntry {
  id: string;
  ts: string;
  platform: Platform;
  method: string;
  path: string;
  ok: boolean;
  ms?: number;
  request?: unknown;
  response?: unknown;
}

interface VinSimState {
  speed_kph: number;
  battery_soc: number;
  lat: number;
  lon: number;
  heading: number;
}

interface PhoneState {
  platform: Platform;
  deviceId: number | null;
  online: boolean;
  queue: SyncOperation[];
}

// ===== helpers =====
function uuid(): string {
  const r = () => Math.floor(Math.random() * 0xffff).toString(16).padStart(4, "0");
  return `${r()}${r()}-${r()}-${r()}-${r()}-${r()}${r()}${r()}`;
}

function gauss(sd = 1): number {
  const u = Math.max(1e-9, Math.random());
  const v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * sd;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function initState(idx: number): VinSimState {
  return {
    speed_kph: 30 + idx * 15,
    battery_soc: 0.8 - idx * 0.15,
    lat: 42.317 + idx * 0.05,
    lon: -83.176 - idx * 0.05,
    heading: 0.4 + idx * 1.2,
  };
}

function advance(state: VinSimState, stepSeconds = 5): VinSimState {
  const targetSpeed = 60 + gauss(8);
  const speed = clamp(0.8 * state.speed_kph + 0.2 * targetSpeed + gauss(3), 0, 130);
  const drainPerSec = (speed / 130) * 0.00035 + 0.00002;
  const battery = clamp(state.battery_soc - drainPerSec * stepSeconds, 0, 1);
  const heading = state.heading + gauss(0.08);
  const meters = speed * (1000 / 3600) * stepSeconds;
  const dlat = (meters / 111_000) * Math.cos(heading);
  const dlon =
    (meters / 111_000) * Math.sin(heading) /
    Math.max(0.1, Math.cos((state.lat * Math.PI) / 180));
  return {
    speed_kph: speed,
    battery_soc: battery,
    lat: state.lat + dlat,
    lon: state.lon + dlon,
    heading,
  };
}

// ===== platform-specific client snippets (shown contextually) =====
const SNIPPETS: Record<ActionKind, { swift: string; kotlin: string }> = {
  idle: {
    swift: `// Pick an action on the phone to see the Swift client call here.`,
    kotlin: `// Pick an action on the phone to see the Kotlin client call here.`,
  },
  login: {
    swift: `// POST /api/auth/login  —  username + password in body
var req = URLRequest(url: URL(string: "\\(baseURL)/api/auth/login")!)
req.httpMethod = "POST"
req.addValue("application/json", forHTTPHeaderField: "Content-Type")
req.httpBody = try JSONEncoder().encode(LoginBody(
    username: "demo", password: "demo"
))
let (data, _) = try await URLSession.shared.data(for: req)
let tokens = try JSONDecoder().decode(TokenResponse.self, from: data)
// Persist refresh_token to the iOS Keychain (Secure Enclave-backed).
try Keychain.save("refresh_token", value: tokens.refreshToken)`,
    kotlin: `// POST /api/auth/login  —  username + password in body
val resp = api.login(LoginBody("demo", "demo"))
// Persist refresh_token to Android Keystore via EncryptedSharedPreferences.
encryptedPrefs.edit()
    .putString("refresh_token", resp.refreshToken)
    .apply()`,
  },
  refresh: {
    swift: `// POST /api/auth/refresh  —  trade the long-lived refresh token
//                              for a fresh 15-minute access token.
let refresh = try Keychain.load("refresh_token")
var req = URLRequest(url: URL(string: "\\(baseURL)/api/auth/refresh")!)
req.httpMethod = "POST"
req.addValue("application/json", forHTTPHeaderField: "Content-Type")
req.httpBody = try JSONEncoder().encode(RefreshBody(refreshToken: refresh))
let (data, _) = try await URLSession.shared.data(for: req)
let tokens = try JSONDecoder().decode(TokenResponse.self, from: data)
try Keychain.save("refresh_token", value: tokens.refreshToken) // rotated`,
    kotlin: `// POST /api/auth/refresh  —  OkHttp interceptor in real apps does
//                              this automatically on 401.
val refresh = encryptedPrefs.getString("refresh_token", null)!!
val resp = api.refresh(RefreshBody(refresh))
encryptedPrefs.edit()
    .putString("refresh_token", resp.refreshToken)
    .apply()`,
  },
  logout: {
    swift: `// Local-only: wipe tokens. The server stays stateless for access
// tokens (JWT). Server-side refresh-token revocation is a future add.
try Keychain.delete("refresh_token")
UserDefaults.standard.removeObject(forKey: "access_token")`,
    kotlin: `encryptedPrefs.edit()
    .remove("refresh_token")
    .remove("access_token")
    .apply()`,
  },
  register: {
    swift: `// POST /api/devices/register  —  send APNs device token so the
//                                 backend can push to this phone later.
let apnsToken = try await UIApplication.shared
    .registerForRemoteNotifications()            // user permission
let body = RegisterDeviceBody(
    platform: "ios",
    deviceToken: apnsToken.hex,
    appVersion: Bundle.main.appVersion
)
let (data, _) = try await authedRequest(path: "/api/devices/register",
                                        body: body)`,
    kotlin: `// POST /api/devices/register  —  FCM token flow.
val fcmToken = FirebaseMessaging.getInstance().token.await()
val body = RegisterDeviceBody(
    platform = "android",
    deviceToken = fcmToken,
    appVersion = BuildConfig.VERSION_NAME
)
api.registerDevice(body) // uses the authenticated OkHttp client`,
  },
  ingest: {
    swift: `// POST /api/telemetry/ingest  —  batch of events for one VIN.
// Example request shape; server accepts batches up to N events.
let payload = IngestBody(vin: selectedVIN, events: [
    TelemetryEvent(ts: Date(), speedKph: speed, batterySoc: soc,
                   lat: lat, lon: lon, faultCodes: [])
])
let (data, _) = try await authedRequest(
    path: "/api/telemetry/ingest", body: payload)`,
    kotlin: `// POST /api/telemetry/ingest  —  batch of events for one VIN.
val body = IngestBody(
    vin = selectedVin,
    events = listOf(
        TelemetryEvent(
            ts = Instant.now(),
            speedKph = speed,
            batterySoc = soc,
            lat = lat, lon = lon,
            faultCodes = emptyList()
        )
    )
)
api.ingest(body) // interceptor attaches Bearer <access_token>`,
  },
  queue: {
    swift: `// Offline: write to the local SQLite queue instead of the network.
// Each pending op carries a fresh UUID — the server uses it to
// de-duplicate retries after reconnect.
let op = PendingOp(
    idempotencyKey: UUID().uuidString,
    op: "telemetry.ingest",
    payload: payload
)
try coreDataStore.insert(op)
// When connectivity returns, flush via POST /api/sync`,
    kotlin: `// Offline: Room DAO writes the op locally with an idempotency key.
val op = PendingOp(
    idempotencyKey = UUID.randomUUID().toString(),
    op = "telemetry.ingest",
    payload = Json.encodeToString(payload),
    enqueuedAt = System.currentTimeMillis()
)
pendingOpDao.insert(op)
// WorkManager schedules a sync when the network returns.`,
  },
  sync: {
    swift: `// POST /api/sync  —  flush all queued ops in one request.
// Server applies idempotently and returns any conflicts + pulls
// for rows this client was missing.
let ops: [PendingOp] = try coreDataStore.fetchPending()
let body = SyncBody(
    operations: ops,
    clientLastSyncTs: UserDefaults.standard.lastSyncTs
)
let (data, _) = try await authedRequest(path: "/api/sync", body: body)
let resp = try JSONDecoder().decode(SyncResponse.self, from: data)
for applied in resp.applied {
    try coreDataStore.markApplied(key: applied.idempotencyKey)
}`,
    kotlin: `// POST /api/sync  —  one call, whole batch.
val ops = pendingOpDao.pending()
val resp = api.sync(SyncBody(
    operations = ops,
    clientLastSyncTs = prefs.lastSyncTs
))
pendingOpDao.markApplied(resp.applied.map { it.idempotencyKey })
prefs.lastSyncTs = resp.serverTs`,
  },
};

export function MobileSim() {
  const { auth, backendOffline, demoLogin, refreshSession, logout, loggingIn, refreshing } =
    useAuth();
  const [active, setActive] = useState<Platform>("ios");
  const [selectedVin, setSelectedVin] = useState<string>(SEEDED_VINS[0]!);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [lastAction, setLastAction] = useState<ActionKind>("idle");
  const [phones, setPhones] = useState<Record<Platform, PhoneState>>({
    ios: { platform: "ios", deviceId: null, online: true, queue: [] },
    android: { platform: "android", deviceId: null, online: true, queue: [] },
  });

  const vinStatesRef = useRef<Record<string, VinSimState>>({
    [SEEDED_VINS[0]!]: initState(0),
    [SEEDED_VINS[1]!]: initState(1),
    [SEEDED_VINS[2]!]: initState(2),
  });
  const [vinView, setVinView] = useState<Record<string, VinSimState>>(() => ({
    ...vinStatesRef.current,
  }));

  const phone = phones[active];
  const authed = !!auth;
  const currentVinState = vinView[selectedVin]!;

  const addLog = useCallback((entry: Omit<LogEntry, "id" | "ts">) => {
    setLog((l) =>
      [
        ...l,
        { ...entry, id: uuid(), ts: new Date().toISOString() },
      ].slice(-80)
    );
  }, []);

  const updatePhone = useCallback((p: Platform, patch: Partial<PhoneState>) => {
    setPhones((prev) => ({ ...prev, [p]: { ...prev[p], ...patch } }));
  }, []);

  // ===== handlers =====
  const onStartSession = async () => {
    setLastAction("login");
    const t0 = performance.now();
    const ok = await demoLogin();
    const ms = Math.round(performance.now() - t0);
    addLog({
      platform: active,
      method: "POST",
      path: "/api/auth/login",
      ok,
      ms,
      request: { username: "demo", password: "demo" },
      response: ok ? { status: "issued", ttl_minutes: 15 } : { status: "failed" },
    });
  };

  const onRefreshToken = async () => {
    setLastAction("refresh");
    const t0 = performance.now();
    const ok = await refreshSession();
    const ms = Math.round(performance.now() - t0);
    addLog({
      platform: active,
      method: "POST",
      path: "/api/auth/refresh",
      ok,
      ms,
      request: { refresh_token: "<stored>" },
      response: ok ? { status: "rotated", ttl_minutes: 15 } : { status: "failed" },
    });
  };

  const onLogout = () => {
    setLastAction("logout");
    logout();
    addLog({
      platform: active,
      method: "—",
      path: "[local: tokens cleared]",
      ok: true,
      response: { note: "stateless access token, local wipe" },
    });
  };

  const onRegister = async () => {
    if (!authed) return;
    setLastAction("register");
    const body = {
      platform: active,
      device_token: `sim-${active}-${uuid()}`,
      app_version: "1.4.2",
    };
    const t0 = performance.now();
    try {
      const r = await registerDevice(body);
      const ms = Math.round(performance.now() - t0);
      updatePhone(active, { deviceId: r.device_id });
      addLog({
        platform: active,
        method: "POST",
        path: "/api/devices/register",
        ok: true,
        ms,
        request: body,
        response: r,
      });
    } catch (e) {
      const ms = Math.round(performance.now() - t0);
      const err = toApiError(e);
      addLog({
        platform: active,
        method: "POST",
        path: "/api/devices/register",
        ok: false,
        ms,
        request: body,
        response: err,
      });
    }
  };

  const toggleOffline = () => {
    updatePhone(active, { online: !phone.online });
    addLog({
      platform: active,
      method: "—",
      path: phone.online ? "[device → offline]" : "[device → online]",
      ok: true,
      response: { online: !phone.online, queued: phone.queue.length },
    });
  };

  const onIngestTrip = async () => {
    if (!authed) return;
    const now = new Date();
    const prev = vinStatesRef.current[selectedVin]!;
    const next = advance(prev, 5);
    vinStatesRef.current[selectedVin] = next;
    setVinView({ ...vinStatesRef.current });

    const body = {
      vin: selectedVin,
      events: [
        {
          ts: now.toISOString(),
          speed_kph: Math.round(next.speed_kph * 10) / 10,
          battery_soc: Math.round(next.battery_soc * 1000) / 1000,
          lat: Math.round(next.lat * 100000) / 100000,
          lon: Math.round(next.lon * 100000) / 100000,
          fault_codes: [] as string[],
        },
      ],
    };

    if (!phone.online) {
      setLastAction("queue");
      const op: SyncOperation = {
        idempotency_key: uuid(),
        op: "telemetry.ingest",
        payload: body as unknown as Record<string, unknown>,
      };
      updatePhone(active, { queue: [...phone.queue, op] });
      addLog({
        platform: active,
        method: "QUEUE",
        path: "local_sqlite.pending_ops",
        ok: true,
        request: op,
        response: { queued: true, queue_size: phone.queue.length + 1 },
      });
      return;
    }

    setLastAction("ingest");
    const t0 = performance.now();
    try {
      const r = await ingest(body);
      const ms = Math.round(performance.now() - t0);
      addLog({
        platform: active,
        method: "POST",
        path: "/api/telemetry/ingest",
        ok: true,
        ms,
        request: body,
        response: r,
      });
    } catch (e) {
      const ms = Math.round(performance.now() - t0);
      const err = toApiError(e);
      const op: SyncOperation = {
        idempotency_key: uuid(),
        op: "telemetry.ingest",
        payload: body as unknown as Record<string, unknown>,
      };
      updatePhone(active, { queue: [...phone.queue, op] });
      addLog({
        platform: active,
        method: "POST",
        path: "/api/telemetry/ingest",
        ok: false,
        ms,
        request: body,
        response: { error: err, queued_locally: true },
      });
    }
  };

  const onSyncNow = async () => {
    if (!authed) return;
    if (!phone.online) {
      addLog({
        platform: active,
        method: "—",
        path: "[sync skipped — device marked offline]",
        ok: false,
        response: { reason: "device_offline", queue_size: phone.queue.length },
      });
      return;
    }
    setLastAction("sync");
    const body = {
      operations: phone.queue,
      client_last_sync_ts: new Date(Date.now() - 60_000).toISOString(),
    };
    const t0 = performance.now();
    try {
      const r = await sync(body);
      const ms = Math.round(performance.now() - t0);
      updatePhone(active, { queue: [] });
      addLog({
        platform: active,
        method: "POST",
        path: "/api/sync",
        ok: true,
        ms,
        request: body,
        response: r,
      });
    } catch (e) {
      const ms = Math.round(performance.now() - t0);
      const err = toApiError(e);
      addLog({
        platform: active,
        method: "POST",
        path: "/api/sync",
        ok: false,
        ms,
        request: body,
        response: err,
      });
    }
  };

  const stackLine = useMemo(
    () =>
      active === "ios"
        ? "Swift · URLSession · Keychain · Core Data"
        : "Kotlin · OkHttp · EncryptedSharedPreferences · Room",
    [active]
  );

  const snippet = SNIPPETS[lastAction][active === "ios" ? "swift" : "kotlin"];

  return (
    <div>
      <h1>Mobile-sim panel</h1>

      {backendOffline && <OfflineBanner />}

      <ExplainBox>
        <ul>
          <li>
            Click-by-click simulation of the mobile data-ingestion layer. Every
            button below issues a real HTTP call to the backend at{" "}
            <code>mobile-bridge.example.com</code>.
          </li>
          <li>
            Tabs switch the platform label (Swift / Kotlin). The request
            contracts are identical; only the client-side SDKs change.
          </li>
          <li>
            The <b>Platform snippet</b> panel at the bottom updates to show the
            Swift or Kotlin equivalent of the last action.
          </li>
        </ul>
      </ExplainBox>

      <div className="panel">
        <h3>What this page proves, mapped to the JD</h3>
        <table style={{ fontSize: 13 }}>
          <thead>
            <tr>
              <th>JD capability</th>
              <th>Implementation</th>
              <th>See it by</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Secure authentication</td>
              <td>
                bcrypt password hash + 15-min JWT access + 7-day refresh +
                axios response interceptor auto-refreshes on 401 + proactive
                refresh 60s before expiry
              </td>
              <td>
                <b>Start session</b> → <b>Refresh token</b>
              </td>
            </tr>
            <tr>
              <td>Data synchronisation</td>
              <td>
                <code>/api/sync</code> accepts a batched list of ops with
                per-op idempotency keys; de-duplicates on retry; server-wins on
                same-record newer-timestamp conflicts, last-write-wins
                otherwise; response carries pulls the client missed
              </td>
              <td>
                <b>Go offline</b> → <b>Ingest trip</b> ×2 → <b>Go online</b> →{" "}
                <b>Sync now</b>
              </td>
            </tr>
            <tr>
              <td>Push notification systems</td>
              <td>
                Device-token registration keyed to the user; dispatcher
                abstracts APNs (iOS) and FCM (Android) behind one interface;
                simulated intent logged, real provider is a drop-in adapter
              </td>
              <td>
                <b>Register device</b>
              </td>
            </tr>
            <tr>
              <td>Offline-first capabilities</td>
              <td>
                On-device queue (simulated here; SQLite / Core Data / Room on
                a real phone); operations queued while offline; flushed in one
                batch via <code>/api/sync</code> on reconnect
              </td>
              <td>
                <b>Go offline</b> → <b>Ingest trip</b> → queue counter rises
              </td>
            </tr>
            <tr>
              <td>Low-latency data delivery</td>
              <td>
                WebSocket push stream instead of polling; cursor pagination
                (not offset) on the trips endpoint; round-trip time printed on
                every activity-log entry (look for <code>Xms</code>)
              </td>
              <td>
                Open the <b>Dashboard</b> tab + watch <code>ms</code> column here
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="tabs">
        <button className={active === "ios" ? "active" : ""} onClick={() => setActive("ios")}>
          iOS
        </button>
        <button
          className={active === "android" ? "active" : ""}
          onClick={() => setActive("android")}
        >
          Android
        </button>
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="phone">
            <div className="notch" />
            <div className="title">
              {active === "ios" ? "iOS" : "Android"} client
            </div>
            <p className="muted" style={{ fontSize: 11, margin: "0 0 10px", textAlign: "center" }}>
              {stackLine}
              <span className={`badge ${phone.online ? "online" : "offline"}`}>
                {phone.online ? "online" : "offline"}
              </span>
            </p>

            {/* Auth section */}
            <div className="mini-section">
              <div className="mini-section__title">Auth</div>
              <div className="actions">
                {authed ? (
                  <>
                    <button onClick={onRefreshToken} disabled={refreshing}>
                      {refreshing ? "Refreshing..." : "Refresh token"}
                    </button>
                    <button onClick={onLogout}>End session</button>
                  </>
                ) : (
                  <button className="primary" onClick={onStartSession} disabled={loggingIn}>
                    {loggingIn ? "Starting..." : "Start session"}
                  </button>
                )}
              </div>
              <p className="muted" style={{ fontSize: 11, margin: "4px 0 0" }}>
                {authed ? (
                  <>
                    Signed in as <code>{auth.username}</code>. The phone would
                    keep the refresh token in{" "}
                    <b>{active === "ios" ? "Keychain" : "EncryptedSharedPreferences"}</b>{" "}
                    and attach the access token on every request.
                  </>
                ) : (
                  <>
                    <b>Start session</b> calls <code>/api/auth/login</code> with{" "}
                    <code>demo / demo</code> and stores the returned JWTs
                    locally.
                  </>
                )}
              </p>
            </div>

            {/* Device registration */}
            <div className="mini-section">
              <div className="mini-section__title">Push: device registration</div>
              <div className="actions">
                <button onClick={onRegister} disabled={!authed}>
                  Register device
                </button>
              </div>
              <p className="muted" style={{ fontSize: 11, margin: "4px 0 0" }}>
                Sends a fake{" "}
                {active === "ios" ? "APNs" : "FCM"} token to{" "}
                <code>/api/devices/register</code>. On a real phone the token
                comes from{" "}
                {active === "ios"
                  ? "UIApplication.registerForRemoteNotifications"
                  : "FirebaseMessaging.getToken"}
                .
              </p>
              <p className="muted" style={{ fontSize: 11, margin: "4px 0 0" }}>
                device_id:{" "}
                <code>{phone.deviceId !== null ? phone.deviceId : "—"}</code>
              </p>
            </div>

            {/* Simulation */}
            <div className="mini-section">
              <div className="mini-section__title">
                Telemetry + offline-first
              </div>
              <label className="muted" style={{ fontSize: 11, display: "block", marginBottom: 4 }}>
                VIN to ingest for
              </label>
              <select
                value={selectedVin}
                onChange={(e) => setSelectedVin(e.target.value)}
                style={{ width: "100%", marginBottom: 8 }}
              >
                {SEEDED_VINS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
              <div
                style={{
                  background: "#0a0c10",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  padding: "6px 10px",
                  marginBottom: 8,
                  fontSize: 11,
                  lineHeight: 1.55,
                }}
              >
                <div className="muted" style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>
                  live state
                </div>
                <div>
                  Speed: <b>{currentVinState.speed_kph.toFixed(1)} kph</b>{" "}
                  · SoC: <b>{Math.round(currentVinState.battery_soc * 100)}%</b>
                </div>
                <div className="muted" style={{ fontSize: 10 }}>
                  {currentVinState.lat.toFixed(5)}, {currentVinState.lon.toFixed(5)}
                </div>
              </div>
              <div className="actions">
                <button onClick={toggleOffline}>
                  {phone.online ? "Go offline" : "Go online"}
                </button>
                <button onClick={onIngestTrip} disabled={!authed}>
                  Ingest trip
                </button>
                <button
                  onClick={onSyncNow}
                  disabled={!authed || phone.queue.length === 0}
                  className={phone.queue.length > 0 ? "primary" : ""}
                >
                  Sync now ({phone.queue.length})
                </button>
              </div>
              <p className="muted" style={{ fontSize: 11, margin: "4px 0 0" }}>
                queue: <b>{phone.queue.length}</b> pending ops
              </p>
            </div>

            {!authed && (
              <p className="muted" style={{ color: "var(--warn)", fontSize: 11, marginTop: 10 }}>
                Some buttons are disabled — start a session above.
              </p>
            )}
          </div>
        </div>

        <div className="panel">
          <h3>Activity log</h3>
          <div className="log-pane">
            {log.length === 0 ? (
              <p className="muted">
                No calls yet. Click a button on the phone to generate traffic.
              </p>
            ) : (
              log
                .slice()
                .reverse()
                .map((e) => (
                  <div key={e.id} className={`log-entry ${e.ok ? "ok" : "err"}`}>
                    <div>
                      <span className="method">{e.method}</span> {e.path}
                      <span className="meta">
                        {" "}
                        · {e.platform} · {format(new Date(e.ts), "HH:mm:ss")}
                        {e.ms !== undefined ? (
                          <>
                            {" "}
                            · <b>{e.ms}ms</b>
                          </>
                        ) : null}
                      </span>
                    </div>
                    {e.request !== undefined && (
                      <pre>req: {JSON.stringify(e.request)}</pre>
                    )}
                    {e.response !== undefined && (
                      <pre>res: {JSON.stringify(e.response)}</pre>
                    )}
                  </div>
                ))
            )}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="panel">
          <h3>
            Platform snippet — {active === "ios" ? "Swift" : "Kotlin"}{" "}
            <span className="muted" style={{ fontSize: 11, fontWeight: 400 }}>
              (updates with each action)
            </span>
          </h3>
          <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
            Last action: <b>{lastAction}</b>. This is what a real{" "}
            {active === "ios" ? "iOS (Swift + URLSession)" : "Android (Kotlin + OkHttp)"}{" "}
            client would do to produce the same request.
          </p>
          <pre style={{ fontSize: 12, maxHeight: 320 }}>{snippet}</pre>
        </div>

        <div className="panel">
          <h3>Smart-architecture highlights</h3>
          <ul style={{ fontSize: 13, paddingLeft: 18, lineHeight: 1.55 }}>
            <li>
              <b>JWT refresh-on-401.</b> When any authed request comes back
              with a 401, an axios response interceptor silently calls{" "}
              <code>/api/auth/refresh</code> once, stores the new tokens, and
              replays the original request. No UI interruption.
            </li>
            <li>
              <b>Proactive token refresh.</b> A timer in the auth store
              schedules a refresh 60 seconds before the access token's{" "}
              <code>exp</code>, so a tab left open keeps its session.
            </li>
            <li>
              <b>Idempotent batch sync.</b> The offline queue flushes as one
              POST; each op carries a UUID. The server stores applied
              idempotency keys so a retry after a dropped network cannot
              double-apply. This is the same pattern Stripe uses for
              payment retries.
            </li>
            <li>
              <b>Cursor pagination.</b> The trips endpoint uses a base64-packed
              cursor keyed on the last-seen trip id, not <code>OFFSET</code>.
              Stable across inserts and deletes.
            </li>
            <li>
              <b>WebSocket stream.</b> The dashboard reads{" "}
              <code>/ws/telemetry</code>, not a poll. Physics-coherent
              simulation on the server cycles across all 3 VINs round-robin
              with a 2-second cadence.
            </li>
            <li>
              <b>Pluggable push.</b> One <code>dispatch()</code> interface on
              the server picks APNs or FCM by device platform. Switching to
              real credentials is a drop-in — the route shape does not change.
            </li>
            <li>
              <b>Request-time auth.</b> Axios request interceptor reads the
              token on every send, avoiding the race where a React query fires
              before <code>useEffect</code> has plumbed a new token into the
              client.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
