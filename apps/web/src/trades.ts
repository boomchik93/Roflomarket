import { ApiError, request } from "./api";

export type Order = {
  eventId: string;
  outcome: "YES" | "NO";
  side: "BUY" | "SELL";
  quantity: string;
};

type Ratio = { numerator: string; denominator: string };
export type Quote = Pick<Order, "eventId" | "outcome"> & {
  amount: string;
  shares: string;
  unitPrice: Ratio;
} & (
  | { side: "BUY"; multiplier: Ratio; payout: string; profit: string; zeroProfit: boolean }
  | { side: "SELL"; zeroProceeds: boolean }
);
export type Receipt = Quote & { id: string; balance: string; position: string };

export function positive(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value)
    && BigInt(value) <= 9223372036854775807n;
}

function natural(value: unknown) {
  return value === "0" || positive(value);
}

function ratio(value: unknown): value is Ratio {
  return !!value && typeof value === "object"
    && "numerator" in value && "denominator" in value
    && positive(value.numerator) && typeof value.denominator === "string"
    && /^[1-9][0-9]{0,19}$/.test(value.denominator);
}

export function matchesQuote(data: unknown, order: Order): data is Quote {
  if (!data || typeof data !== "object") return false;
  const q = data as Record<string, unknown>;
  if (q.eventId !== order.eventId || q.side !== order.side || q.outcome !== order.outcome
    || !positive(q.shares) || !ratio(q.unitPrice)) return false;
  return q.side === "BUY"
    ? q.amount === order.quantity && positive(q.amount) && ratio(q.multiplier)
      && positive(q.payout) && natural(q.profit) && q.zeroProfit === (q.profit === "0")
    : q.shares === order.quantity && natural(q.amount) && q.zeroProceeds === (q.amount === "0");
}

export async function preview(order: Order, userId: string): Promise<Quote> {
  const { eventId, side, outcome, quantity } = order;
  const data = await request(`/events/${encodeURIComponent(eventId)}/quote`, {
    method: "POST",
    headers: { "X-Expected-User-Id": userId },
    body: JSON.stringify({ side, outcome, [side === "BUY" ? "amount" : "shares"]: quantity }),
  });
  if (!matchesQuote(data, order)) throw new ApiError("INVALID_RESPONSE");
  return data;
}

export async function execute(q: Quote, key: string, userId: string): Promise<Receipt> {
  const { eventId, outcome, amount, shares, side } = q;
  const data = await request(`/events/${encodeURIComponent(eventId)}/${side.toLowerCase()}`, {
    method: "POST",
    headers: { "Idempotency-Key": key, "X-Expected-User-Id": userId },
    body: JSON.stringify(side === "BUY"
      ? { outcome, amount, expectedShares: shares }
      : { outcome, shares, expectedAmount: amount }),
  });
  const quantity = side === "BUY" ? amount : shares;
  if (!matchesQuote(data, { eventId, outcome, side, quantity })
    || data.amount !== amount || data.shares !== shares
    || !("id" in data && typeof data.id === "string" && data.id)
    || !("balance" in data && natural(data.balance))
    || !("position" in data && natural(data.position))) {
    throw new ApiError("INVALID_RESPONSE", undefined, true);
  }
  return data as Receipt;
}
