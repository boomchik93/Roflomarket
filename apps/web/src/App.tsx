import { Roflik, Skeleton } from './MarketFeedback';
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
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
import { AtmosphereToggle, SiteAtmosphere, useAtmosphere } from "./SiteAtmosphere";
import { SiteFooter } from "./SiteFooter";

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
  const atmosphere = useAtmosphere();
  const location = useLocation();
  const navigate = useNavigate();
  const [session, setSession] = useState<Session>({ status: "loading" });
  const [positionsVersion, setPositionsVersion] = useState(0);
  const [activity, setActivity] = useState<"positions" | "created">("positions");
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const logoutRequested = useRef(false);
  const sessionVersion = useRef(0);
  const pendingAuth = useRef(false);
  const remoteChanged = useRef(false);

  useEffect(() => {
    if (!logoutRequested.current || logoutBusy) return;
    if (session.status === "guest") {
      logoutRequested.current = false;
      setLogoutError("");
      navigate("/login", { replace: true });
    } else if (session.status === "signed-in") {
      logoutRequested.current = false;
    }
  }, [session.status, logoutBusy, navigate]);

  const refreshSession = useCallback(async (background = false) => {
    const version = ++sessionVersion.current;
    if (!background) setSession(current => current.status === "guest" ? current : { status: "loading" });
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
  const refreshAfterTrade = useCallback(() => {
    setPositionsVersion(version => version + 1);
    void refreshSession(true);
  }, [refreshSession]);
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
    const recheckInBackground = () => {
      if (document.visibilityState === 'visible' && !pendingAuth.current) void refreshSession(true);
    };
    window.addEventListener('focus', recheckInBackground);
    document.addEventListener('visibilitychange', recheckInBackground);
    void refreshSession();
    return () => {
      sessionVersion.current++;
      unsubscribe();
      window.removeEventListener('focus', recheckInBackground);
      document.removeEventListener('visibilitychange', recheckInBackground);
    };
  }, [refreshSession]);
  async function signOut() {
    if (logoutBusy) return;
    logoutRequested.current = true;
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
  const accountPage = location.pathname === "/account";
  const publicPage = location.pathname === "/" || eventPage;
  const publicSessionError = session.status === "unavailable" && publicPage;
  const authenticated = (user: User) => {
    sessionVersion.current++;
    setSession(remoteChanged.current ? { status: "loading" } : { status: "signed-in", user });
  };
  return (
    <SiteAtmosphere theme={atmosphere.theme}>
      <a className="skip-link" href="#main-content">Перейти к содержимому</a>
      <header className={accountPage ? "site-header account-header"
        : location.pathname === "/" || eventPage ? "site-header home-header" : "site-header"}>
        <Link className="brand" to="/">
          <span className="brand-mark">РМ</span>
          <span>Рофл-маркет</span>
        </Link>
        <AtmosphereToggle {...atmosphere} />
        <nav aria-label="Основная навигация">
          {eventPage && <Link className="desk-feed" to="/">События</Link>}
          {accountPage && <Link className="navigation-link" to="/">Лента событий</Link>}
          {location.pathname === "/" && <Guide />}
          {session.status === "signed-in" ? (
            <>
              {eventPage && <Link className="join desk-create" to="/events/new">+ Создать событие</Link>}
              {accountPage ? <Link className="account-header-create" to="/events/new">+ Создать событие</Link> : <>
                <Link className="header-account-link" to="/account">
                  <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none"
                    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <circle cx="10" cy="6.25" r="2.75" />
                    <path d="M4.6 16v-1.1c0-2 2.4-3.5 5.4-3.5s5.4 1.5 5.4 3.5V16" />
                  </svg>
                  <span>Аккаунт</span>
                </Link>
                <button className="header-button header-logout" type="button" disabled={logoutBusy} onClick={signOut}>
                  {logoutBusy ? "Выходим…" : "Выйти"}
                </button>
              </>}
            </>
          ) : session.status === "guest" || publicSessionError ? (
            location.pathname === "/" ? <>
              <Link to="/login">Войти</Link>
              <Link className="join" to="/register">Создать аккаунт</Link>
            </> : location.pathname === "/login" || location.pathname === "/register"
              ? <Link className="navigation-link" to="/">К событиям →</Link> : <Link to="/login">Войти</Link>
          ) : null}
        </nav>
      </header>
      {logoutError && (
        <p className="global-error" role="alert">
          {logoutError}
        </p>
      )}
      {publicSessionError && <div className="global-error public-session-error">
        <span role="status">Не удалось проверить сессию. События доступны для просмотра.</span>
        <button type="button" className="primary-button" onClick={() => void refreshSession(true)}>Попробовать снова</button>
      </div>}
      {session.status === "loading" && !publicPage ? (
        <main id="main-content" tabIndex={-1} className="status-page">
          <Skeleton layout="session" label="Проверяем сессию…" />
        </main>
      ) : session.status === "unavailable" && !publicSessionError ? (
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
          <Route path="/" element={<Events guest={session.status !== "signed-in"} />} />
          <Route path="/events/new" element={
            session.status !== "signed-in"
              ? <Navigate to="/login" state={{ from: "/events/new" }} replace />
              : logoutBusy
                ? <main id="main-content" tabIndex={-1} className="status-page"><Skeleton label="Выходим из аккаунта…" layout="session" /></main>
                : <CreateEvent key={session.user.id} userId={session.user.id} onSessionChanged={reconcileSession} />
          } />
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
                  <Link className="navigation-link" to="/">Вернуться к ленте</Link>
                </div>
              </main>
            }
          />
        </Routes>
      )}
      <SiteFooter />
    </SiteAtmosphere>
  );
}
