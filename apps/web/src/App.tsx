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
import "./account.css";
import { Guide } from "./Landing";
import { Events } from "./Events";
import { CreateEvent } from "./CreateEvent";
import { AtmosphereToggle, SiteAtmosphere, useAtmosphere } from "./SiteAtmosphere";
import { SiteFooter } from "./SiteFooter";

type Session =
  | { status: "loading" | "unavailable" | "guest" }
  | { status: "signed-in"; user: User };

function Account({ session, showPrivateData, positionsVersion, activity, setActivity, onSessionChanged }: {
  session: Session;
  showPrivateData: boolean;
  positionsVersion: number;
  activity: "positions" | "created";
  setActivity: (value: "positions" | "created") => void;
  onSessionChanged: () => void;
}) {
  const location = useLocation();
  if (session.status === "guest")
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (session.status !== "signed-in") return null;
  return (
    <main id="main-content" tabIndex={-1} className="page-shell account-page">
      <div className="account-overview">
        <section className="account-profile" aria-label="Профиль">
          <div className="account-avatar" aria-hidden="true">{session.user.login.slice(0, 1).toUpperCase()}</div>
          <div className="account-identity">
            <p>Личный кабинет</p>
            <h1>{session.user.login}</h1>
          </div>
        </section>
        {showPrivateData && <section className="account-wallet snow-capped" aria-labelledby="account-balance-label">
          <div className="account-wallet-icon" aria-hidden="true">
            <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 8V5a1 1 0 0 0-1.3-1L5 7m14 1H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Zm2 4h-5a2 2 0 0 0 0 4h5m-4.5-2h.01"/>
            </svg>
          </div>
          <div>
            <h2 id="account-balance-label">Доступный баланс</h2>
            <p><strong>{session.user.balance}</strong> <span>тугриков</span></p>
          </div>
        </section>}
      </div>
      {showPrivateData && <>
        <PendingResults accountId={session.user.id} onSessionChanged={onSessionChanged} />
        <div className="account-activity">
          <section className="account-panel" aria-labelledby="account-events-heading">
            <h2 id="account-events-heading">События и позиции</h2>
            <div className="account-tabs" role="group" aria-label="Разделы кабинета">
              <button type="button" aria-pressed={activity === "positions"} onClick={() => setActivity("positions")}>Мои позиции</button>
              <button type="button" aria-pressed={activity === "created"} onClick={() => setActivity("created")}>Созданные</button>
            </div>
            {activity === "positions"
              ? <AccountPositions key={positionsVersion} accountId={session.user.id} onSessionChanged={onSessionChanged} />
              : <AccountEvents accountId={session.user.id} onSessionChanged={onSessionChanged} />}
          </section>
          <OperationHistory accountId={session.user.id} onSessionChanged={onSessionChanged} />
        </div>
      </>}
    </main>
  );
}

export function App() {
  const atmosphere = useAtmosphere();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const menuToggle = useRef<HTMLButtonElement>(null);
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
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !header.current?.contains(event.target)) setMenuOpen(false);
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || document.activeElement?.closest("dialog[open]")) return;
      setMenuOpen(false);
      const toggle = menuToggle.current;
      if (toggle && getComputedStyle(toggle).display !== "none") toggle.focus();
    }
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [menuOpen]);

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
  const feedPage = location.pathname === "/";
  const loginPage = location.pathname === "/login";
  const registerPage = location.pathname === "/register";
  const publicPage = feedPage || eventPage;
  const publicSessionError = session.status === "unavailable" && publicPage;
  const authenticated = (user: User) => {
    sessionVersion.current++;
    setSession(remoteChanged.current ? { status: "loading" } : { status: "signed-in", user });
  };
  return (
    <SiteAtmosphere theme={atmosphere.theme}>
      <a className="skip-link" href="#main-content">Перейти к содержимому</a>
      <header className="site-header home-header" ref={header}>
        <Link className="brand" to="/" onClick={() => setMenuOpen(false)}>
          <span className="brand-mark">РМ</span>
          <span>Рофл-маркет</span>
        </Link>
        <button className="header-menu-toggle" type="button" ref={menuToggle} aria-expanded={menuOpen}
          aria-controls="header-navigation" onClick={() => setMenuOpen(open => !open)}>
          <svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" aria-hidden="true">
            <path d={menuOpen ? "m5 5 10 10M15 5 5 15" : "M3 5h14M3 10h14M3 15h14"} />
          </svg>
          Меню
        </button>
        <nav className="header-nav" id="header-navigation" aria-label="Основная навигация" data-open={menuOpen}
          onClick={event => { if ((event.target as Element).closest("a")) setMenuOpen(false); }}>
          <div className="header-preferences">
            {feedPage && <Guide />}
            <AtmosphereToggle {...atmosphere} />
          </div>
          <div className="header-links">
            <Link to="/" aria-current={feedPage ? "page" : eventPage ? "location" : undefined}>События</Link>
            {session.status === "signed-in" ? <>
              <Link className="join" to="/events/new" aria-current={location.pathname === "/events/new" ? "page" : undefined}>
                <span aria-hidden="true">+</span> Создать событие
              </Link>
              <Link className="header-account-link" to="/account" aria-current={location.pathname === "/account" ? "page" : undefined}>
                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none"
                  stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <circle cx="10" cy="6.25" r="2.75" />
                  <path d="M4.6 16v-1.1c0-2 2.4-3.5 5.4-3.5s5.4 1.5 5.4 3.5V16" />
                </svg>
                <span>Аккаунт</span>
              </Link>
            </> : (session.status === "guest" || publicSessionError) && <>
              <Link to="/login" aria-current={loginPage ? "page" : undefined}>Войти</Link>
              {(feedPage || loginPage || registerPage) && <Link className="join" to="/register"
                aria-current={registerPage ? "page" : undefined}>Создать аккаунт</Link>}
            </>}
          </div>
          {session.status === "signed-in" && <div className="header-session">
            <button className="header-button header-logout" type="button" disabled={logoutBusy} onClick={signOut}>
              {logoutBusy ? "Выходим…" : "Выйти"}
            </button>
          </div>}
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
