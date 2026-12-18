import { useEffect, useState } from 'react';

type PendingEvent = { id: string; question: string; resultDeadline: string };
type View = { kind: 'guest' } | { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; items: PendingEvent[] };

export function PendingResultsView({ view }: { view: View }) {
  if (view.kind === 'guest' || view.kind === 'loading') return null;
  if (view.kind === 'error') return <p role="status">Не удалось проверить события, ожидающие результата.</p>;
  if (!view.items.length) return null;
  return <section aria-labelledby="pending-results-heading" role="status">
    <h2 id="pending-results-heading">Нужно указать результат</h2>
    <p>Торги по вашим событиям завершены, ожидается подтверждение исхода.</p>
    <ul>{view.items.map(item => <li key={item.id}>
      {item.question} — до {new Date(item.resultDeadline).toLocaleString(undefined, { timeZoneName: 'short' })}
    </li>)}</ul>
  </section>;
}

export function PendingResults() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const response = await fetch('/api/me/pending-results');
        if (!active) return;
        if (response.status === 401) { setView({ kind: 'guest' }); return; }
        if (!response.ok) throw new Error('Request failed');
        const result: { items: PendingEvent[] } = await response.json();
        if (active) setView({ kind: 'ready', items: result.items });
      } catch {
        if (active) setView({ kind: 'error' });
      }
    }
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return <PendingResultsView view={view} />;
}
