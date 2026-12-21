// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { remoteAuthenticationTimeout } from "./authEvents";

vi.mock("./quoteStream", () => ({ watchQuotes: () => () => {} }));

const user = { id: "one", login: "test_user", balance: "1000" };
const event = { id: "one", question: "Событие к расчёту", resultDeadline: "2030-01-01T10:00:00Z" };

function json(value: unknown) {
  return new Response(JSON.stringify(value));
}

function open(path: string) {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
}

function remoteTab() {
  const channels: FakeChannel[] = [];
  class FakeChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor() { channels.push(this); }
    postMessage() { /* The test injects messages from other tabs explicitly. */ }
    close() { /* No resources in the test channel. */ }
  }
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  return async (phase: "start" | "end", id = "auth-1") => {
    await act(async () => channels[0].onmessage?.(
      new MessageEvent("message", { data: { phase, id, senderId: "other-tab" } }),
    ));
  };
}

function mockSession(getUser: () => typeof user | null) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/auth/session") return json({ user: getUser() });
    if (url.startsWith("/api/me/history")) {
      return json({ ownerId: user.id, items: [], nextCursor: null });
    }
    if (url === "/api/me/pending-results") return json({ userId: user.id, items: [event] });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("keeps the login draft during a session check on focus", async () => {
  mockSession(() => null);
  open("/login");
  fireEvent.change(await screen.findByLabelText("Логин"), { target: { value: "test_user" } });
  fireEvent.change(screen.getByLabelText("Пароль"), { target: { value: "test_password" } });

  let finish!: (value: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(screen.getByLabelText("Логин")).toHaveProperty("value", "test_user");
  await act(async () => finish(json({ user: null })));

  expect(screen.getByLabelText("Логин")).toHaveProperty("value", "test_user");
  expect(screen.getByLabelText("Пароль")).toHaveProperty("value", "test_password");
});

test("never displays the new session's history and notifications in the previous account", async () => {
  const nextUser = { id: "two", login: "other_user", balance: "800" };
  let releasePrivateData!: () => void;
  let releaseSession!: () => void;
  const privateData = new Promise<void>(resolve => { releasePrivateData = resolve; });
  const session = new Promise<void>(resolve => { releaseSession = resolve; });
  let accountChecks = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    if (url === "/api/auth/session") {
      if (options?.signal) return json({ user: nextUser });
      if (++accountChecks === 1) return json({ user });
      await session;
      return json({ user: nextUser });
    }
    await privateData;
    if (url.startsWith("/api/me/history")) {
      return json({
        ownerId: nextUser.id,
        items: [{
          id: "2", kind: "BUY", amount: "-5", createdAt: "2030-01-01T10:00:00Z",
          eventId: "2", question: "Операция нового аккаунта", outcome: "YES", shares: "9",
        }],
        nextCursor: null,
      });
    }
    if (url === "/api/me/pending-results") {
      return json({ userId: nextUser.id, items: [{ ...event, question: "Уведомление нового аккаунта" }] });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));

  open("/account");
  await screen.findByRole("heading", { name: "test_user" });
  expect(screen.getByLabelText("Доступный баланс").textContent).toContain("1000");

  await act(async () => releasePrivateData());
  expect(screen.queryByText("Операция нового аккаунта")).toBeNull();
  expect(screen.queryByText("Уведомление нового аккаунта", { exact: false })).toBeNull();
  expect(screen.getByText("Проверяем сессию…")).toBeTruthy();
  expect(screen.queryAllByTitle(/^Баланс:/)).toHaveLength(0);

  await act(async () => releaseSession());
  expect(await screen.findByRole("heading", { name: "other_user" })).toBeTruthy();
  expect(screen.getByLabelText("Доступный баланс").textContent).toContain("800");
  expect(screen.getAllByTitle("Баланс: 800 ₮")).toHaveLength(2);
  expect(await screen.findByText("Операция нового аккаунта")).toBeTruthy();
  expect(await screen.findByText("Уведомление нового аккаунта", { exact: false })).toBeTruthy();
});

test("checks the server again when a remote tab closes without sending end", async () => {
  const remote = remoteTab();
  let current: typeof user | null = user;
  mockSession(() => current);
  open("/account");
  await screen.findByRole("heading", { name: "test_user" });
  vi.useFakeTimers();

  await remote("start");
  expect(screen.getByText("Проверяем сессию…")).toBeTruthy();
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(screen.queryByRole("heading", { name: "test_user" })).toBeNull();

  current = null;
  await act(async () => vi.advanceTimersByTimeAsync(remoteAuthenticationTimeout));
  expect(screen.getByLabelText("Логин")).toBeTruthy();
});

