import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  login as apiLogin,
  refresh as apiRefresh,
  me as apiMe,
  type TokenResponse,
  type MeResponse,
} from "../api/auth";
import {
  setAccessToken,
  setRefreshToken,
  onTokenRefresh,
  onAuthLostSet,
  toApiError,
} from "../api/client";

const STORAGE_KEY = "mobile_bridge_auth_v1";

interface StoredAuth {
  access_token: string;
  refresh_token: string;
  username: string;
  expires_at: number; // epoch ms
}

interface AuthContextValue {
  auth: StoredAuth | null;
  me: MeResponse | null;
  loggingIn: boolean;
  refreshing: boolean;
  loginError: string | null;
  backendOffline: boolean;
  login: (username: string, password: string) => Promise<boolean>;
  refreshSession: () => Promise<boolean>;
  logout: () => void;
  demoLogin: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function loadStored(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAuth;
    if (parsed.expires_at < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function store(auth: StoredAuth | null): void {
  if (auth) localStorage.setItem(STORAGE_KEY, JSON.stringify(auth));
  else localStorage.removeItem(STORAGE_KEY);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<StoredAuth | null>(() => loadStored());
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [backendOffline, setBackendOffline] = useState(false);
  const refreshTimerRef = useRef<number | null>(null);

  // Plumb tokens into the axios layer whenever `auth` changes.
  useEffect(() => {
    setAccessToken(auth?.access_token ?? null);
    setRefreshToken(auth?.refresh_token ?? null);
  }, [auth]);

  // Hooks for the axios response interceptor.
  useEffect(() => {
    onTokenRefresh(({ access, refresh, expires_in }) => {
      setAuth((prev) =>
        prev
          ? {
              ...prev,
              access_token: access,
              refresh_token: refresh,
              expires_at: Date.now() + expires_in * 1000,
            }
          : prev
      );
    });
    onAuthLostSet(() => {
      setAuth(null);
      setMe(null);
      store(null);
    });
    return () => {
      onTokenRefresh(null);
      onAuthLostSet(null);
    };
  }, []);

  // Fetch /api/auth/me so the session panel can show role, user_id.
  useEffect(() => {
    if (!auth) {
      setMe(null);
      return;
    }
    let active = true;
    apiMe()
      .then((r) => active && setMe(r))
      .catch(() => active && setMe(null));
    return () => {
      active = false;
    };
  }, [auth?.access_token]);

  // Proactive refresh: schedule a refresh 60s before expiry.
  useEffect(() => {
    if (refreshTimerRef.current) {
      window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    if (!auth) return;
    const msUntilRefresh = Math.max(1000, auth.expires_at - Date.now() - 60_000);
    refreshTimerRef.current = window.setTimeout(() => {
      void doRefresh();
    }, msUntilRefresh);
    return () => {
      if (refreshTimerRef.current) {
        window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth?.expires_at]);

  const persist = (next: StoredAuth | null): void => {
    if (next) {
      setAccessToken(next.access_token);
      setRefreshToken(next.refresh_token);
    } else {
      setAccessToken(null);
      setRefreshToken(null);
    }
    setAuth(next);
    store(next);
  };

  const doLogin = useCallback(
    async (username: string, password: string): Promise<boolean> => {
      setLoggingIn(true);
      setLoginError(null);
      try {
        const r: TokenResponse = await apiLogin({ username, password });
        persist({
          access_token: r.access_token,
          refresh_token: r.refresh_token,
          username,
          expires_at: Date.now() + r.expires_in * 1000,
        });
        setBackendOffline(false);
        return true;
      } catch (e) {
        const err = toApiError(e);
        if (err.status === 0) setBackendOffline(true);
        setLoginError(err.detail);
        return false;
      } finally {
        setLoggingIn(false);
      }
    },
    []
  );

  const doRefresh = useCallback(async (): Promise<boolean> => {
    if (!auth?.refresh_token) return false;
    setRefreshing(true);
    try {
      const r = await apiRefresh(auth.refresh_token);
      persist({
        access_token: r.access_token,
        refresh_token: r.refresh_token,
        username: auth.username,
        expires_at: Date.now() + r.expires_in * 1000,
      });
      setBackendOffline(false);
      return true;
    } catch (e) {
      const err = toApiError(e);
      if (err.status === 401 || err.status === 403) {
        persist(null);
      } else if (err.status === 0) {
        setBackendOffline(true);
      }
      return false;
    } finally {
      setRefreshing(false);
    }
  }, [auth]);

  const demoLogin = useCallback(() => doLogin("demo", "demo"), [doLogin]);

  const logout = useCallback(() => {
    persist(null);
    setMe(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      auth,
      me,
      loggingIn,
      refreshing,
      loginError,
      backendOffline,
      login: doLogin,
      refreshSession: doRefresh,
      logout,
      demoLogin,
    }),
    [auth, me, loggingIn, refreshing, loginError, backendOffline, doLogin, doRefresh, logout, demoLogin]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be inside AuthProvider");
  return ctx;
}
