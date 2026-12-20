import { Roflik, Skeleton } from './MarketFeedback';
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthPage } from "./AuthPage";
import { getSession, logout, type User } from "./api";
import { beginAuthenticationChange, subscribeToAuthenticationChanges } from "./authEvents";
import { OperationHistory } from "./OperationHistory";
import { PendingResults } from "./PendingResults";
import { AccountPositions } from "./AccountPositions";
import { AccountEvents } from "./AccountEvents";
import "./styles.css";
import { Guide } from "./Landing";
import { Events } from "./Events";
import { CreateEvent } from "./CreateEvent";

type Session =
  | { status: "loading" | "unavailable" | "guest" }
  | { status: "signed-in"; user: User };

function Account({ session, showPrivateData, positionsVersion, activity, setActivity, onSessionChanged, onLogout, logoutBusy }: {
  session: Session;
  showPrivateData: boolean;
  positionsVersion: number;
  activity: "positions" | "created";
  setActivity: (value: "positions" | "created") => void;
  onSessionChanged: () => void;
  onLogout: () => void;
  logoutBusy: boolean;
}) {
  const location = useLocation();
  if (session.status === "guest")
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (session.status !== "signed-in") return null;
  return (
    <main id="main-content" tabIndex={-1} className="page-shell account-page">
      <section className="account-profile" aria-label="Профиль">
        <div className="account-avatar" aria-hidden="true">{session.user.login.slice(0, 1).toUpperCase()}</div>
        <div className="account-identity">
          <h1>{session.user.login}</h1>
          <p>Участник Рофл-маркета</p>
        </div>
        <div className="account-actions">
          <Link className="account-back" to="/">Назад к ленте</Link>
          <button type="button" className="account-logout" disabled={logoutBusy} onClick={onLogout}>
            {logoutBusy ? 'Выходим…' : 'Выйти'}
          </button>
        </div>
      </section>
      <section className="account-stats" aria-label="Статистика профиля">
        {['Репутация', 'Точность ставок', 'Всего ставок', 'Прибыль'].map(label =>
          <div className="account-stat" key={label}><strong aria-label="Нет данных">—</strong><p>{label}</p></div>)}
      </section>
      <div className="account-toolbar">
        <div className="account-tabs" role="group" aria-label="Разделы кабинета">
          <button type="button" className={activity === "positions" ? "active" : ""} aria-pressed={activity === "positions"} onClick={() => setActivity("positions")}>Мои позиции</button>
          <button type="button" className={activity === "created" ? "active" : ""} aria-pressed={activity === "created"} onClick={() => setActivity("created")}>Созданные</button>
        </div>
        <div className="account-wallet" aria-label="Доступный баланс">Кошелёк <span aria-hidden="true"> / </span> <span>{session.user.balance}</span> тугриков</div>
      </div>
      <div className="account-activity">
        {showPrivateData && (
          <>
            {activity === "positions"
              ? <AccountPositions key={positionsVersion} accountId={session.user.id} onSessionChanged={onSessionChanged} />
              : <AccountEvents accountId={session.user.id} onSessionChanged={onSessionChanged} />}
            <PendingResults accountId={session.user.id} onSessionChanged={onSessionChanged} />
            <OperationHistory accountId={session.user.id} onSessionChanged={onSessionChanged} />
          </>
        )}
      </div>
    </main>
  );
}

