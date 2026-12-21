// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "./App";
import { PendingResultsView } from "./PendingResults";
import { HistoryItem } from './OperationHistory';

vi.mock("./quoteStream", () => ({ watchQuotes: () => () => {} }));

test('history explains payouts and refunds without a trade', () => {
  const item = { id: '1', eventId: '2', question: 'Будет ли снег?', amount: '225',
    createdAt: '2030-01-01T10:00:00Z', shares: null };
  const payout = renderToStaticMarkup(<MemoryRouter><HistoryItem operation={{ ...item, kind: 'PAYOUT', outcome: 'NO' }} /></MemoryRouter>);
  expect(payout).toContain('Выплата за выигрыш');
  expect(payout).toContain('Победивший исход — НЕТ');
  expect(payout).toContain(item.question);
  expect(payout).toContain('href="/events/2"');
  const refund = renderToStaticMarkup(<MemoryRouter><HistoryItem operation={{ ...item, kind: 'REFUND', outcome: null }} /></MemoryRouter>);
  expect(refund).toContain('Возврат при отмене события');
  expect(refund).toContain(item.question);
  expect(refund).not.toContain('Победивший исход');
});
vi.mock("./OperationHistory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./OperationHistory")>()),
  OperationHistory: () => <div>История операций</div>,
}));
vi.mock("./PendingResults", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./PendingResults")>()),
  PendingResults: () => <div>Ожидающие результаты</div>,
}));

const user = { id: "user-1", login: "polina_2026", balance: "1000" };
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function stubAuthFetch(fetchMock: (path: string, options?: RequestInit) => Promise<Response>) {
  vi.stubGlobal("fetch", (path: string, options?: RequestInit) =>
    (path === "/api/me/positions?include=question" || path === "/api/me/profile") ? Promise.resolve(json({ items: [] })) : fetchMock(path, options));
}
function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test.each([
  ["/", "События", "page"],
  ["/events/event-1", "События", "location"],
  ["/events/new", "Создать событие", "page"],
  ["/account", "Аккаунт", "page"],
  ["/missing", null, null],
])("shared navigation is available on %s", async (path, activeName, current) => {
  stubAuthFetch(async url => url === "/api/auth/session" ? json({ user }) :
    url === "/api/events/event-1" ? json({}, 404) : json({ items: [], hasMore: false }));
  open(path);
  const nav = within(screen.getByRole("navigation", { name: "Основная навигация" }));
  expect((await nav.findByRole("link", { name: "События" })).getAttribute("href")).toBe("/");
  expect((await nav.findByRole("link", { name: "Создать событие" })).getAttribute("href")).toBe("/events/new");
  const account = nav.getByRole("link", { name: "Аккаунт" });
  expect(account.getAttribute("href")).toBe("/account");
  expect(account.previousElementSibling).toBe(nav.getByTitle(/Баланс: 1\s000 ₮/));
  const mobileControls = screen.getByRole("button", { name: "Меню" }).parentElement!;
  expect(within(mobileControls).getByTitle(/Баланс: 1\s000 ₮/)).toBeTruthy();
  expect(nav.getByRole("button", { name: "Выйти" })).toBeTruthy();
  expect(nav.getByRole("button", { name: "Зимний" })).toBeTruthy();
  expect(!!nav.queryByRole("button", { name: "Как это работает" })).toBe(path === "/");
  const active = nav.queryByRole("link", { current: current === "location" ? "location" : "page" });
  expect(active).toBe(activeName ? nav.getByRole("link", { name: activeName }) : null);
});

