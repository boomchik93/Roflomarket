import { Roflik, Skeleton } from './MarketFeedback';
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { AuthPage, authDestination } from "./AuthPage";
import { getSession, logout, type User } from "./api";
import { beginAuthenticationChange, subscribeToAuthenticationChanges } from "./authEvents";
import { OperationHistory } from "./OperationHistory";
import { PendingResults } from "./PendingResults";
import { AccountPositions } from "./AccountPositions";
import { AccountEvents } from "./AccountEvents";
import { ProfileEdit, type Profile } from "./ProfileEdit";
import { ProfileIdentity } from "./ProfileIdentity";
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

const balanceFormat = new Intl.NumberFormat("ru-RU");

function HeaderBalance({ balance, compact = false }: { balance: string; compact?: boolean }) {
  const amount = /^[0-9]+$/.test(balance) ? balanceFormat.format(BigInt(balance)) : balance;

  return <div className={compact ? "header-balance header-balance-mobile" : "header-balance header-balance-desktop"}
    title={"Баланс: " + amount + " ₮"}>
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 8V5a1 1 0 0 0-1.3-1L5 7m14 1H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Zm2 4h-5a2 2 0 0 0 0 4h5m-4.5-2h.01" />
    </svg>
    <span className="visually-hidden">Баланс в тугриках</span>
    {!compact && <span aria-hidden="true">Баланс</span>}
    <strong>{amount}</strong><span aria-hidden="true">₮</span>
  </div>;
}

function Account({ user, showPrivateData, positionsVersion, activity, setActivity, onSessionChanged }: {
  user: User;
  showPrivateData: boolean;
  positionsVersion: number;
  activity: "positions" | "created";
  setActivity: (value: "positions" | "created") => void;
  onSessionChanged: () => void;
}) {
  return (
    <main id="main-content" tabIndex={-1} className="page-shell account-page">
      <div className="account-overview">
        <section className="account-profile account-profile-with-edit" aria-label="Профиль">
          <ProfileIdentity userId={user.id} login={user.login} onSessionChanged={onSessionChanged} />
          <Link className="profile-edit-link" to="/account/edit">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m15 5 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20Z" />
            </svg>
            Редактировать
          </Link>
        </section>
        {showPrivateData && <section className="account-wallet snow-capped" aria-labelledby="account-balance-label">
          <div className="account-wallet-icon" aria-hidden="true">
            <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 8V5a1 1 0 0 0-1.3-1L5 7m14 1H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Zm2 4h-5a2 2 0 0 0 0 4h5m-4.5-2h.01"/>
            </svg>
          </div>
          <div>
            <h2 id="account-balance-label">Доступный баланс</h2>
            <p><strong>{user.balance}</strong> <span>тугриков</span></p>
          </div>
        </section>}
      </div>
      {showPrivateData && <>
        <PendingResults accountId={user.id} onSessionChanged={onSessionChanged} />
        <div className="account-activity">
          <section className="account-panel" aria-labelledby="account-events-heading">
            <h2 id="account-events-heading">События и позиции</h2>
            <div className="account-tabs" role="group" aria-label="Разделы кабинета">
              <button type="button" aria-pressed={activity === "positions"} onClick={() => setActivity("positions")}>Мои позиции</button>
              <button type="button" aria-pressed={activity === "created"} onClick={() => setActivity("created")}>Созданные</button>
            </div>
            {activity === "positions"
              ? <AccountPositions key={positionsVersion} accountId={user.id} onSessionChanged={onSessionChanged} />
              : <AccountEvents accountId={user.id} onSessionChanged={onSessionChanged} />}
          </section>
          <OperationHistory accountId={user.id} onSessionChanged={onSessionChanged} />
        </div>
      </>}
    </main>
  );
}

