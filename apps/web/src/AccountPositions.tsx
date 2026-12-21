import { Roflik, Skeleton } from './MarketFeedback';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, getPositions, type Position } from './api';

type PositionsState =
  | { kind: 'loading' | 'error' }
  | { kind: 'loaded'; items: Position[] };

export function AccountPositions({ accountId, onSessionChanged }: {
  accountId: string;
  onSessionChanged: () => void;
}) {
  const [state, setState] = useState<PositionsState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void getPositions(accountId, controller.signal).then(items => {
      if (!controller.signal.aborted) setState({ kind: 'loaded', items });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setState({ kind: 'error' });
      if (error instanceof ApiError && ['AUTH_REQUIRED', 'SESSION_CHANGED'].includes(error.code))
        onSessionChanged();
    });
    return () => controller.abort();
  }, [accountId, attempt, onSessionChanged]);

  return <section className="account-positions" aria-labelledby="positions-title">
    <h2 id="positions-title" className="visually-hidden">Мои позиции</h2>
    {state.kind === 'loading' && <Skeleton label="Загружаем позиции…" />}
    {state.kind === 'error' && <div className="market-state"><Roflik mood="error"/>
      <p role="alert">Не удалось загрузить позиции.</p>
      <button type="button" className="primary-button" onClick={() => {
        setState({ kind: 'loading' });
        setAttempt(previous => previous + 1);
      }}>Повторить загрузку позиций</button>
    </div>}
    {state.kind === 'loaded' && (state.items.length === 0
      ? <div className="account-empty market-state">
        <Roflik mood="empty"/>
        <strong>Открытых позиций пока нет.</strong>
        <Link className="navigation-link" to="/">Выбрать событие</Link>
      </div>
      : <ul>{state.items.map(position => <li key={position.eventId + ':' + position.outcome}>
          <Link className="account-card-link account-holding-link" to={'/events/' + encodeURIComponent(position.eventId)}>
            <strong className="account-position-question">{position.question}</strong>
            <div className="history-outcome">
              <span className="history-outcome-badge" data-outcome={position.outcome}>{position.outcome === 'YES' ? 'Да' : 'Нет'}</span>{' '}
              <span>{position.shares} долей</span>
            </div>
          </Link>
        </li>)}</ul>)}
  </section>;
}