test("header menu closes with Escape and when following a navigation link", async () => {
  stubAuthFetch(async url => url === "/api/auth/session" ? json({ user }) : json({ items: [], hasMore: false }));
  open("/");
  const actor = userEvent.setup();
  const menu = screen.getByRole("button", { name: "Меню" });
  const nav = within(screen.getByRole("navigation", { name: "Основная навигация" }));
  const help = await nav.findByRole("button", { name: "Как это работает" });
  const theme = nav.getByRole("button", { name: "Обычный" });
  expect(help.compareDocumentPosition(theme) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await actor.click(menu);
  expect(menu.getAttribute("aria-expanded")).toBe("true");
  await actor.tab();
  expect(document.activeElement).toBe(help);
  await actor.keyboard("{Escape}");
  expect(menu.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(menu);

  await actor.click(menu);
  await actor.click(await nav.findByRole("link", { name: "Аккаунт" }));
  await screen.findByRole("heading", { name: user.login });
  expect(menu.getAttribute("aria-expanded")).toBe("false");
});

test("the header menu closes when keyboard focus moves to the feed", async () => {
  stubAuthFetch(async url => url === "/api/auth/session" ? json({ user }) : json({ items: [], hasMore: false }));
  open("/");
  const actor = userEvent.setup();
  const menu = screen.getByRole("button", { name: "Меню" });
  const logout = await screen.findByRole("button", { name: "Выйти" });
  await actor.click(menu);
  logout.focus();
  await actor.tab();
  expect(document.activeElement?.closest("main")).toBeTruthy();
  expect(menu.getAttribute("aria-expanded")).toBe("false");
});

test.each([['/login', 'Войти'], ['/register', 'Создать аккаунт']])("auth navigation on %s omits the events link", async (path, current) => {
  stubAuthFetch(async () => json({ user: null }));
  open(path);
  const nav = within(screen.getByRole("navigation", { name: "Основная навигация" }));
  expect((await nav.findByRole("link", { name: current })).getAttribute("aria-current")).toBe("page");
  expect(nav.queryByRole("link", { name: "События" })).toBeNull();
});

test("the winter background survives navigation and reload and can be turned off", async () => {
  const actor = userEvent.setup();
  const storageKey = "roflomarket:atmosphere";
  localStorage.removeItem(storageKey);
  try {
    stubAuthFetch(async path => json(path === "/api/auth/login" ? { user } :
      path === "/api/events" ? { items: [], hasMore: false } : { user: null }));
    open("/");
    const winter = screen.getByRole("button", { name: "Зимний" });
    expect(winter.getAttribute("aria-pressed")).toBe("false");
    await actor.click(winter);
    expect(document.querySelector(".winter-snow")).toBeTruthy();

    await actor.click(screen.getByRole("link", { name: "Войти" }));
    await actor.type(await screen.findByLabelText("Логин"), "polina_2026");
    await actor.type(screen.getByLabelText("Пароль"), "test_pass_2026");
    await actor.click(screen.getByRole("button", { name: "Войти" }));
    await screen.findByRole("link", { name: "Аккаунт" });
    await actor.click(screen.getByRole("link", { name: "Рофл-маркет" }));
    await screen.findByRole("heading", { name: "Лента событий" });
    expect(document.querySelector(".site-atmosphere")?.getAttribute("data-atmosphere")).toBe("winter");
    await screen.findByText(/Событий не найдено/);
    expect(document.querySelector(".cat-empty")?.getAttribute("src")).toContain("#winter-empty");
    expect(document.querySelectorAll(".winter-snow")).toHaveLength(2);
    const mascot = () => document.querySelector(".feed-roflik img");
    expect(mascot()?.getAttribute("src")).toMatch(/#winter$/);

    await actor.click(screen.getByRole("button", { name: "Обычный" }));
    expect(mascot()?.getAttribute("src")).toMatch(/#feed-undress$/);
    await actor.click(screen.getByRole("button", { name: "Зимний" }));
    expect(mascot()?.getAttribute("src")).toMatch(/#feed-dress$/);
    const dressedMascot = mascot();
    await actor.click(screen.getByRole("button", { name: "Зимний" }));
    expect(mascot()).toBe(dressedMascot);

    cleanup();
    open("/login");
    expect(screen.getByRole("button", { name: "Зимний" }).getAttribute("aria-pressed")).toBe("true");
    await actor.click(screen.getByRole("button", { name: "Обычный" }));
    expect(document.querySelector(".winter-snow")).toBeNull();
    expect(localStorage.getItem(storageKey)).toBe("regular");
  } finally {
    localStorage.removeItem(storageKey);
  }
});

test("theme transitions keep the latest choice and respect reduced motion", async () => {
  const actor = userEvent.setup();
  const storageKey = "roflomarket:atmosphere";
  const start = vi.fn<(update: () => void) => void>();
  const ownTransition = Object.getOwnPropertyDescriptor(document, "startViewTransition");
  const matchMedia = vi.fn().mockReturnValue({ matches: true });
  localStorage.removeItem(storageKey);
  vi.stubGlobal("matchMedia", matchMedia);
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: start });
  try {
    stubAuthFetch(async () => json({ user: null }));
    open("/login");
    const regular = screen.getByRole("button", { name: "Обычный" });
    const winter = screen.getByRole("button", { name: "Зимний" });

    await actor.click(winter);
    await actor.click(regular);
    expect(start).toHaveBeenCalledTimes(2);
    await act(async () => { start.mock.calls[0][0](); start.mock.calls[1][0](); });
    expect(regular.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(".winter-snow")).toBeNull();

    await actor.click(winter);
    expect(winter.getAttribute("aria-pressed")).toBe("false");
    await act(async () => start.mock.calls[2][0]());
    expect(winter.getAttribute("aria-pressed")).toBe("true");

    matchMedia.mockReturnValue({ matches: false });
    await actor.click(regular);
    expect(start).toHaveBeenCalledTimes(3);
    expect(regular.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(storageKey)).toBe("regular");
  } finally {
    if (ownTransition) Object.defineProperty(document, "startViewTransition", ownTransition);
    else Reflect.deleteProperty(document, "startViewTransition");
    localStorage.removeItem(storageKey);
  }
});

test("keyboard users can find the link to the current main content", async () => {
  stubAuthFetch(vi.fn().mockResolvedValue(json({ user: null })));
  const actor = userEvent.setup();
  open("/login");
  await screen.findByLabelText("Логин");
  await actor.tab();
  const link = screen.getByRole("link", { name: "Перейти к содержимому" });
  expect(document.activeElement).toBe(link);
  expect(link.getAttribute("href")).toBe("#main-content");
  expect(screen.getByRole("main").id).toBe("main-content");
});

test("returning to a guest form keeps the entered login and password", async () => {
  stubAuthFetch(vi.fn().mockResolvedValueOnce(json({ user: null })).mockResolvedValueOnce(json({ user: null })));
  const actor = userEvent.setup();
  open("/login");
  await actor.type(await screen.findByLabelText("Логин"), "polina_2026");
  await actor.type(screen.getByLabelText("Пароль"), "test_pass_2026");
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect((screen.getByLabelText("Логин") as HTMLInputElement).value).toBe("polina_2026");
  expect((screen.getByLabelText("Пароль") as HTMLInputElement).value).toBe("test_pass_2026");
});

test("a lost login response checks the session and restores a confirmed login", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(json({ user: null })).mockRejectedValueOnce(new TypeError("network")).mockResolvedValueOnce(json({ user }));
  stubAuthFetch(fetchMock);
  const actor = userEvent.setup();
  open("/login");
  await actor.type(await screen.findByLabelText("Логин"), "polina_2026");
  await actor.type(screen.getByLabelText("Пароль"), "test_pass_2026");
  await actor.click(screen.getByRole("button", { name: "Войти" }));
  expect(await screen.findByRole("heading", { name: "polina_2026" })).toBeTruthy();
  expect(fetchMock.mock.calls.map((call) => call[0]).filter(path => path.startsWith("/api/auth/")))
    .toEqual(["/api/auth/session", "/api/auth/login", "/api/auth/session"]);
});

test("a lost login response does not claim success when session is unavailable", async () => {
  stubAuthFetch(vi.fn().mockResolvedValueOnce(json({ user: null })).mockRejectedValueOnce(new TypeError("network")).mockRejectedValueOnce(new TypeError("offline")));
  const actor = userEvent.setup();
  open("/login");
  await actor.type(await screen.findByLabelText("Логин"), "polina_2026");
  await actor.type(screen.getByLabelText("Пароль"), "test_pass_2026");
  await actor.click(screen.getByRole("button", { name: "Войти" }));
  expect(await screen.findByText(/Не удалось подтвердить вход/)).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "polina_2026" })).toBeNull();
});

