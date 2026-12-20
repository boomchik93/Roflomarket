import { test, expect, vi } from 'vitest';
import { createPendingResultsPoller, type PendingView } from './pendingResultsPoller';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('polls pending results and session under the configured base path', async () => {
  vi.stubEnv('BASE_URL', '/roflomarket/');
  try {
    const paths: string[] = [];
    const views: PendingView[] = [];
    const poller = createPendingResultsPoller({
      accountId: 'current', onView: view => views.push(view),
      fetcher: async path => {
        paths.push(path);
        return path.endsWith('/pending-results')
          ? json({ userId: 'current', items: [] })
          : json({ user: { id: 'current' } });
      },
    });
    await poller.refresh();
    expect(paths).toEqual(['/roflomarket/api/me/pending-results', '/roflomarket/api/auth/session']);
    expect(views.at(-1)).toEqual({ kind: 'ready', items: [] });
    poller.stop();
  } finally { vi.unstubAllEnvs(); }
});

test('a late response from the old account cannot overwrite logout', async () => {
  const old = deferred<Response>();
  const views: PendingView[] = [];
  let count = 0;
  const poller = createPendingResultsPoller({
    accountId: 'old',
    onView: view => views.push(view),
    fetcher: async () => {
      count++;
      return count === 1 ? old.promise : json({}, 401);
    },
  });
  const previous = poller.refresh();
  await poller.refresh();
  old.resolve(json({ userId: 'old', items: [{ id: 'secret', question: 'Old', resultDeadline: '2030-01-01T00:00:00Z' }] }));
  await previous;
  expect(views.at(-1)).toEqual({ kind: 'guest' });
  expect(views.some(view => view.kind === 'ready')).toBe(false);
  poller.stop();
});

test('a late response cannot replace the new account results', async () => {
  const old = deferred<Response>();
  const views: PendingView[] = [];
  let requests = 0;
  const poller = createPendingResultsPoller({
    accountId: 'new',
    onView: view => views.push(view),
    fetcher: async path => {
      if (path === '/api/auth/session') return json({ user: { id: 'new' } });
      requests++;
      return requests === 1 ? old.promise : json({ userId: 'new', items: [{ id: 'new-event' }] });
    },
  });
  const previous = poller.refresh();
  await poller.refresh();
  old.resolve(json({ userId: 'old', items: [{ id: 'old-event' }] }));
  await previous;
  expect(views.at(-1)).toMatchObject({ kind: 'ready', items: [{ id: 'new-event' }] });
  poller.stop();
});

test('response belonging to a different current account is discarded', async () => {
  const views: PendingView[] = [];
  const poller = createPendingResultsPoller({
    accountId: 'old',
    onView: view => views.push(view),
    fetcher: async (path) =>
      path === '/api/me/pending-results'
        ? json({ userId: 'old', items: [{ id: 'secret' }] })
        : json({ user: { id: 'new' } }),
  });
  await poller.refresh();
  expect(views.at(-1)).toEqual({ kind: 'guest' });
  poller.stop();
});

test('authentication change invalidates an in-flight response', async () => {
  const delayedSession = deferred<Response>();
  const views: PendingView[] = [];
  const poller = createPendingResultsPoller({
    accountId: 'old',
    onView: view => views.push(view),
    fetcher: async path =>
      path === '/api/me/pending-results'
        ? json({ userId: 'old', items: [{ id: 'secret' }] })
        : delayedSession.promise,
  });
  const previous = poller.refresh();
  await new Promise(resolve => setTimeout(resolve, 0));
  poller.invalidate();
  delayedSession.resolve(json({ user: { id: 'old' } }));
  await previous;
  expect(views.at(-1)).toEqual({ kind: 'loading' });
  expect(views.some(view => view.kind === 'ready')).toBe(false);
  poller.stop();
});

test('matching current session renders its own results', async () => {
  const views: PendingView[] = [];
  const poller = createPendingResultsPoller({
    accountId: 'current',
    onView: view => views.push(view),
    fetcher: async path =>
      path === '/api/me/pending-results'
        ? json({ userId: 'current', items: [{ id: 'one', question: 'Вопрос', resultDeadline: '2030-01-01T00:00:00Z' }] })
        : json({ user: { id: 'current' } }),
  });
  await poller.refresh();
  expect(views.at(-1)).toMatchObject({ kind: 'ready', items: [{ id: 'one' }] });
  poller.stop();
});
