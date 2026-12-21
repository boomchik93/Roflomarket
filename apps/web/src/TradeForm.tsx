import { Roflik } from './MarketFeedback';
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "./api";
import { execute, matchesQuote, positive, preview, type Order, type Quote, type Receipt } from "./trades";
import "./TradeForm.css";

type Props = {
  eventId: string;
  userId: string;
  balance?: string;
  holdings?: Record<'YES' | 'NO', string>;
  rates?: Record<'YES' | 'NO', string> | null;
  quoteTitle?: string;
  initialOutcome?: "YES" | "NO";
  onOutcomeChange?: (outcome: "YES" | "NO") => void;
  closed?: boolean;
  onExecuted?: (receipt: Receipt) => void;
};
type Pending = { order: Order; quote: Quote; key: string };

const messages: Record<string, string> = {
  AUTH_REQUIRED: "Сессия истекла. Войдите снова.",
  SESSION_CHANGED: "Аккаунт изменился. Вернитесь в исходный аккаунт и обновите страницу.",
  EVENT_NOT_FOUND: "Событие не найдено.",
  INVALID_STATE: "Торги закрыты.",
  INSUFFICIENT_FUNDS: "На балансе недостаточно тугриков.",
  INSUFFICIENT_SHARES: "У вас недостаточно долей этого исхода.",
  ORIGIN_FORBIDDEN: "С этого адреса нельзя совершить сделку.",
  INVALID_INPUT: "Проверьте параметры сделки.",
  TRADE_OUT_OF_RANGE: "Слишком большой объём сделки.",
  KEY_REUSED: "Ключ уже использован. Проверьте историю операций.",
  QUOTE_CHANGED: "Условия изменились. Проверьте их и подтвердите заново.",
  ZERO_PROCEEDS: "За такое количество долей вы получите 0 тугриков",
};

function restore(storageKey: string, eventId: string): Pending | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (saved?.order?.eventId === eventId && typeof saved.key === "string" && saved.key
      && matchesQuote(saved.quote, saved.order)) return saved;
  } catch {
    // Storage may be unavailable in private browsing.
  }
  return null;
}

function multiple(numerator: string, denominator: string) {
  const n = BigInt(numerator), d = BigInt(denominator);
  const hundredths = (100n * n + d / 2n) / d;
  return `${hundredths / 100n},${String(hundredths % 100n).padStart(2, "0")}×`;
}

function Terms({ quote: q }: { quote: Quote }) {
  return (
    <dl className="trade-terms">
      <dt>Котировка до сделки</dt>
      <dd>{multiple(q.unitPrice.denominator, q.unitPrice.numerator)}</dd>
      <dt>Доли · {q.outcome === "YES" ? "Да" : "Нет"}</dt><dd>{q.shares}</dd>
      <dt>{q.side === "BUY" ? "Стоимость" : "Выручка"}</dt><dd>{q.amount} туг.</dd>
      {q.side === "BUY" && <>
        <dt>Итоговый коэффициент</dt><dd>{multiple(q.multiplier.numerator, q.multiplier.denominator)}</dd>
        <dt>Выплата при выигрыше</dt><dd>{q.payout} туг.</dd>
        <dt>Прибыль при выигрыше</dt><dd>{q.profit} туг.</dd>
      </>}
    </dl>
  );
}

export function TradeForm(props: Props) {
  const storageKey = `trade:${props.userId}:${props.eventId}`;
  return <TradeEditor key={storageKey} {...props} storageKey={storageKey} />;
}

