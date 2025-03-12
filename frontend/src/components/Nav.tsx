import { NavLink } from "react-router-dom";
import { useAuth } from "../store/auth";

export function Nav() {
  const { auth, me, demoLogin, refreshSession, logout, loggingIn, refreshing } = useAuth();

  return (
    <nav className="nav">
      <span className="brand">mobile-bridge PoC</span>
      <NavLink to="/" end>
        Dashboard
      </NavLink>
      <NavLink to="/mobile-sim">Mobile-sim</NavLink>
      <NavLink to="/architecture">How it works</NavLink>
      <NavLink to="/source">Source</NavLink>
      <span className="spacer" />
      {auth ? (
        <>
          <span className="muted" style={{ fontSize: 12 }}>
            session: <b style={{ color: "var(--fg)" }}>{auth.username}</b>
            {me ? <> ({me.role})</> : null}
          </span>
          <button onClick={refreshSession} disabled={refreshing} title="Use the stored refresh token to get a new access token">
            {refreshing ? "Refreshing..." : "Refresh token"}
          </button>
          <button onClick={logout}>End session</button>
        </>
      ) : (
        <button className="primary" onClick={demoLogin} disabled={loggingIn}>
          {loggingIn ? "Starting..." : "Start demo session"}
        </button>
      )}
    </nav>
  );
}
