import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { subscribeToAuthenticationChanges } from './authEvents';
import { createPendingResultsPoller, type PendingView } from './pendingResultsPoller';

export function PendingResultsView({ view }: { view: PendingView }) {
  if (view.kind === 'guest' || view.kind === 'loading') return null;
  if (view.kind === 'error') return <p role="status">Не удалось проверить события, ожидающие результата.</p>;
  if (!view.items.length) return null;
  return <section aria-labelledby="pending-results-heading" role="status">
    <h2 id="pending-results-heading">Нужно указать результат</h2>
    <p>Торги по вашим событиям завершены, ожидается подтверждение исхода.</p>
    <ul>{view.items.map(item => <li key={item.id}>
      <Link to={'/events/' + encodeURIComponent(item.id)}>{item.question}</Link> — до {new Date(item.resultDeadline).toLocaleString(undefined, { timeZoneName: 'short' })}
    </li>)}</ul>
  </section>;
}

export function PendingResults({ accountId, onSessionChanged }: {
  accountId: string;
  onSessionChanged: () => void;
}) {
  const [view, setView] = useState<PendingView>({ kind: 'loading' });
  useEffect(() => {
    const poller = createPendingResultsPoller({ accountId, onView: setView, onSessionChanged });
    let authPending = false;
    const refresh = () => { if (!authPending) void poller.refresh(); };
    const refreshOnVisible = () => { if (document.visibilityState === 'visible') refresh(); else poller.invalidate(); };
    const unsubscribe = subscribeToAuthenticationChanges(({ pending }) => {
      authPending = pending;
      if (pending) poller.invalidate();
      else refresh();
    });
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refreshOnVisible);
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => {
      poller.stop();
      clearInterval(timer);
      unsubscribe();
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refreshOnVisible);
    };
  }, [accountId, onSessionChanged]);
  return <PendingResultsView view={view} />;
}
