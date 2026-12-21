// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TradeForm } from "./TradeForm";

const fetchMock = vi.fn();
const form = <TradeForm userId="user" eventId="event" />;
const buy = {
  eventId: "event", outcome: "YES", side: "BUY", amount: "125", shares: "225",
  unitPrice: { numerator: "500", denominator: "1000" },
  multiplier: { numerator: "225", denominator: "125" },
  payout: "225", profit: "100", zeroProfit: false,
};
const sell = {
  eventId: "event", outcome: "NO", side: "SELL", shares: "225", amount: "125",
  unitPrice: buy.unitPrice, zeroProceeds: false,
};
function respond(data: unknown, status = 200) {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(data), { status }));
}
function click(label: string) {
  fireEvent.click(screen.getByRole("button", { name: label }));
}
function enter(value: string) {
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });
}
function calculate(value = "125") {
  enter(value);
  click("Рассчитать");
}
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock.mockReset());
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

test("buy displays server terms and requires another confirmation after a price change", async () => {
  const onExecuted = vi.fn();
  render(<TradeForm eventId="event" userId="user" onExecuted={onExecuted} />);
  respond(buy);
  calculate();
  await screen.findByText("1,80×");
  screen.getByText("2,00×");
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ side: "BUY", outcome: "YES", amount: "125" });
  const changed = { ...buy, shares: "125", multiplier: { numerator: "125", denominator: "125" },
    payout: "125", profit: "0", zeroProfit: true };
  respond({ error: { code: "QUOTE_CHANGED" }, quote: changed }, 409);
  click("Подтвердить покупку");
  await screen.findByText(/Условия изменились/);
  screen.getByText(/прибыль составит 0/);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const receipt = { ...changed, id: "trade", balance: "875", position: "125" };
  respond(receipt);
  click("Подтвердить покупку");
  await screen.findByText("Покупка выполнена");
  expect(screen.getByRole("status").querySelector(".cat-buy")).toBeTruthy();
  expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ outcome: "YES", amount: "125", expectedShares: "125" });
  expect(onExecuted).toHaveBeenCalledWith(receipt);
});

test.each(["0", "50"])("sell NO with remaining position %s", async position => {
  render(form);
  click("Продать");
  click("Нет");
  respond(sell);
  calculate("225");
  await screen.findByText("Подтвердить продажу");
  respond({ ...sell, id: "trade", balance: "1000", position });
  click("Подтвердить продажу");
  await screen.findByText("Продажа выполнена");
  expect(screen.getByRole("status").querySelector(".cat-sell")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("Осталось долей — " + position);
  expect(fetchMock.mock.calls[1][0]).toBe("/api/events/event/sell");
  expect(fetchMock.mock.calls[1][1].headers["X-Expected-User-Id"]).toBe("user");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ outcome: "NO", shares: "225", expectedAmount: "125" });
});

