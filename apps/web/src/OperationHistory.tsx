import { useCallback, useEffect, useRef, useState } from 'react';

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
    void load(null);
    return () => request.current?.abort();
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
