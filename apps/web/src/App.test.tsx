// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { App } from "./App";

const user = { id: "user-1", login: "polina_2026", balance: "1000" };
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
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

test("a guest is sent to login and returns to a protected page after a successful login", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ user: null }))
    .mockResolvedValueOnce(json({ user }));
  vi.stubGlobal("fetch", fetchMock);
  const actor = userEvent.setup();
  open("/account");
  await actor.type(await screen.findByLabelText("Логин"), "  polina_2026  ");
  await actor.type(screen.getByLabelText("Пароль"), "test pass 2026");
  await actor.click(screen.getByRole("button", { name: "Войти" }));
  expect(await screen.findByText("Привет, polina_2026!")).toBeTruthy();
  expect(screen.getByText("1000")).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1][0]).toBe("/api/auth/login");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
    login: "polina_2026",
    password: "test pass 2026",
  });
});

test("invalid input and wrong credentials are shown without losing the input", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ user: null }))
    .mockResolvedValueOnce(
      json({ error: { code: "INVALID_CREDENTIALS" } }, 401),
    );
  vi.stubGlobal("fetch", fetchMock);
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
  vi.stubGlobal("fetch", fetchMock);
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
  expect(await screen.findByText("Привет, polina_2026!")).toBeTruthy();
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
  vi.stubGlobal("fetch", fetchMock);
  const actor = userEvent.setup();
  open("/register");
  await actor.type(await screen.findByLabelText("Логин"), "polina_2026");
  await actor.type(screen.getByLabelText("Пароль"), "correct_pass");
  await actor.click(screen.getByRole("button", { name: "Зарегистрироваться" }));
  expect(
    await screen.findByText(/Сейчас выполнен вход как other_user/),
  ).toBeTruthy();
  expect(screen.queryByText("Привет, polina_2026!")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Продолжить как other_user" }),
  ).toBeTruthy();
});

test("a session check failure remains an error rather than showing the guest screen", async () => {
  const fetchMock = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(json({ user: null }));
  vi.stubGlobal("fetch", fetchMock);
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
  vi.stubGlobal("fetch", fetchMock);
  const actor = userEvent.setup();
  open("/account");
  expect(await screen.findByText("Привет, polina_2026!")).toBeTruthy();
  await actor.click(screen.getByRole("button", { name: "Выйти" }));
  await waitFor(() =>
    expect(screen.queryByText("Привет, polina_2026!")).toBeNull(),
  );
  expect(await screen.findByLabelText("Логин")).toBeTruthy();
  expect(fetchMock.mock.calls[1][0]).toBe("/api/auth/logout");
});

test("logout failure preserves the current session and offers a retry", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ user }))
    .mockRejectedValueOnce(new TypeError("offline"));
  vi.stubGlobal("fetch", fetchMock);
  const actor = userEvent.setup();
  open("/account");
  expect(await screen.findByText("Привет, polina_2026!")).toBeTruthy();
  await actor.click(screen.getByRole("button", { name: "Выйти" }));
  expect(await screen.findByText(/Не удалось выйти/)).toBeTruthy();
  expect(screen.getByText("Привет, polina_2026!")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Выйти" })).toBeTruthy();
});
