import { Roflik, Skeleton } from './MarketFeedback';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, request } from './api';

type EventItem = { id: string; question: string };
type State = { kind: 'loading' | 'error' } | { kind: 'loaded'; items: EventItem[] };

export function AccountEvents({ accountId, onSessionChanged }: { accountId: string; onSessionChanged: () => void }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void request('/me/events', { signal: controller.signal, headers: { 'X-Expected-User-Id': accountId } })
      .then(result => {
        if (typeof result !== 'object' || result === null || !('items' in result) || !Array.isArray(result.items) ||
          !result.items.every(item => item && typeof item.id === 'string' && typeof item.question === 'string'))
          throw new ApiError('INVALID_RESPONSE');
        if (!controller.signal.aborted) setState({ kind: 'loaded', items: result.items });
      }).catch(error => {
        if (controller.signal.aborted) return;
        setState({ kind: 'error' });
        if (error instanceof ApiError && ['AUTH_REQUIRED', 'SESSION_CHANGED'].includes(error.code)) onSessionChanged();
      });
    return () => controller.abort();
  }, [accountId, attempt, onSessionChanged]);
  return <section className="account-positions" aria-label="Созданные события">
    {state.kind === 'loading' && <Skeleton label="Загружаем события…" />}
    {state.kind === 'error' && <div className="market-state"><Roflik mood="error"/><p role="alert">Не удалось загрузить события.</p>
      <button className="primary-button" onClick={() => { setState({ kind: 'loading' }); setAttempt(value => value + 1); }}>Повторить загрузку событий</button></div>}
    {state.kind === 'loaded' && (state.items.length === 0 ? <div className="account-empty market-state">
      <Roflik mood="empty"/>
      <strong>Созданных событий пока нет.</strong>
      <Link className="navigation-link" to="/events/new">Создать первое событие</Link>
    </div> :
      <ul>{state.items.map(event => <li key={event.id}>
        <Link className="account-card-link" to={'/events/' + encodeURIComponent(event.id)}>
          <strong className="account-position-question">{event.question}</strong>
        </Link>
      </li>)}</ul>)}
  </section>;
}