export function App() {
  const atmosphere = useAtmosphere();
  const location = useLocation();
  const navigate = useNavigate();
  const feedPage = location.pathname === "/";
  const [menuOpen, setMenuOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const [session, setSession] = useState<Session>({ status: "loading" });
  const [positionsVersion, setPositionsVersion] = useState(0);
  const [activity, setActivity] = useState<"positions" | "created">("positions");
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutRequested, setLogoutRequested] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const profileDraft = useRef<{ userId: string; profile: Profile } | null>(null);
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
    if (session.status === "guest") {
      setLogoutError("");
      if (logoutRequested && !logoutBusy) {
        profileDraft.current = null;
        setLogoutRequested(false);
        setSignedOut(true);
        if (feedPage) navigate("/login", { replace: true });
      }
    } else if (session.status === "signed-in" && !logoutBusy) {
      setLogoutRequested(false);
      setSignedOut(false);
    }
  }, [session.status, logoutRequested, logoutBusy, feedPage, navigate]);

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
    setLogoutRequested(true);
    setLogoutBusy(true);
    setLogoutError("");
    const finishAuthenticationChange = await beginAuthenticationChange();
    try {
      await logout();
      sessionVersion.current++;
      setSession({ status: "guest" });
      profileDraft.current = null;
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
  const loginPage = location.pathname === "/login";
  const registerPage = location.pathname === "/register";
  const authPage = loginPage || registerPage;
  const user = session.status === "signed-in" ? session.user : null;
  const brand = <><span className="brand-mark" aria-hidden="true">РМ</span><span>Рофл-маркет</span></>;
  const authenticated = (user: User) => {
    sessionVersion.current++;
    setSession(remoteChanged.current ? { status: "loading" } : { status: "signed-in", user });
  };
  return (
    <SiteAtmosphere theme={atmosphere.theme}>
      <a className="skip-link" href="#main-content">Перейти к содержимому</a>
      <header className="site-header home-header" ref={header} onBlur={event => {
        if (menuOpen && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
      }}>
        <Link className="brand" to="/" onClick={() => setMenuOpen(false)}>{brand}</Link>
        <div className="header-mobile-controls">
          {user && <HeaderBalance balance={user.balance} compact />}
          <button className="header-menu-toggle" type="button" ref={menuToggle} aria-expanded={menuOpen}
            aria-label="Меню" aria-controls="header-navigation" onClick={() => setMenuOpen(open => !open)}>
            <svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
              strokeLinecap="round" aria-hidden="true">
              <path d={menuOpen ? "m5 5 10 10M15 5 5 15" : "M3 5h14M3 10h14M3 15h14"} />
            </svg>
            <span>Меню</span>
          </button>
        </div>
        <nav className="header-nav" id="header-navigation" aria-label="Основная навигация" data-open={menuOpen}
          onClick={event => { if ((event.target as Element).closest("a")) setMenuOpen(false); }}>
          <div className="header-preferences">
            {feedPage && <Guide />}
            <AtmosphereToggle {...atmosphere} />
          </div>
          <div className="header-links">
            {(user || (session.status === "guest" && (signedOut || logoutRequested))) && (
              <Link to="/" aria-current={feedPage ? "page" : eventPage ? "location" : undefined}>События</Link>
            )}
            {user ? <>
              <Link className="join" to="/events/new" aria-current={location.pathname === "/events/new" ? "page" : undefined}>
                <span aria-hidden="true">+</span> Создать событие
              </Link>
              <HeaderBalance balance={user.balance} />
              <Link className="header-account-link" to="/account" aria-current={location.pathname === "/account" ? "page" : undefined}>
                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none"
                  stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <circle cx="10" cy="6.25" r="2.75" />
                  <path d="M4.6 16v-1.1c0-2 2.4-3.5 5.4-3.5s5.4 1.5 5.4 3.5V16" />
                </svg>
                <span>Аккаунт</span>
              </Link>
            </> : (feedPage || (session.status === "guest" && authPage)) && <>
              <Link to="/login" state={location.state} aria-current={loginPage ? "page" : undefined}>Войти</Link>
              <Link className="join" to="/register" state={location.state}
                aria-current={registerPage ? "page" : undefined}>Создать аккаунт</Link>
            </>}
          </div>
          {user && <div className="header-session">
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
      {feedPage ? <Events guest={!user} /> : session.status === "loading" ? (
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
      ) : !user ? (
        authPage ? <AuthPage key={location.pathname} mode={loginPage ? "login" : "register"} onAuthenticated={authenticated} />
          : <Navigate to="/login" state={logoutRequested ? undefined : { from: location.pathname + location.search + location.hash }} replace />
      ) : authPage ? <Navigate to={authDestination(location.state)} replace /> : (
        <Routes>
          <Route path="/events/new" element={
            logoutBusy
              ? <main id="main-content" tabIndex={-1} className="status-page"><Skeleton label="Выходим из аккаунта…" layout="session" /></main>
              : <CreateEvent key={user.id} userId={user.id} onSessionChanged={reconcileSession} />
          } />
          <Route
            path="/events/:id"
            element={<Events balance={user.balance} userId={logoutBusy ? undefined : user.id}
              onTradeExecuted={refreshAfterTrade} onSessionChanged={reconcileSession} />}
          />
          <Route path="/account/edit" element={logoutBusy
            ? <main id="main-content" tabIndex={-1} className="status-page"><Skeleton label="Выходим из аккаунта…" layout="session" /></main>
            : <ProfileEdit key={user.id} userId={user.id} login={user.login} onSessionChanged={reconcileSession} draft={profileDraft} />} />
          <Route
            path="/account"
            element={
              <Account
                key={user.id}
                user={user}
                showPrivateData={!logoutBusy}
                positionsVersion={positionsVersion}
                activity={activity}
                setActivity={setActivity}
                onSessionChanged={reconcileSession}
              />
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