export function App() {
  const location = useLocation();
  const [session, setSession] = useState<Session>({ status: "loading" });
  const [positionsVersion, setPositionsVersion] = useState(0);
  const [activity, setActivity] = useState<"positions" | "created">("positions");
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const sessionVersion = useRef(0);
  const pendingAuth = useRef(false);
  const remoteChanged = useRef(false);
  const refreshSession = useCallback(async () => {
    const version = ++sessionVersion.current;
    setSession(current => current.status === "guest" ? current : { status: "loading" });
    try {
      const user = await getSession();
      if (version === sessionVersion.current)
        setSession(user ? { status: "signed-in", user } : { status: "guest" });
    } catch {
      if (version === sessionVersion.current) {
        setSession(current => current.status === "loading" ? { status: "unavailable" } : current);
      }
    }
  }, []);
  const reconcileSession = useCallback(() => {
    if (!pendingAuth.current) void refreshSession();
  }, [refreshSession]);
  const refreshAfterTrade = useCallback(async () => {
    setPositionsVersion(version => version + 1);
    const version = ++sessionVersion.current;
    try {
      const user = await getSession();
      if (version === sessionVersion.current)
        setSession(user ? { status: "signed-in", user } : { status: "guest" });
    } catch {
      if (version === sessionVersion.current) setSession({ status: "unavailable" });
    }
  }, []);
  useEffect(() => {
    const unsubscribe = subscribeToAuthenticationChanges(({ phase, source, pending }) => {
      pendingAuth.current = pending;
      if (source === "remote") remoteChanged.current = true;
      if (phase === "start") {
        sessionVersion.current++;
        if (source === "remote") {
          setSession(current => current.status === "signed-in" ? { status: "loading" } : current);
        }
      } else if (!pending && remoteChanged.current) {
        remoteChanged.current = false;
        void refreshSession();
      }
    });
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') reconcileSession();
    };
    window.addEventListener('focus', reconcileSession);
    document.addEventListener('visibilitychange', onVisibilityChange);
    void refreshSession();
    return () => {
      sessionVersion.current++;
      unsubscribe();
      window.removeEventListener('focus', reconcileSession);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [reconcileSession, refreshSession]);
  async function signOut() {
    if (logoutBusy) return;
    setLogoutBusy(true);
    setLogoutError("");
    const finishAuthenticationChange = await beginAuthenticationChange();
    try {
      await logout();
      sessionVersion.current++;
      setSession({ status: "guest" });
    } catch {
      setLogoutError(
        "Не удалось подтвердить выход. Проверьте состояние сессии.",
      );
      if (!remoteChanged.current) await refreshSession();
    } finally {
      finishAuthenticationChange();
      setLogoutBusy(false);
    }
  }
  const eventPage = location.pathname.startsWith("/events/") && location.pathname !== "/events/new";
  const authenticated = (user: User) => {
    sessionVersion.current++;
    setSession(remoteChanged.current ? { status: "loading" } : { status: "signed-in", user });
  };
  return (
    <>
      <a className="skip-link" href="#main-content">Перейти к содержимому</a>
      <header className={location.pathname === "/account" ? "site-header account-header" : location.pathname === "/" || eventPage ? "site-header home-header" : "site-header"}>
        <Link className="brand" to="/">
          <span className="brand-mark">РМ</span>
          <span>Рофл-маркет</span>
        </Link>
        {location.pathname === "/account" && session.status === "signed-in" && <Link className="account-header-search" to="/">Найти событие…</Link>}
        <nav aria-label="Основная навигация">
          {eventPage && <Link className="desk-feed" to="/">События</Link>}
          {location.pathname === "/" && <Guide />}
          {session.status === "signed-in" ? (
            <>
              {eventPage && <Link className="join desk-create" to="/events/new">+ Создать событие</Link>}
              {location.pathname === "/account" && <>
                <Link className="account-header-create" to="/events/new">+ Создать событие</Link>
                <span className="account-header-balance" aria-label="Баланс">◉ {session.user.balance}</span>
              </>}
              <Link className={location.pathname === "/account" ? "account-header-avatar" : undefined} to="/account" aria-label={location.pathname === "/account" ? `Профиль ${session.user.login}` : undefined}>{location.pathname === "/account" ? session.user.login.slice(0, 1).toUpperCase() : session.user.login}</Link>
              {location.pathname !== '/account' && <button
                className="header-button"
                type="button"
                disabled={logoutBusy}
                onClick={signOut}
              >
                {logoutBusy ? "Выходим…" : "Выйти"}
              </button>}
            </>
          ) : session.status === "guest" ? (
            location.pathname === "/" ? <>
              <Link to="/login">Войти</Link>
              <Link className="join" to="/register">Создать аккаунт</Link>
            </> : location.pathname === "/login" || location.pathname === "/register"
              ? <Link to="/">К событиям →</Link> : <Link to="/login">Войти</Link>
          ) : null}
        </nav>
      </header>
      {logoutError && (
        <p className="global-error" role="alert">
          {logoutError}
        </p>
      )}
      {session.status === "loading" ? (
        <main id="main-content" tabIndex={-1} className="status-page">
          <Skeleton layout="session" label="Проверяем сессию…" />
        </main>
      ) : session.status === "unavailable" ? (
        <main id="main-content" tabIndex={-1} className="status-page">
          <Roflik mood="error"/>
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
          <Route path="/" element={<Events guest={session.status === "guest"} />} />
          <Route
  path="/events/new"
  element={
    session.status === "signed-in" && !logoutBusy
      ? <CreateEvent key={session.user.id} userId={session.user.id} onSessionChanged={reconcileSession} />
      : <Navigate to="/login" state={{ from: "/events/new" }} replace />
  }
      />
      <Route
        path="/events/:id"
        element={
          <Events
            balance={session.status === "signed-in" ? session.user.balance : undefined}
            userId={session.status === "signed-in" && !logoutBusy ? session.user.id : undefined}
            onTradeExecuted={() => void refreshAfterTrade()}
            onSessionChanged={reconcileSession}
          />
        }
      />
          <Route
            path="/account"
            element={
              <Account
                key={session.status === "signed-in" ? session.user.id : "guest"}
                session={session}
                showPrivateData={!logoutBusy}
                positionsVersion={positionsVersion}
                activity={activity}
                setActivity={setActivity}
                onSessionChanged={reconcileSession}
                onLogout={signOut}
                logoutBusy={logoutBusy}
              />
            }
          />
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
              <main id="main-content" tabIndex={-1} className="page-shell">
                <div className="content-card market-state">
                  <Roflik mood="missing"/>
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
