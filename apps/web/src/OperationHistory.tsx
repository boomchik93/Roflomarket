import { Roflik, Skeleton } from './MarketFeedback';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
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
export type HistoryPage = { ownerId: string; items: Operation[]; nextCursor: string | null };
type LoadedHistory = HistoryPage & { expanded: boolean };

function label(operation: Operation) {
  if (operation.kind === 'initial') return 'Начисление при регистрации';
  if (operation.kind === 'BUY') return 'Покупка долей';
  if (operation.kind === 'SELL') return 'Продажа долей';
  if (operation.kind === 'PAYOUT') return 'Выплата за выигрыш';
  if (operation.kind === 'REFUND') return 'Возврат при отмене события';
  return 'Операция';
}

export function HistoryItem({ operation }: { operation: Operation }) {
  const outgoing = operation.amount.startsWith('-');
  const incoming = !outgoing && operation.amount !== '0';
  return <li className="history-entry">
    <div className="history-entry-icon" aria-hidden="true">
      {operation.kind === 'PAYOUT' ? <Roflik mood="win"/> : outgoing ? '↗' : '↙'}
    </div>
    <div className="history-entry-details">
      <strong className={operation.question ? 'history-kind history-kind-secondary' : 'history-kind'}>{label(operation)}</strong>
      {operation.question && (operation.eventId
        ? <Link className="history-event" to={'/events/' + encodeURIComponent(operation.eventId)}>{operation.question}</Link>
        : <span className="history-event">{operation.question}</span>)}
      {operation.outcome && <div className="history-outcome">
        <span className="history-outcome-badge" data-outcome={operation.outcome}>
          {operation.kind === 'PAYOUT' && 'Победивший исход — '}
          {operation.outcome === 'YES' ? 'ДА' : 'НЕТ'}
        </span>
        {operation.shares && <span>{operation.shares} долей</span>}
      </div>}
    </div>
    <div className="history-entry-summary">
      <strong className="history-amount" data-incoming={incoming}>
        {incoming ? `+${operation.amount}` : operation.amount} <span>тугриков</span>
      </strong>
      <time dateTime={operation.createdAt}>{new Date(operation.createdAt).toLocaleString('ru-RU')}</time>
    </div>
  </li>;
}

export function OperationHistory({ accountId, onSessionChanged }: {
  accountId: string;
  onSessionChanged: () => void;
}) {
  const [history, setHistory] = useState<LoadedHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const items = history?.items ?? [];
  const cursor = history?.nextCursor ?? null;

  const load = useCallback(async (next: string | null, background = false) => {
    if (background && request.current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    if (!background) {
      setLoading(true);
      setError(null);
    }
    try {
      const params = new URLSearchParams({ limit: '20' });
      if (next) params.set('cursor', next);
      const response = await fetch(`${import.meta.env.BASE_URL}api/me/history?${params}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        setHistory(null);
        setError('Войдите, чтобы увидеть историю операций.');
        return;
      }
      if (!response.ok) throw new Error('Не удалось загрузить историю. Попробуйте ещё раз.');
      const page: HistoryPage = await response.json();
      if (controller.signal.aborted) return;
      const sessionResponse = await fetch(`${import.meta.env.BASE_URL}api/auth/session`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!sessionResponse.ok) throw new Error('Не удалось загрузить историю. Попробуйте ещё раз.');
      const session: { user: { id: string } | null } = await sessionResponse.json();
      if (controller.signal.aborted) return;
      const sessionChanged = session.user?.id !== accountId;
      if (sessionChanged || page.ownerId !== accountId) {
        setHistory(null);
        setError('Аккаунт изменился. Загрузите историю заново.');
        if (sessionChanged) onSessionChanged();
        return;
      }
      setHistory(previous => {
        if (next && previous) return { ...page, items: [...previous.items, ...page.items], expanded: true };
        if (background && previous?.expanded && page.nextCursor) {
          const recentIds = new Set(page.items.map(item => item.id));
          // Keep the loaded pages together when recent activity has moved beyond the first page.
          if (!previous.items[0] || !recentIds.has(previous.items[0].id)) return previous;
          const older = previous.items.filter(item => !recentIds.has(item.id));
          if (older.length) return { ...previous, items: [...page.items, ...older] };
        }
        return { ...page, expanded: false };
      });
      if (background) setError(null);
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (!background) setError(reason instanceof Error ? reason.message : 'Не удалось загрузить историю. Попробуйте ещё раз.');
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!background) setLoading(false);
      }
    }
  }, [accountId, onSessionChanged]);

  useEffect(() => {
    let authPending = false;
    function clear() {
      request.current?.abort();
      request.current = null;
      setHistory(null);
      setError(null);
      setLoading(true);
    }
    function recheckInBackground() {
      if (!authPending && document.visibilityState === 'visible') void load(null, true);
    }
    const unsubscribe = subscribeToAuthenticationChanges(({ pending }) => {
      authPending = pending;
      clear();
      if (!pending) void load(null);
    });
    window.addEventListener('focus', recheckInBackground);
    document.addEventListener('visibilitychange', recheckInBackground);
    void load(null);
    return () => {
      request.current?.abort();
      unsubscribe();
      window.removeEventListener('focus', recheckInBackground);
      document.removeEventListener('visibilitychange', recheckInBackground);
    };
  }, [load]);

  return <section className="account-panel operation-history snow-capped" aria-labelledby="history-title">
    <h2 id="history-title">История операций</h2>
    {items.length > 0 && <ul>{items.map(operation => <HistoryItem key={operation.id} operation={operation} />)}</ul>}
    {loading && <Skeleton label="Загрузка истории…" />}
    {!loading && !error && history && items.length === 0 && <div className="account-empty market-state"><Roflik mood="empty"/><strong>Операций пока нет.</strong></div>}
    {error && <div className="market-state" role="alert"><Roflik mood="error"/><p>{error}</p><button className="account-history-action" type="button" onClick={() => void load(cursor)}>Повторить</button></div>}
    {!loading && !error && cursor && <button className="account-history-action" type="button" onClick={() => void load(cursor)}>Показать ещё</button>}
  </section>;
}