test("a guest is sent to login and returns to a protected page after a successful login", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ user: null }))
    .mockResolvedValueOnce(json({ user }));
  stubAuthFetch(fetchMock);
  const actor = userEvent.setup();
  open("/account");
  await actor.type(await screen.findByLabelText("Логин"), "  polina_2026  ");
  await actor.type(screen.getByLabelText("Пароль"), "test pass 2026");
  await actor.click(screen.getByRole("button", { name: "Войти" }));
  expect(await screen.findByRole("heading", { name: "polina_2026" })).toBeTruthy();
  expect(screen.getByText("История операций")).toBeTruthy();
  expect(screen.getByText("Ожидающие результаты")).toBeTruthy();
  expect(screen.getByText("1000")).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1][0]).toBe("/api/auth/login");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
    login: "polina_2026",
    password: "test pass 2026",
  });
});

test("pending results prompt only shows events needing an outcome", () => {
  expect(renderToStaticMarkup(<PendingResultsView view={{ kind: "guest" }} />)).toBe("");
  expect(renderToStaticMarkup(<PendingResultsView view={{ kind: "ready", items: [] }} />)).toBe("");
  const html = renderToStaticMarkup(<MemoryRouter><PendingResultsView view={{ kind: "ready", items: [
    { id: "one", question: "Будет ли снег?", resultDeadline: "2030-01-01T10:00:00Z" },
  ] }} /></MemoryRouter>);
  expect(html).toContain("Нужно указать результат");
  expect(html).toContain("Будет ли снег?");
  expect(html).toContain('href="/events/one"');
  expect(renderToStaticMarkup(<PendingResultsView view={{ kind: "error" }} />)).toContain("Не удалось проверить");
});

