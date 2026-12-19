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
    <h2 id="positions-title">Мои позиции</h2>
    {state.kind === 'loading' && <p role="status">Загружаем позиции…</p>}
    {state.kind === 'error' && <div>
      <p role="alert">Не удалось загрузить позиции.</p>
      <button type="button" className="primary-button" onClick={() => {
        setState({ kind: 'loading' });
        setAttempt(previous => previous + 1);
      }}>Повторить загрузку позиций</button>
    </div>}
    {state.kind === 'loaded' && (state.items.length === 0
      ? <p>Открытых позиций пока нет.</p>
      : <ul>{state.items.map(position => <li key={position.eventId + ':' + position.outcome}>
          <Link to={'/events/' + encodeURIComponent(position.eventId)}>{position.question}</Link>
          <span>{position.outcome === 'YES' ? 'Да' : 'Нет'}</span>
          <span>Долей: <strong>{position.shares}</strong></span>
        </li>)}</ul>)}
  </section>;
}