function TradeEditor({ balance, holdings, rates, quoteTitle, eventId, userId, closed, onExecuted, onOutcomeChange, storageKey, initialOutcome = "YES" }: Props & { storageKey: string }) {
  const [pending, setPending] = useState(() => restore(storageKey, eventId));
  const [order, setOrder] = useState<Order>(pending?.order ?? {
    eventId, outcome: initialOutcome, side: "BUY", quantity: "",
  });
  const [quote, setQuote] = useState<Quote | null>(pending?.quote ?? null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const buy = order.side === "BUY";
  const zero = quote?.side === "SELL" && quote.zeroProceeds;
  const previousOutcome = useRef(initialOutcome);
  const selectionWaiting = previousOutcome.current !== initialOutcome && !pending;
  useEffect(() => {
    if (previousOutcome.current !== initialOutcome && !pending && !busy) {
      previousOutcome.current = initialOutcome;
      setOrder(current => ({ ...current, outcome: initialOutcome, quantity: "" }));
      setQuote(null);
      setError("");
    }
  }, [initialOutcome, pending, busy]);

  const [calculating, setCalculating] = useState(false);
  const previewVersion = useRef(0);
  const autoPreview = !!rates;
  const available = buy ? balance : holdings?.[order.outcome];
  const noShares = !buy && available === '0' && !pending;
  useEffect(() => {
    if (!autoPreview || noShares || pending || receipt || closed || busy || quote || error || selectionWaiting || !positive(order.quantity)) return;
    const version = previewVersion.current;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setCalculating(true);
      try {
        const terms = await preview(order, userId);
        if (!cancelled && version === previewVersion.current) setQuote(terms);
      } catch (reason) {
        if (!cancelled && version === previewVersion.current)
          setError(reason instanceof ApiError && messages[reason.code] || "Не удалось получить условия. Повторите запрос.");
      } finally {
        if (!cancelled && version === previewVersion.current) setCalculating(false);
      }
    }, 500);
    return () => { cancelled = true; clearTimeout(timer); setCalculating(false); };
  }, [order, userId, pending, receipt, closed, busy, quote, error, selectionWaiting, autoPreview, noShares]);

  function edit(change: Partial<Order>) {
    previewVersion.current++;
    setCalculating(false);
    setOrder({ ...order, ...change });
    setQuote(null);
    setError("");
  }

  async function submit(event: FormEvent, confirm = false) {
    event.preventDefault();
    if (confirm !== !!quote || calculating || noShares) return;
    if (busy || zero || selectionWaiting || (closed && !pending)) return;
    if (!positive(order.quantity)) {
      setError("Введите целое число от 1 до 9223372036854775807 без ведущих нулей.");
      return;
    }
    const version = ++previewVersion.current;
    setBusy(true);
    setError("");
    let result: Receipt;
    try {
      if (!quote) {
        const terms = await preview(order, userId);
        if (version === previewVersion.current) setQuote(terms);
        return;
      }
      const attempt = pending ?? {
        order, quote, key: crypto.getRandomValues(new Uint32Array(4)).join("-"),
      };
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(attempt));
      } catch {
        setError("Не удалось сохранить ключ сделки. Разрешите хранение данных в браузере.");
        return;
      }
      setPending(attempt);
      result = await execute(quote, attempt.key, userId);
    } catch (reason) {
      if (!quote && version !== previewVersion.current) return;
      const failure = reason instanceof ApiError ? reason : new ApiError("UNKNOWN", undefined, true);
      const sessionError = failure.code === "AUTH_REQUIRED" || failure.code === "SESSION_CHANGED";
      if (quote && (failure.uncertain || (pending && sessionError))) {
        setError(messages[failure.code] ?? "");
        return;
      }
      if (quote) sessionStorage.removeItem(storageKey);
      setPending(null);
      setQuote(failure.code === "QUOTE_CHANGED" && matchesQuote(failure.quote, order)
        ? failure.quote : null);
      setError(messages[failure.code] ?? "Не удалось получить условия. Повторите запрос.");
      return;
    } finally {
      setBusy(false);
    }
    sessionStorage.removeItem(storageKey);
    setPending(null);
    setReceipt(result);
    onExecuted?.(result);
  }

  if (receipt) return (
    <section className="trade">
      <div role="status">
        <Roflik mood={receipt.side === 'BUY' ? 'buy' : 'sell'} />
        <h2>{receipt.side === 'BUY' ? "Покупка выполнена" : "Продажа выполнена"}</h2>
        <Terms quote={receipt} />
        <p>Баланс после сделки — {receipt.balance} туг.<br />Осталось долей — {receipt.position}</p>
      </div>
      {!closed && <button className="primary-button" disabled={selectionWaiting} onClick={() => {
        setReceipt(null);
        edit({ quantity: "" });
      }} type="button">Новая сделка</button>}
    </section>
  );
  if (closed && !pending) return <p className="trade-closed" role="status">Торги закрыты.</p>;

  return (
    <form className="trade" aria-label="Торговля долями" onSubmit={e => void submit(e)}>
      <div className="order-top"><h2>Сделка</h2>
        {balance !== undefined && <span>Баланс <b>{balance} туг.</b></span>}
      </div>
      <fieldset disabled={busy || !!pending}>
        <legend>Операция</legend>
        {(["BUY", "SELL"] as const).map(side =>
          <button key={side} type="button" aria-pressed={side === order.side}
            onClick={() => edit({ side, quantity: "" })}>{side === "BUY" ? "Купить" : "Продать"}</button>)}
      </fieldset>
      <fieldset className="trade-outcomes" disabled={!!pending || (busy && !!quote)}>
        <legend>{quoteTitle ?? 'Исход'}</legend>
        {(["YES", "NO"] as const).map(outcome =>
          <button key={outcome} type="button" data-outcome={outcome} aria-label={outcome === 'YES' ? 'Да' : 'Нет'}
            aria-describedby={rates ? 'rate-' + outcome : undefined} aria-pressed={outcome === order.outcome}
            onClick={() => {
              if (order.outcome === outcome) return;
              edit({ outcome, ...(onOutcomeChange ? { quantity: '' } : {}) });
              onOutcomeChange?.(outcome);
            }}>
            {outcome === 'YES' ? 'Да' : 'Нет'}
            {rates && <b id={'rate-' + outcome} key={rates[outcome]}>{rates[outcome]}</b>}
          </button>)}
      </fieldset>
      {noShares ? <p className="no-shares" role="status">У вас нет долей «{order.outcome === 'YES' ? 'Да' : 'Нет'}» для продажи.</p> : <>
      <label>{buy ? "Сумма в тугриках" : "Количество долей"}
        <input placeholder="0" inputMode="numeric" autoComplete="off" disabled={busy || !!pending}
          value={order.quantity} onChange={e => edit({ quantity: e.target.value })} />
      </label>
      {!buy && available && <span className="available-shares">Доступно долей · {available}</span>}
      {rates && <div className="trade-shortcuts">
        {[10, 50, 100].map(step => {
          const next = String((positive(order.quantity) ? BigInt(order.quantity) : 0n) + BigInt(step));
          return <button key={step} type="button" disabled={busy || !!pending || !positive(next) || (available !== undefined && BigInt(next) > BigInt(available))}
            onClick={() => edit({ quantity: next })}>+{step}</button>;
        })}
        <button type="button" disabled={busy || !!pending || !positive(available)}
          onClick={() => edit({ quantity: available })}>Макс.</button>
      </div>}
      <div aria-live="polite">
        {rates && !quote && <p className="order-hint">{calculating ? 'Рассчитываем условия…' : buy
          ? 'Введите сумму, чтобы узнать выплату и прибыль. Списание только после подтверждения.'
          : 'Введите количество долей, чтобы узнать выручку до подтверждения.'}</p>}
        {quote && !selectionWaiting && <Terms quote={quote} />}
        {!selectionWaiting && quote?.side === "BUY" && quote.zeroProfit && <p>Даже при выигрыше прибыль составит 0 тугриков.</p>}
        {!selectionWaiting && zero && <p>{messages.ZERO_PROCEEDS}</p>}
        {pending && !busy && <p>Результат неизвестен. Повтор отправит ту же заявку без двойного списания.</p>}
      </div>
      {error && <div role="alert" className="form-message">{error}</div>}
      {!zero && <button className="primary-button"
        aria-disabled={busy || calculating || selectionWaiting} type={quote ? 'button' : 'submit'}
        onKeyDown={e => { if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault(); }}
        onClick={quote ? e => { if (e.detail <= 1) void submit(e, true); } : undefined}>
        {busy ? "Отправляем…" : pending ? "Повторить запрос" : !quote ? "Рассчитать"
          : buy ? "Подтвердить покупку" : "Подтвердить продажу"}
      </button>}
      </>}
    </form>
  );
}