test("notifies other interface components before and after a login request", async () => {
  const steps: string[] = [];
  const onChange = () => steps.push("auth changed");
  window.addEventListener("roflomarket:auth-changed", onChange);
  stubAuthFetch(vi.fn(async (url: string) => {
    if (url === "/api/auth/session") return json({ user: null });
    if (url === "/api/auth/login") {
      steps.push("login request");
      return json({ user });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
  try {
    const actor = userEvent.setup();
    open("/login");
    await actor.type(await screen.findByLabelText("Логин"), "polina_2026");
    await actor.type(screen.getByLabelText("Пароль"), "correct_pass");
    await actor.click(screen.getByRole("button", { name: "Войти" }));
    await screen.findByRole("heading", { name: "polina_2026" });
    expect(steps).toEqual(["auth changed", "login request", "auth changed"]);
  } finally {
    window.removeEventListener("roflomarket:auth-changed", onChange);
  }
});

test("invalid input and wrong credentials are shown without losing the input", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ user: null }))
    .mockResolvedValueOnce(
      json({ error: { code: "INVALID_CREDENTIALS" } }, 401),
    );
  stubAuthFetch(fetchMock);
  const actor = userEvent.setup();
  open("/login");
  await actor.click(await screen.findByRole("button", { name: "Войти" }));
  expect(screen.getByText(/Логин: от 8 до 30/)).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await actor.type(screen.getByLabelText("Логин"), "polina_2026");
  await actor.type(screen.getByLabelText("Пароль"), "wrong_pass");
  await actor.click(screen.getByRole("button", { name: "Войти" }));
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Не удалось войти. Проверьте логин и пароль.",
  );
  expect((screen.getByLabelText("Логин") as HTMLInputElement).value).toBe(
    "polina_2026",
  );
});

test("a lost registration response never triggers automatic registration again", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ user: null }))
    .mockRejectedValueOnce(new TypeError("network"))
    .mockResolvedValueOnce(json({ user: null }))
    .mockResolvedValueOnce(json({ user }));
  stubAuthFetch(fetchMock);
  const actor = userEvent.setup();
  open("/register");
  await actor.type(await screen.findByLabelText("Логин"), "polina_2026");
  await actor.type(screen.getByLabelText("Пароль"), "correct_pass");
  await actor.click(screen.getByRole("button", { name: "Зарегистрироваться" }));
  expect(
    await screen.findByText(/Не удалось узнать результат регистрации/),
  ).toBeTruthy();
  expect(
    fetchMock.mock.calls.filter((call) => call[0] === "/api/auth/register"),
  ).toHaveLength(1);
  await actor.click(screen.getByRole("button", { name: "Попробовать войти" }));
  expect(await screen.findByRole("heading", { name: "polina_2026" })).toBeTruthy();
  expect(
    fetchMock.mock.calls.filter((call) => call[0] === "/api/auth/register"),
  ).toHaveLength(1);
  expect(fetchMock.mock.calls.at(-1)?.[0]).toBe("/api/auth/login");
});

