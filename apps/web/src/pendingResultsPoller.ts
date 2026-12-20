export type PendingEvent = { id: string; question: string; resultDeadline: string };
export type PendingView = { kind: 'guest' } | { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; items: PendingEvent[] };
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export function createPendingResultsPoller({ accountId, onView, onSessionChanged, fetcher = fetch }: {
  accountId: string;
  onView: (view: PendingView) => void;
  onSessionChanged?: () => void;
  fetcher?: Fetcher;
}) {
  let generation = 0;
  let active = true;
  let controller: AbortController | undefined;
  function invalidate() {
    generation++;
    controller?.abort();
    if (active) onView({ kind: 'loading' });
  }
  async function refresh() {
    invalidate();
    const current = generation;
    const request = new AbortController();
    controller = request;
    const isCurrent = () => active && generation === current;
    try {
      const response = await fetcher(`${import.meta.env.BASE_URL}api/me/pending-results`, { signal: request.signal });
      if (!isCurrent()) return;
      if (response.status === 401) { onView({ kind: 'guest' }); return; }
      if (!response.ok) throw new Error('Pending results unavailable');
      const result: { userId: string; items: PendingEvent[] } = await response.json();
      if (!isCurrent()) return;
      const sessionResponse = await fetcher(`${import.meta.env.BASE_URL}api/auth/session`, { signal: request.signal });
      if (!isCurrent()) return;
      if (!sessionResponse.ok) throw new Error('Session unavailable');
      const session: { user: { id: string } | null } = await sessionResponse.json();
      if (!isCurrent()) return;
      const sessionChanged = session.user?.id !== accountId;
      if (sessionChanged || result.userId !== accountId) {
        onView({ kind: 'guest' });
        if (sessionChanged) onSessionChanged?.();
        return;
      }
      onView({ kind: 'ready', items: result.items });
    } catch {
      if (isCurrent()) onView({ kind: 'error' });
    }
  }
  function stop() { active = false; generation++; controller?.abort(); }
  return { refresh, invalidate, stop };
}