test("zero proceeds block sale and editing clears the quote", async () => {
  render(form);
  click("Продать");
  click("Нет");
  respond({ ...sell, shares: "1", amount: "0", zeroProceeds: true });
  calculate("1");
  await screen.findByText(/получите 0 тугриков/);
  fireEvent.submit(screen.getByRole("form"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  enter("2");
  expect(screen.queryByText(/получите 0/)).toBeNull();
  screen.getByText("Рассчитать");
});

test("changed account invalidates a fresh quote without creating a retry", async () => {
  render(form);
  respond(buy);
  calculate();
  await screen.findByText("Подтвердить покупку");
  respond({ error: { code: "SESSION_CHANGED" } }, 409);
  click("Подтвердить покупку");
  await screen.findByText(/Аккаунт изменился/);
  for (const [, request] of fetchMock.mock.calls) {
    expect(request.headers["X-Expected-User-Id"]).toBe("user");
  }
  screen.getByText("Рассчитать");
  expect(sessionStorage.length).toBe(0);
});

test("retry preserves the original account, body and key across account changes and 503", async () => {
  const view = render(form);
  respond(buy);
  calculate();
  await screen.findByText("Подтвердить покупку");
  fetchMock.mockRejectedValueOnce(new Error("lost"));
  click("Подтвердить покупку");
  await screen.findByText("Повторить запрос");
  view.unmount();
  const next = render(<TradeForm userId="other" eventId="event" />);
  expect(screen.queryByText("Повторить запрос")).toBeNull();
  next.rerender(form);
  respond({ error: { code: "SESSION_CHANGED" } }, 409);
  click("Повторить запрос");
  await screen.findByText(/Аккаунт изменился/);
  next.unmount();
  render(form);
  respond({ error: { code: "UNAVAILABLE" } }, 503);
  click("Повторить запрос");
  await screen.findByText("Повторить запрос");
  respond({ ...buy, id: "trade", balance: "875", position: "225" });
  click("Повторить запрос");
  await screen.findByText("Покупка выполнена");
  expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBeTruthy();
  expect(fetchMock.mock.calls[2]).toEqual(fetchMock.mock.calls[1]);
  expect(fetchMock.mock.calls[3]).toEqual(fetchMock.mock.calls[1]);
  expect(fetchMock.mock.calls[4]).toEqual(fetchMock.mock.calls[1]);
  expect(sessionStorage.length).toBe(0);
});

test("switching outcome while a trade is unresolved keeps its original retry", async () => {
  const view = render(<TradeForm eventId="event" userId="user" initialOutcome="YES" />);
  respond(buy);
  calculate();
  await screen.findByText("Подтвердить покупку");
  fetchMock.mockRejectedValueOnce(new Error("lost"));
  click("Подтвердить покупку");
  await screen.findByText("Повторить запрос");
  view.rerender(<TradeForm eventId="event" userId="user" initialOutcome="NO" />);
  respond({ ...buy, id: "trade", balance: "875", position: "225" });
  click("Повторить запрос");
  await screen.findByText("Покупка выполнена");
  expect(fetchMock.mock.calls[2][1].body).toBe(fetchMock.mock.calls[1][1].body);
  expect(fetchMock.mock.calls[2][1].headers["Idempotency-Key"]).toBe(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]);
  await waitFor(() => expect((screen.getByRole("button", { name: "Новая сделка" }) as HTMLButtonElement).disabled).toBe(false));
  click("Новая сделка");
  expect(screen.getByRole("button", { name: "Нет" }).getAttribute("aria-pressed")).toBe("true");
});

test("invalid inputs, stale quotes and closed events cannot be confirmed", async () => {
  const view = render(form);
  for (const invalid of ["0", "01", "-1", "1.5", "9223372036854775808"]) calculate(invalid);
  expect(fetchMock).not.toHaveBeenCalled();
  respond(buy);
  calculate();
  await screen.findByText("Подтвердить покупку");
  click("Нет");
  expect(screen.queryByText("Подтвердить покупку")).toBeNull();
  respond(buy);
  click("Рассчитать");
  await screen.findByText(/Не удалось получить условия/);
  view.rerender(<TradeForm userId="user" eventId="event" closed />);
  screen.getByText("Торги закрыты.");
  expect(screen.queryByRole("form")).toBeNull();
});

test.each([
  ["INSUFFICIENT_FUNDS", /недостаточно тугриков/],
  ["INSUFFICIENT_SHARES", /недостаточно долей/],
  ["INVALID_STATE", /Торги закрыты/],
  ["AUTH_REQUIRED", /Войдите снова/],
])("reports %s", async (code, message) => {
  render(form);
  respond({ error: { code } }, code === "AUTH_REQUIRED" ? 401 : 409);
  calculate();
  await screen.findByText(message);
});

test("quick amounts preview automatically and form submission cannot execute that quote", async () => {
  render(<TradeForm eventId="event" userId="user" balance="125" rates={{ YES: "×2,00", NO: "×2,00" }} />);
  respond(buy);
  click("Макс.");
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("125");
  await screen.findByText("Подтвердить покупку", {}, { timeout: 2500 });
  fireEvent.submit(screen.getByRole("form"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/events/event/quote");
  enter("50");
  expect(screen.queryByText("Подтвердить покупку")).toBeNull();
});

test("sale shortcuts use only shares held on the selected side", async () => {
  render(<TradeForm eventId="event" userId="user" balance="1000"
    rates={{ YES: "×2,00", NO: "×2,00" }} holdings={{ YES: "0", NO: "225" }} />);
  click("Продать");
  screen.getByText(/нет долей/);
  expect(screen.queryByRole("textbox")).toBeNull();
  click("Нет");
  respond(sell);
  click("Макс.");
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("225");
  await screen.findByText("Подтвердить продажу", {}, { timeout: 2500 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("manual preview before debounce is retained and runs once", async () => {
  render(<TradeForm eventId="event" userId="user" balance="125" rates={{ YES: "×2,00", NO: "×2,00" }} />);
  respond(buy);
  calculate();
  await screen.findByText("Подтвердить покупку");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("automatic preview keeps keyboard focus on the trade button without executing", async () => {
  render(<TradeForm eventId="event" userId="user" balance="125" rates={{ YES: "×2,00", NO: "×2,00" }} />);
  respond(buy);
  enter("125");
  const action = screen.getByRole("button", { name: "Рассчитать" });
  action.focus();
  expect(await screen.findByRole("button", { name: "Подтвердить покупку" })).toBe(action);
  expect(document.activeElement).toBe(action);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("late automatic preview cannot confirm a different outcome", async () => {
  render(<TradeForm eventId="event" userId="user" rates={{ YES: "×2,00", NO: "×2,00" }}
    onOutcomeChange={() => {}} />);
  let finish!: (value: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
  enter("125");
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1), { timeout: 2500 });
  click("Нет");
  finish(Response.json(buy));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(screen.queryByText("Подтвердить покупку")).toBeNull();
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("");
});