test("a different active session does not get mistaken for a successful registration", async () => {
  const other = { ...user, login: "other_user" };
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ user: null }))
    .mockRejectedValueOnce(new TypeError("network"))
    .mockResolvedValueOnce(json({ user: other }));
  stubAuthFetch(fetchMock);
  const actor = userEvent.setup();
  open("/register");
  await actor.type(await screen.findByLabelText("Логин"), "polina_2026");
  await actor.type(screen.getByLabelText("Пароль"), "correct_pass");
  await actor.click(screen.getByRole("button", { name: "Зарегистрироваться" }));
  expect(
    await screen.findByText(/Сейчас выполнен вход как other_user/),
  ).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "polina_2026" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Продолжить как other_user" }),
  ).toBeTruthy();
});

test("a session check failure remains an error rather than showing the guest screen", async () => {
  const fetchMock = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(json({ user: null }));
  stubAuthFetch(fetchMock);
  const actor = userEvent.setup();
  open("/login");
  expect(await screen.findByText(/Не удалось проверить сессию/)).toBeTruthy();
  expect(screen.queryByLabelText("Логин")).toBeNull();
  await actor.click(screen.getByRole("button", { name: "Попробовать снова" }));
  expect(await screen.findByLabelText("Логин")).toBeTruthy();
});

test("logout clears the authenticated view only after the server confirms it", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ user }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  stubAuthFetch(fetchMock);
  const actor = userEvent.setup();
  open("/account");
  expect(await screen.findByRole("heading", { name: "polina_2026" })).toBeTruthy();
  await actor.click(screen.getByRole("button", { name: "Выйти" }));
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "polina_2026" })).toBeNull(),
  );
  expect(await screen.findByLabelText("Логин")).toBeTruthy();
  expect(fetchMock.mock.calls[1][0]).toBe("/api/auth/logout");
});

test("the feed stays open while a session check is pending or unavailable", async () => {
  let finishSession!: (response: Response) => void;
  const delayedSession = new Promise<Response>(resolve => { finishSession = resolve; });
  const fetchMock = vi.fn(async path => path === "/api/auth/session"
    ? delayedSession
    : json({ items: [], hasMore: false }));
  stubAuthFetch(fetchMock);
  open("/");
  expect(await screen.findByText(/Событий не найдено/)).toBeTruthy();
  await act(async () => finishSession(json({}, 503)));
  expect(screen.getByRole("heading", { name: "Лента событий" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Войти" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Попробовать снова" })).toBeNull();
  expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(expect.arrayContaining(["/api/auth/session", "/api/events"]));
});

test("a guest can browse the event list but opening an event requires login", async () => {
  const event = { id: "event-1", question: "Будет ли снег?", resolutionCriteria: "По данным станции",
    creatorId: user.id, creatorLogin: user.login, closesAt: "2099-12-30T00:00:00Z", status: "AWAITING_OUTCOME", quotes: null };
  const fetchMock = vi.fn(async path => path === "/api/events"
    ? json({ items: [event], hasMore: false })
    : json({ user: null }));
  stubAuthFetch(fetchMock);
  open("/");
  const card = await screen.findByRole("link", { name: event.question });
  expect(screen.queryAllByTitle(/^Баланс:/)).toHaveLength(0);
  await userEvent.setup().click(card);
  expect(await screen.findByLabelText("Логин")).toBeTruthy();
  expect(fetchMock.mock.calls.map(([path]) => path)).not.toContain("/api/events/event-1");
});

test.each(["/events/event-1?outcome=NO", "/events/new", "/account", "/account/edit", "/missing"])("guests opening %s only get the login screen", async path => {
  const fetchMock = vi.fn(async () => json({ user: null }));
  stubAuthFetch(fetchMock);
  open(path);
  expect(await screen.findByLabelText("Логин")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "События" })).toBeNull();
  expect(fetchMock.mock.calls).toEqual([["/api/auth/session", expect.anything()]]);
});

