import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthPage } from "./AuthPage";
import { getSession, logout, type User } from "./api";
import { notifyAuthenticationChanged, subscribeToAuthenticationChanges } from "./authEvents";
import { OperationHistory } from "./OperationHistory";
import { PendingResults } from "./PendingResults";
import "./styles.css";

type Session =
  | { status: "loading" | "unavailable" | "guest" }
  | { status: "signed-in"; user: User };

function Home({ session }: { session: Session }) {
  return (
    <main className="page-shell">
      <div className="content-card">
        <p className="eyebrow">РОФЛ-МАРКЕТ</p>
        <h1>Лента событий</h1>
        <p>
          Здесь появятся события, за которыми можно следить вместе с друзьями.
        </p>
        {session.status === "guest" && (
          <p>
            <Link to="/login">Войти</Link> или{" "}
            <Link to="/register">создать аккаунт</Link>
          </p>
        )}
      </div>
    </main>
  );
}

function Account({ session }: { session: Session }) {
  const location = useLocation();
  if (session.status === "guest")
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (session.status !== "signed-in") return null;
  return (
    <main className="page-shell">
      <section className="content-card">
        <p className="eyebrow">ЛИЧНЫЙ КАБИНЕТ</p>
        <h1>Привет, {session.user.login}!</h1>
        <p>Доступный баланс</p>
        <p className="balance">
          {session.user.balance} <span>тугриков</span>
        </p>
        <PendingResults />
        <OperationHistory />
        <Link to="/">Вернуться к ленте</Link>
      </section>
    </main>
  );
}

export function App() {
  const [session, setSession] = useState<Session>({ status: "loading" });
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const sessionVersion = useRef(0);
  const pendingAuth = useRef(0);
  const remoteChanged = useRef(false);
  const refreshSession = useCallback(async (preserveGuestForm = false) => {
    const version = ++sessionVersion.current;
    setSession((current) => preserveGuestForm && current.status === "guest" ? current : { status: "loading" });
    try {
      const user = await getSession();
      if (version === sessionVersion.current)
        setSession(user ? { status: "signed-in", user } : { status: "guest" });
    } catch {
      if (version === sessionVersion.current) {
        setSession((current) => preserveGuestForm && current.status === "guest" ? current : { status: "unavailable" });
      }
    }
  }, []);
  useEffect(() => {
    const unsubscribe = subscribeToAuthenticationChanges((phase, source) => {
      if (phase === 'start') {
        pendingAuth.current++;
        sessionVersion.current++;
        if (source === 'remote') {
          remoteChanged.current = true;
          setSession({ status: 'loading' });
        }
      } else {
        pendingAuth.current = Math.max(0, pendingAuth.current - 1);
        if (pendingAuth.current === 0 && remoteChanged.current) {
          remoteChanged.current = false;
          void refreshSession();
        }
      }
    });
    const onFocus = () => { if (pendingAuth.current === 0) void refreshSession(true); };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') onFocus();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    void refreshSession();
    return () => {
      sessionVersion.current++;
      unsubscribe();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [refreshSession]);
  async function signOut() {
    if (logoutBusy) return;
    setLogoutBusy(true);
    setLogoutError("");
    notifyAuthenticationChanged('start');
    try {
      await logout();
      sessionVersion.current++;
      setSession({ status: "guest" });
    } catch {
      setLogoutError(
        "Не удалось подтвердить выход. Проверьте состояние сессии.",
      );
      await refreshSession();
    } finally {
      notifyAuthenticationChanged('end');
      setLogoutBusy(false);
    }
  }
  const authenticated = (user: User) => {
    sessionVersion.current++;
    setSession({ status: "signed-in", user });
  };
  return (
    <>
      <header className="site-header">
        <Link className="brand" to="/">
          <span className="brand-mark">РМ</span>
          <span>Рофл-маркет</span>
        </Link>
        <nav aria-label="Основная навигация">
          {session.status === "signed-in" ? (
            <>
              <Link to="/account">{session.user.login}</Link>
              <button
                className="header-button"
                type="button"
                disabled={logoutBusy}
                onClick={signOut}
              >
                {logoutBusy ? "Выходим…" : "Выйти"}
              </button>
            </>
          ) : session.status === "guest" ? (
            <Link to="/login">Войти</Link>
          ) : null}
        </nav>
      </header>
      {logoutError && (
        <p className="global-error" role="alert">
          {logoutError}
        </p>
      )}
      {session.status === "loading" ? (
        <main className="status-page">
          <p role="status">Проверяем сессию…</p>
        </main>
      ) : session.status === "unavailable" ? (
        <main className="status-page">
          <p role="alert">Не удалось проверить сессию. Проверьте соединение.</p>
          <button
            className="primary-button"
            type="button"
            onClick={() => void refreshSession()}
          >
            Попробовать снова
          </button>
        </main>
      ) : (
        <Routes>
          <Route path="/" element={<Home session={session} />} />
          <Route path="/account" element={<Account session={session} />} />
          <Route
            path="/login"
            element={
              session.status === "signed-in" ? (
                <Navigate to="/account" replace />
              ) : (
                <AuthPage
                  key="login"
                  mode="login"
                  onAuthenticated={authenticated}
                />
              )
            }
          />
          <Route
            path="/register"
            element={
              session.status === "signed-in" ? (
                <Navigate to="/account" replace />
              ) : (
                <AuthPage
                  key="register"
                  mode="register"
                  onAuthenticated={authenticated}
                />
              )
            }
          />
          <Route
            path="*"
            element={
              <main className="page-shell">
                <div className="content-card">
                  <h1>Страница не найдена</h1>
                  <Link to="/">Вернуться к ленте</Link>
                </div>
              </main>
            }
          />
        </Routes>
      )}
    </>
  );
}
