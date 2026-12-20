import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ApiError, getSession, login, register, type User } from "./api";
import { beginAuthenticationChange } from "./authEvents";
import { ThemeRoflik } from "./MarketFeedback";

type FieldErrors = { login?: string; password?: string };

function safeDestination(value: unknown): string {
  return typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\") &&
    !value.startsWith("/login") &&
    !value.startsWith("/register")
    ? value
    : "/account";
}

function validate(loginValue: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  if (!/^[A-Za-z0-9_]{8,30}$/.test(loginValue.trim()))
    errors.login =
      "Логин: от 8 до 30 латинских букв, цифр или знаков подчёркивания.";
  if ([...password].length < 8 || [...password].length > 60)
    errors.password = "Пароль должен содержать от 8 до 60 символов.";
  return errors;
}

export function AuthPage({
  mode,
  onAuthenticated,
}: {
  mode: "login" | "register";
  onAuthenticated: (user: User) => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const destination = safeDestination(
    (location.state as { from?: unknown } | null)?.from,
  );
  const [loginValue, setLoginValue] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [unknownResult, setUnknownResult] = useState(false);
  const [otherUser, setOtherUser] = useState<User | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const isRegister = mode === "register";

  function finish(user: User) {
    onAuthenticated(user);
    navigate(destination, { replace: true });
  }

  async function checkSession(): Promise<boolean> {
    try {
      const current = await getSession();
      if (!current) return false;
      if (current.login.toLowerCase() === loginValue.trim().toLowerCase())
        finish(current);
      else {
        setOtherUser(current);
        setMessage(
          `Сейчас выполнен вход как ${current.login}. Продолжите в этом аккаунте или выйдите из него.`,
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || unknownResult || otherUser) return;
    const invalid = validate(loginValue, password);
    setErrors(invalid);
    setMessage("");
    if (Object.keys(invalid).length) return;
    setBusy(true);
    const finishAuthenticationChange = await beginAuthenticationChange();
    try {
      finish(
        await (isRegister ? register : login)(loginValue.trim(), password),
      );
    } catch (error) {
      if (error instanceof ApiError && error.code === "ALREADY_AUTHENTICATED") {
        if (!(await checkSession()))
          setMessage(
            "Не удалось проверить текущую сессию. Обновите страницу и попробуйте ещё раз.",
          );
      } else if (
        error instanceof ApiError &&
        error.code === "INVALID_CREDENTIALS"
      ) {
        setMessage("Не удалось войти. Проверьте логин и пароль.");
      } else if (error instanceof ApiError && error.code === "LOGIN_TAKEN") {
        setErrors({
          login: "Этот логин уже занят. Выберите другой или попробуйте войти.",
        });
      } else if (
        error instanceof ApiError &&
        error.code === "INVALID_INPUT" &&
        (error.field === "login" || error.field === "password")
      ) {
        setErrors({ [error.field]: "Проверьте значение этого поля." });
      } else if (
        isRegister &&
        (!(error instanceof ApiError) || error.uncertain)
      ) {
        if (!(await checkSession())) {
          setUnknownResult(true);
          setMessage(
            "Не удалось узнать результат регистрации. Проверьте соединение и попробуйте войти с теми же данными.",
          );
        }
      } else if (error instanceof ApiError && error.uncertain) {
        if (!(await checkSession())) {
          setMessage("Не удалось подтвердить вход. Проверьте соединение и попробуйте ещё раз.");
        }
      } else {
        setMessage(
          "Сервис временно недоступен. Проверьте соединение и попробуйте ещё раз.",
        );
      }
    } finally {
      finishAuthenticationChange();
      setBusy(false);
    }
  }

  async function tryLogin() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    const finishAuthenticationChange = await beginAuthenticationChange();
    try {
      finish(await login(loginValue.trim(), password));
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.code === "ALREADY_AUTHENTICATED" || error.uncertain) &&
        (await checkSession())
      )
        return;
      if (error instanceof ApiError && error.code === "INVALID_CREDENTIALS") {
        setUnknownResult(false);
        setMessage(
          "Не удалось войти. Исправьте данные или попробуйте зарегистрироваться снова.",
        );
      } else
        setMessage(
          "Не удалось проверить вход. Результат регистрации пока неизвестен; попробуйте войти ещё раз.",
        );
    } finally {
      finishAuthenticationChange();
      setBusy(false);
    }
  }

  return (
    <main id="main-content" tabIndex={-1} className="auth-layout">
      <section className="auth-intro" aria-label="О проекте">
        <div>
          <ThemeRoflik className="auth-roflik" />
          <p className="intro-label">ПРОГНОЗЫ ВМЕСТЕ С ДРУЗЬЯМИ</p>
          <h1>Ставь на обещания друзей.</h1>
          <p>Выбирай исход и следи за событиями. Только игровые тугрики.</p>
        </div>
        <p className="intro-footer">Игровая валюта · Настоящие эмоции</p>
      </section>
      <section className="auth-side">
        <div className="auth-card">
          <p className="eyebrow">РОФЛ-МАРКЕТ</p>
          <h2>{isRegister ? "Создать аккаунт" : "Добро пожаловать!"}</h2>
          <p className="auth-subtitle">
            {isRegister
              ? "Придумайте логин и пароль, чтобы присоединиться."
              : "Войдите, чтобы продолжить."}
          </p>
          <nav className="auth-tabs" aria-label="Вход и регистрация">
            <Link
              className={!isRegister ? "active" : ""}
              aria-current={!isRegister ? "page" : undefined}
              to="/login"
              state={{ from: destination }}
            >
              Вход
            </Link>
            <Link
              className={isRegister ? "active" : ""}
              aria-current={isRegister ? "page" : undefined}
              to="/register"
              state={{ from: destination }}
            >
              Регистрация
            </Link>
          </nav>
          <form onSubmit={submit} noValidate>
            <div className="field">
              <label htmlFor="login">Логин</label>
              <input
                id="login"
                autoComplete="username"
                value={loginValue}
                onChange={(event) => setLoginValue(event.target.value)}
                aria-invalid={Boolean(errors.login)}
                aria-describedby={errors.login ? "login-error" : "login-help"}
                disabled={busy || unknownResult || Boolean(otherUser)}
              />
              <p
                className={errors.login ? "field-error" : "field-help"}
                id={errors.login ? "login-error" : "login-help"}
              >
                {errors.login || "8–30 символов: латинские буквы, цифры и _"}
              </p>
            </div>
            <div className="field">
              <label htmlFor="password">Пароль</label>
              <div className="password-field">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={
                    isRegister ? "new-password" : "current-password"
                  }
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  aria-invalid={Boolean(errors.password)}
                  aria-describedby={
                    errors.password ? "password-error" : "password-help"
                  }
                  disabled={busy || unknownResult || Boolean(otherUser)}
                />
                <button
                  type="button"
                  className="show-password"
                  aria-label={
                    showPassword ? "Скрыть пароль" : "Показать пароль"
                  }
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? "Скрыть" : "Показать"}
                </button>
              </div>
              <p
                className={errors.password ? "field-error" : "field-help"}
                id={errors.password ? "password-error" : "password-help"}
              >
                {errors.password ||
                  (isRegister ? "От 8 до 60 символов" : "\u00a0")}
              </p>
            </div>
            {message && (
              <p className="form-message" role="alert">
                {message}
              </p>
            )}
            {otherUser ? (
              <button
                className="primary-button"
                type="button"
                onClick={() => {
                  onAuthenticated(otherUser);
                  navigate("/account", { replace: true });
                }}
              >
                Продолжить как {otherUser.login}
              </button>
            ) : unknownResult ? (
              <button
                className="primary-button"
                type="button"
                disabled={busy}
                onClick={tryLogin}
              >
                {busy ? "Проверяем…" : "Попробовать войти"}
              </button>
            ) : (
              <button className="primary-button" type="submit" disabled={busy}>
                {busy
                  ? "Подождите…"
                  : isRegister
                    ? "Зарегистрироваться"
                    : "Войти"}
              </button>
            )}
          </form>
          <p className="auth-footnote">
            {isRegister ? "Уже есть аккаунт? " : "Впервые здесь? "}
            <Link
              to={isRegister ? "/login" : "/register"}
              state={{ from: destination }}
            >
              {isRegister ? "Войти" : "Зарегистрироваться"}
            </Link>
          </p>
        </div>
      </section>
    </main>
  );
}