test.each(["/", "/events/event-1", "/events/new", "/account/edit"])("logout from %s opens login and offers a return to the feed after confirmation", async (path) => {
  let endLogout!: (response: Response) => void;
  const logoutResult = new Promise<Response>(resolve => { endLogout = resolve; });
  stubAuthFetch(vi.fn(async (url: string) => {
    if (url === "/api/auth/session") return json({ user });
    if (url === "/api/auth/logout") return logoutResult;
    if (url === "/api/events/event-1") return json({}, 404);
    return json({ items: [], hasMore: false });
  }));
  open(path);
  const actor = userEvent.setup();
  await actor.click(await screen.findByRole("button", { name: "Выйти" }));
  expect(screen.queryByLabelText("Логин")).toBeNull();
  await act(async () => endLogout(new Response(null, { status: 204 })));
  expect(await screen.findByLabelText("Логин")).toBeTruthy();
  const nav = within(screen.getByRole("navigation", { name: "Основная навигация" }));
  await actor.click(await nav.findByRole("link", { name: "События" }));
  expect(await screen.findByRole("heading", { name: "Лента событий" })).toBeTruthy();
});

test("logout failure checks the session before preserving the account", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ user }))
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(json({ user }));
  stubAuthFetch(fetchMock);
  const actor = userEvent.setup();
  open("/account");
  expect(await screen.findByRole("heading", { name: "polina_2026" })).toBeTruthy();
  await actor.click(screen.getByRole("button", { name: "Выйти" }));
  expect(await screen.findByText(/Не удалось подтвердить выход/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "polina_2026" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Выйти" })).toBeTruthy();
});

test.each(["/account", "/"])("a lost logout response on %s still opens login when the server ended the session", async (path) => {
  let current: typeof user | null = user;
  stubAuthFetch(vi.fn(async (url: string) => {
    if (url === "/api/auth/session") return json({ user: current });
    if (url === "/api/auth/logout") {
      current = null;
      throw new TypeError("lost response");
    }
    return json({ items: [], hasMore: false });
  }));
  const actor = userEvent.setup();
  open(path);
  await actor.click(await screen.findByRole("button", { name: "Выйти" }));
  expect(await screen.findByLabelText("Логин")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "polina_2026" })).toBeNull();
  expect(screen.queryByText(/Не удалось подтвердить выход/)).toBeNull();
});

test("a failed session check after logout does not show stale account data", async () => {
  stubAuthFetch(vi.fn()
    .mockResolvedValueOnce(json({ user }))
    .mockRejectedValueOnce(new TypeError("lost response"))
    .mockRejectedValueOnce(new TypeError("offline")));
  const actor = userEvent.setup();
  open("/account");
  await screen.findByRole("heading", { name: "polina_2026" });
  await actor.click(screen.getByRole("button", { name: "Выйти" }));
  expect(await screen.findByText(/Не удалось проверить сессию/)).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "polina_2026" })).toBeNull();
});

test("another tab changing account clears the old view and reloads the session", async () => {
  const channels: FakeChannel[] = [];
  class FakeChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor() { channels.push(this); }
    close() { /* No resources in the test channel. */ }
  }
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  const other = { id: "user-2", login: "other_user", balance: "1500" };
  let current = user;
  stubAuthFetch(vi.fn(async () => json({ user: current })));
  open("/account");
  await screen.findByRole("heading", { name: "polina_2026" });
  await act(async () => channels[0].onmessage?.(new MessageEvent("message", { data: { id: "auth-1", phase: "start", senderId: "other-tab" } })));
  expect(screen.queryByRole("heading", { name: "polina_2026" })).toBeNull();
  current = other;
  await act(async () => channels[0].onmessage?.(new MessageEvent("message", { data: { id: "auth-1", phase: "end", senderId: "other-tab" } })));
  expect(await screen.findByRole("heading", { name: "other_user" })).toBeTruthy();
  expect(screen.getByText("1500")).toBeTruthy();
});

test("an older session response cannot replace a newer account", async () => {
  const other = { id: "user-2", login: "other_user", balance: "1500" };
  let resolveOld!: (response: Response) => void;
  const old = new Promise<Response>(resolve => { resolveOld = resolve; });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(json({ user }))
    .mockReturnValueOnce(old)
    .mockResolvedValueOnce(json({ user: other }));
  stubAuthFetch(fetchMock);
  open("/account");
  await screen.findByRole("heading", { name: "polina_2026" });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(await screen.findByRole("heading", { name: "other_user" })).toBeTruthy();
  await act(async () => { resolveOld(json({ user })); });
  expect(screen.getByRole("heading", { name: "other_user" })).toBeTruthy();
});