test("keeps the previous account hidden past the timeout while another tab is signing out", async () => {
  const remote = remoteTab();
  let current: typeof user | null = user;
  const fetchMock = mockSession(() => current);
  const query = vi.fn(async () => ({ held: [{ name: "roflomarket-auth:auth-1" }] }));
  vi.stubGlobal("navigator", { locks: { query } });
  open("/account");
  await screen.findByText("Операций пока нет.");
  vi.useFakeTimers();

  await remote("start");
  fetchMock.mockClear();
  await act(async () => vi.advanceTimersByTimeAsync(2 * remoteAuthenticationTimeout));
  expect(query).toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByText("Проверяем сессию…")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "test_user" })).toBeNull();
  expect(screen.queryByText("История операций")).toBeNull();

  current = null;
  await remote("end");
  expect(screen.getByLabelText("Логин")).toBeTruthy();
});

test("reconciles the session when the other tab's lock disappears without an end event", async () => {
  const remote = remoteTab();
  let current: typeof user | null = user;
  let lockHeld = true;
  vi.stubGlobal("navigator", {
    locks: { query: async () => ({ held: lockHeld ? [{ name: "roflomarket-auth:auth-1" }] : [] }) },
  });
  mockSession(() => current);
  open("/account");
  await screen.findByRole("heading", { name: "test_user" });
  vi.useFakeTimers();

  await remote("start");
  await act(async () => vi.advanceTimersByTimeAsync(remoteAuthenticationTimeout));
  expect(screen.getByText("Проверяем сессию…")).toBeTruthy();

  current = null;
  lockHeld = false;
  await act(async () => vi.advanceTimersByTimeAsync(remoteAuthenticationTimeout));
  expect(screen.getByLabelText("Логин")).toBeTruthy();
});

test("extends the wait while a browser without Web Locks still reports the remote request", async () => {
  const remote = remoteTab();
  vi.stubGlobal("navigator", {});
  let current: typeof user | null = user;
  mockSession(() => current);
  open("/account");
  await screen.findByRole("heading", { name: "test_user" });
  vi.useFakeTimers();

  await remote("start");
  await act(async () => vi.advanceTimersByTimeAsync(remoteAuthenticationTimeout / 2));
  await remote("start");
  await act(async () => vi.advanceTimersByTimeAsync(remoteAuthenticationTimeout / 2));
  expect(screen.getByText("Проверяем сессию…")).toBeTruthy();
  expect(screen.queryByText("История операций")).toBeNull();

  current = null;
  await remote("end");
  expect(screen.getByLabelText("Логин")).toBeTruthy();
});

test("a new tab reconciles its session on end even if it missed start", async () => {
  const remote = remoteTab();
  let current: typeof user | null = user;
  mockSession(() => current);
  open("/account");
  await screen.findByRole("heading", { name: "test_user" });

  current = null;
  await remote("end");
  expect(await screen.findByLabelText("Логин")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "test_user" })).toBeNull();
});

test("an unmatched end does not finish another remote operation", async () => {
  const remote = remoteTab();
  let current: typeof user | null = user;
  const fetchMock = mockSession(() => current);
  open("/account");
  await screen.findByRole("heading", { name: "test_user" });
  await remote("start");
  fetchMock.mockClear();

  await remote("end", "unseen-operation");
  expect(screen.getByText("Проверяем сессию…")).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();

  current = null;
  await remote("end");
  expect(await screen.findByLabelText("Логин")).toBeTruthy();
});

test("keeps pending results and history hidden during a slow local logout", async () => {
  const remote = remoteTab();
  let current: typeof user | null = user;
  const fetchMock = mockSession(() => current);
  const original = fetchMock.getMockImplementation()!;
  let finishLogout!: (response: Response) => void;
  fetchMock.mockImplementation(url =>
    url === "/api/auth/logout" ? new Promise<Response>(resolve => { finishLogout = resolve; }) : original(url),
  );
  open("/account");
  await screen.findByText(event.question, { exact: false });
  await screen.findByText("Операций пока нет.");

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Выйти" })));
  await act(async () => window.dispatchEvent(new Event("focus")));
  await remote("end", "unseen-operation");
  expect(screen.queryByText(event.question, { exact: false })).toBeNull();
  expect(screen.queryByText("История операций")).toBeNull();

  current = null;
  await act(async () => finishLogout(new Response(null, { status: 204 })));
  expect(await screen.findByLabelText("Логин")).toBeTruthy();
  expect(screen.queryByText(event.question, { exact: false })).toBeNull();
});
