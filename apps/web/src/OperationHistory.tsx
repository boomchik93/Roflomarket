import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeToAuthenticationChanges } from './authEvents';

type Operation = {
  id: string;
  kind: string;
  amount: string;
  createdAt: string;
  eventId: string | null;
  question: string | null;
  outcome: string | null;
  shares: string | null;
};
type Page = { ownerId: string; items: Operation[]; nextCursor: string | null };

function label(operation: Operation) {
  if (operation.kind === 'initial') return 'Начисление при регистрации';
  if (operation.kind === 'BUY') return 'Покупка долей';
  if (operation.kind === 'SELL') return 'Продажа долей';
  if (operation.kind === 'PAYOUT') return 'Выплата за выигрыш';
  if (operation.kind === 'REFUND') return 'Возврат при отмене события';
  return 'Операция';
}

export function HistoryItem({ operation }: { operation: Operation }) {
  return <li>
    <strong>{label(operation)}</strong>{' '}
    <span>{operation.amount.startsWith('-') ? operation.amount : `+${operation.amount}`} тугриков</span>{' '}
    <time dateTime={operation.createdAt}>{new Date(operation.createdAt).toLocaleString('ru-RU')}</time>
    {operation.question && <div>{operation.question}</div>}
    {operation.outcome && <div>
      {operation.kind === 'PAYOUT' && 'Победивший исход — '}
      {operation.outcome === 'YES' ? 'ДА' : 'НЕТ'}
      {operation.shares && ` · ${operation.shares} долей`}
    </div>}
  </li>;
}

export function OperationHistory() {
  const [items, setItems] = useState<Operation[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const request = useRef<AbortController | null>(null);
  const owner = useRef<string | null>(null);

  const load = useCallback(async (next: string | null) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: '20' });
      if (next) params.set('cursor', next);
      const response = await fetch(`/api/me/history?${params}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        owner.current = null;
        setItems([]);
        setCursor(null);
        setLoaded(false);
        throw new Error('Войдите, чтобы увидеть историю операций.');
      }
      if (!response.ok) throw new Error('Не удалось загрузить историю. Попробуйте ещё раз.');
      const page: Page = await response.json();
      if (controller.signal.aborted) return;
      const sessionResponse = await fetch('/api/auth/session', { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!sessionResponse.ok) throw new Error('Не удалось загрузить историю. Попробуйте ещё раз.');
      const session: { user: { id: string } | null } = await sessionResponse.json();
      if (controller.signal.aborted) return;
      if (!session.user || session.user.id !== page.ownerId) {
        owner.current = null;
        setItems([]);
        setCursor(null);
        setLoaded(false);
        throw new Error('Аккаунт изменился. Загрузите историю заново.');
      }
      if (next && owner.current !== page.ownerId) {
        owner.current = null;
        setItems([]);
        setCursor(null);
        setLoaded(false);
        setError('Аккаунт изменился. Загрузите историю заново.');
        return;
      }
      owner.current = page.ownerId;
      setItems(previous => next ? [...previous, ...page.items] : page.items);
      setCursor(page.nextCursor);
      setLoaded(true);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : 'Не удалось загрузить историю. Попробуйте ещё раз.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let authRequests = 0;
    function clear() {
      request.current?.abort();
      owner.current = null;
      setItems([]);
      setCursor(null);
      setLoaded(false);
      setError(null);
      setLoading(true);
    }
    function refresh() {
      clear();
      if (authRequests === 0) void load(null);
    }
    function authenticationChanged(phase: 'start' | 'end') {
      if (phase === 'start') {
        authRequests++;
        clear();
      } else {
        authRequests = Math.max(0, authRequests - 1);
        if (authRequests === 0) refresh();
      }
    }
    function visibilityChanged() {
      if (document.visibilityState === 'visible') refresh();
      else clear();
    }
    const unsubscribe = subscribeToAuthenticationChanges(authenticationChanged);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visibilityChanged);
    refresh();
    return () => {
      request.current?.abort();
      unsubscribe();
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [load]);

  return <section className="operation-history" aria-labelledby="history-title">
    <h2 id="history-title">История операций</h2>
    {items.length > 0 && <ul>{items.map(operation => <HistoryItem key={operation.id} operation={operation} />)}</ul>}
    {loading && <p role="status">Загрузка истории…</p>}
    {!loading && !error && loaded && items.length === 0 && <p>Операций пока нет.</p>}
    {error && <div role="alert"><p>{error}</p><button type="button" onClick={() => void load(loaded ? cursor : null)}>Повторить</button></div>}
    {!loading && !error && cursor && <button type="button" onClick={() => void load(cursor)}>Показать ещё</button>}
  </section>;
}