test("the account reloads its balance and positions and links to the event", async () => {
  let balance = "1000";
  let shares: string | null = null;
  const fetchMock = vi.fn(async (path: string) => {
    if (path === "/api/auth/session") return json({ user: { ...user, balance } });
    if (path === "/api/me/positions?include=question") return json({
      items: shares ? [{ eventId: "event-1", question: "Будет ли снег?", outcome: "YES", shares }] : [],
    });
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", fetchMock);
  open("/account");
  expect(await screen.findByText("Открытых позиций пока нет.")).toBeTruthy();
  expect(screen.getByLabelText("Доступный баланс").textContent).toContain("1000");

  cleanup();
  balance = "875";
  shares = "225";
  open("/account");
  expect(await screen.findByText("Будет ли снег?")).toBeTruthy();
  const position = screen.getByRole("link", { name: /Будет ли снег\? Да 225 долей/ });
  expect(position.getAttribute("href")).toBe("/events/event-1");
  expect(screen.getByText("225 долей").closest("a")).toBe(position);
  expect(screen.getByLabelText("Доступный баланс").textContent).toContain("875");
});

test("a positions error leaves the wallet visible and can be retried", async () => {
  let available = false;
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (path === "/api/auth/session") return json({ user });
    if (path === "/api/me/positions?include=question") return available
      ? json({ items: [] })
      : json({ error: { code: "REQUEST_FAILED" } }, 503);
    throw new Error("Unexpected request");
  }));
  open("/account");
  expect(await screen.findByText("Не удалось загрузить позиции.")).toBeTruthy();
  expect(screen.getByLabelText("Доступный баланс").textContent).toContain("1000");
  available = true;
  await userEvent.setup().click(screen.getByRole("button", { name: "Повторить загрузку позиций" }));
  expect(await screen.findByText("Открытых позиций пока нет.")).toBeTruthy();
});


test("created events tab loads the user's events and opens their details", async () => {
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (path === "/api/auth/session") return json({ user });
    if (path === "/api/me/positions?include=question") return json({ items: [] });
    if (path === "/api/me/events") return json({ items: [{ id: "event-2", question: "Моё событие?" }] });
    throw new Error("Unexpected request");
  }));
  open("/account");
  await userEvent.setup().click(await screen.findByRole("button", { name: "Созданные" }));
  expect(await screen.findByText("Моё событие?")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Моё событие?" }).getAttribute("href")).toBe("/events/event-2");
  await userEvent.setup().click(screen.getByRole("button", { name: "Мои позиции" }));
  expect(await screen.findByText("Открытых позиций пока нет.")).toBeTruthy();
});


test("keeps created events selected when returning to the browser tab", async () => {
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (path === "/api/auth/session") return json({ user });
    if (path === "/api/me/positions?include=question") return json({ items: [] });
    if (path === "/api/me/events") return json({ items: [{ id: "event-2", question: "Моё событие?" }] });
    throw new Error("Unexpected request");
  }));
  open("/account");
  await userEvent.setup().click(await screen.findByRole("button", { name: "Созданные" }));
  await screen.findByText("Моё событие?");
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(await screen.findByText("Моё событие?")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Созданные" }).getAttribute("aria-pressed")).toBe("true");
});

test("account links to profile editing and displays the saved name", async () => {
  let profile = { displayName: "Полина", bio: "Описание", email: "" };
  vi.stubGlobal("fetch", vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/api/auth/session") return json({ user });
    if (path === "/api/me/profile") {
      if (options?.method === "PUT") profile = JSON.parse(String(options.body));
      return json({ userId: user.id, profile });
    }
    return json({ items: [] });
  }));
  const actor = userEvent.setup();
  open("/account");
  await screen.findByRole("heading", { name: "Полина" });
  await actor.click(screen.getByRole("link", { name: "Редактировать" }));
  const name = await screen.findByLabelText("Имя");
  await actor.clear(name);
  await actor.type(name, "Новое имя");
  await actor.click(screen.getByRole("button", { name: "Сохранить" }));
  expect(await screen.findByText("Изменения сохранены.")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Редактировать профиль" })).toBeTruthy();
  await actor.click(screen.getByRole("link", { name: "К аккаунту" }));
  expect(await screen.findByRole("heading", { name: "Новое имя" })).toBeTruthy();
});
