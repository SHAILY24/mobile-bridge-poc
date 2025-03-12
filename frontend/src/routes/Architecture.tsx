import { ExplainBox } from "../components/ExplainBox";

export function Architecture() {
  return (
    <div>
      <h1>How it works</h1>

      <ExplainBox>
        <ul>
          <li>
            Plain-English walkthrough of what this PoC is and how the pieces
            fit. Skim this first if the other pages feel opaque.
          </li>
        </ul>
      </ExplainBox>

      <div className="panel">
        <p>
          A small stand-in for what a Python-plus-mobile platform engineer
          ships to an automotive OEM client: a backend service that sits
          between connected-vehicle telemetry and the mobile apps that display
          it. This PoC is the smallest working version of that shape. Nothing
          here pretends to be production scale.
        </p>

        <p>
          The backend is <b>FastAPI</b>, <b>SQLAlchemy 2 async</b>, and
          <b> Alembic</b> migrations, packaged with <code>uv</code> and run by
          pm2 behind nginx on <code>mobile-bridge.example.com</code>. The frontend is{" "}
          <b>React 18 + Vite + TypeScript strict</b>, served from the same
          origin so cookies and WebSocket upgrades do not need CORS gymnastics.
          One repo, no hidden services.
        </p>
      </div>

      <div className="panel">
        <h2>Block diagram</h2>
        <div className="ascii">{`
   +-------------------+          +-------------------+
   |  Vehicle TCU      |  HTTPS   |                   |
   |  (simulated by    +--------->+  FastAPI backend  |
   |   mobile-sim tab) |          |  mobile-bridge.example.com  |
   +-------------------+          |                   |
                                  |  /api/auth        |
   +-------------------+   WSS    |  /api/telemetry   |
   |  iOS / Android    +<-------->+  /api/sync        |
   |  companion app    |   JWT    |  /api/devices     |
   |  (mobile-sim tab) |          |  /api/ota         |
   +--------+----------+          |  /ws/telemetry    |
            |                     +---------+---------+
            | local SQLite queue            |
            | + idempotency keys            v
            v                    +----------+------------+
   +-------------------+         |  SQLite (dev) /       |
   | pending_ops table |         |  Postgres-ready ORM   |
   +-------------------+         |  users, devices,      |
                                 |  vehicles, trips,     |
                                 |  telemetry_events,    |
                                 |  sync_ops             |
                                 +----------+------------+
                                            |
                                            v
                                 +----------+------------+
                                 |  Simulated push       |
                                 |  (APNs / FCM logged)  |
                                 +-----------------------+
`}</div>
      </div>

      <div className="panel">
        <h2>The three parts worth describing</h2>
        <h3>1. Offline-first sync</h3>
        <p>
          Mobile apps cannot assume the network. The pattern: each write goes
          into an on-device SQLite queue first, stamped with a UUID
          idempotency key. On reconnect the client POSTs{" "}
          <code>/api/sync</code> with the whole pending batch. The server
          de-duplicates by key, applies what it can, returns applied ids plus
          any conflicts, and includes the list of server-side ops the client
          missed so both sides converge. Conflict policy is explicit:
          server-wins on same-record edits when the server copy is newer,
          last-write-wins otherwise. The mobile-sim tab demonstrates the end
          to end: toggle offline, hit Ingest trip a few times, click Sync now
          and watch the queue drain.
        </p>

        <h3>2. Real-time telemetry</h3>
        <p>
          The dashboard opens a WebSocket to <code>/ws/telemetry</code> with
          the JWT passed as a query string because browsers cannot set custom
          headers on WS upgrades. The server validates the token, accepts the
          connection, and pushes a synthetic frame every two seconds. A real
          version would subscribe the connection to a fan-out broker such as
          Redis pub/sub or NATS instead of looping in-process. Frames of type
          <code> alert</code> bubble into a top-of-page banner.
        </p>

        <h3>3. Push as an intent log</h3>
        <p>
          A live demo should not carry real APNs or FCM keys.{" "}
          <code>/api/notify</code> accepts the same body shape a real
          integration would, writes a log line describing the provider call it{" "}
          <em>would</em> have made, and returns{" "}
          <code>{`{ dispatched: true, provider: "apns" | "fcm", simulated: true }`}</code>.
          Swapping the simulated dispatcher for a real one is a one-module
          change thanks to the interface boundary.
        </p>
      </div>

      <div className="panel">
        <h2>What would change at scale</h2>
        <p>
          Kafka or NATS between ingest and the WebSocket broker instead of a
          single-process in-memory fan-out. Real OTA signing with public-key
          verification on the client. OpenTelemetry traces end to end so a
          slow sync from one phone can be attributed to the specific query
          that blocked the event loop. None of that is novel work; it is
          scope that was not needed to show the pattern.
        </p>
      </div>

      <div className="panel">
        <h2>Auth, in one paragraph</h2>
        <p>
          Password login issues a 15-minute access JWT and a 7-day refresh
          JWT. The frontend stores both in localStorage for this demo. When
          the backend returns 401 on any authed call, an axios response
          interceptor makes one in-flight call to{" "}
          <code>/api/auth/refresh</code>, swaps the tokens, and replays the
          original request. A timer in the auth store also schedules a
          refresh 60 seconds before expiry so the session does not lapse
          while the page is open. If the refresh itself fails, the session
          is dropped and the page falls back to the unauthenticated state.
        </p>
      </div>
    </div>
  );
}
