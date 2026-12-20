// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { OperationHistory } from './OperationHistory';
import { beginAuthenticationChange } from './authEvents';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const operation = (id: string, question: string) => ({
  id, kind: 'BUY', amount: '-5', createdAt: '2026-01-01T00:00:00Z',
  eventId: id, question, outcome: 'YES', shares: '9',
});
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const onSessionChanged = () => {};

async function render(accountId = 'one') {
  await act(async () => {
    root.render(<MemoryRouter><OperationHistory key={accountId} accountId={accountId} onSessionChanged={onSessionChanged} /></MemoryRouter>);
  });
}
async function click(label: string) {
  const button = [...container.querySelectorAll('button')].find(item => item.textContent === label);
  expect(button).toBeDefined();
  await act(async () => { button!.click(); });
}

test('shows an empty history', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path.startsWith('/api/me/history')
    ? json({ ownerId: 'one', items: [], nextCursor: null }) : json({ user: { id: 'one' } })));
  await render();
  expect(container.textContent).toContain('Операций пока нет.');
});

test('retries a failed first page', async () => {
  let attempts = 0;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path.startsWith('/api/me/history')
    ? (++attempts === 1 ? Promise.reject(new Error('offline')) : json({ ownerId: 'one', items: [operation('1', 'Первое событие')], nextCursor: null }))
    : json({ user: { id: 'one' } })));
  await render();
  expect(container.textContent).toContain('offline');
  await click('Повторить');
  expect(container.textContent).toContain('Первое событие');
});

test('keeps the first page after an error and retries the next page', async () => {
  let nextAttempts = 0;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/session') return json({ user: { id: 'one' } });
    if (!path.includes('cursor=')) return json({ ownerId: 'one', items: [operation('1', 'Первая')], nextCursor: 'next' });
    if (++nextAttempts === 1) throw new Error('offline');
    return json({ ownerId: 'one', items: [operation('2', 'Вторая')], nextCursor: null });
  }));
  await render();
  await click('Показать ещё');
  expect(container.textContent).toContain('Первая');
  expect(container.textContent).toContain('offline');
  await click('Повторить');
  expect(container.textContent).toContain('Первая');
  expect(container.textContent).toContain('Вторая');
});

test('background refresh adds recent entries and keeps already loaded pages', async () => {
  let newTrade = false;
  const first = operation('1', 'Первая операция');
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/session') return json({ user: { id: 'one' } });
    if (path.includes('cursor=next')) return json({ ownerId: 'one', items: [operation('2', 'Старая операция')], nextCursor: 'older' });
    return json({ ownerId: 'one', items: newTrade ? [operation('3', 'Новая операция'), first] : [first], nextCursor: 'next' });
  }));
  await render();
  await click('Показать ещё');
  const olderRow = [...container.querySelectorAll('.history-entry')].at(-1);
  newTrade = true;
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(container.textContent).toContain('Новая операция');
  expect([...container.querySelectorAll('.history-entry')].at(-1)).toBe(olderRow);
});

test('clears the old account on an authentication event and ignores late responses', async () => {
  let resolveOld!: (value: Response) => void;
  const old = new Promise<Response>(resolve => { resolveOld = resolve; });
  let account = 'old';
  let historyRequests = 0;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/session') return json({ user: { id: account } });
    historyRequests++;
    if (historyRequests === 2) return old;
    return json({ ownerId: account, items: [operation(account, account === 'old' ? 'Старая история' : 'Новая история')], nextCursor: 'next' });
  }));
  await render('old');
  expect(container.textContent).toContain('Старая история');
  await click('Показать ещё');
  account = 'new';
  await act(async () => {
    const finishAuthenticationChange = await beginAuthenticationChange();
    finishAuthenticationChange();
  });
  await render('new');
  expect(container.textContent).not.toContain('Старая история');
  expect(container.textContent).toContain('Новая история');
  await act(async () => { resolveOld(json({ ownerId: 'old', items: [operation('late', 'Устаревший ответ')], nextCursor: null })); });
  expect(container.textContent).not.toContain('Устаревший ответ');
  expect(container.textContent).toContain('Новая история');
});

test('does not display a page belonging to another session', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path === '/api/auth/session'
    ? json({ user: { id: 'new' } })
    : json({ ownerId: 'old', items: [operation('old', 'Чужая история')], nextCursor: null })));
  await render('new');
  expect(container.textContent).not.toContain('Чужая история');
  expect(container.textContent).toContain('Аккаунт изменился');
});

test('clears history after logout', async () => {
  let loggedIn = true;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (!loggedIn) return json({}, 401);
    return path === '/api/auth/session' ? json({ user: { id: 'one' } })
      : json({ ownerId: 'one', items: [operation('1', 'Моя история')], nextCursor: null });
  }));
  await render();
  expect(container.textContent).toContain('Моя история');
  loggedIn = false;
  await act(async () => {
    const finishAuthenticationChange = await beginAuthenticationChange();
    finishAuthenticationChange();
  });
  expect(container.textContent).not.toContain('Моя история');
  expect(container.textContent).toContain('Войдите, чтобы увидеть историю операций.');
});


test('keeps history cleared until logout finishes even when the window regains focus', async () => {
  let loggedIn = true;
  const fetchMock = vi.fn(async (path: string) => {
    if (!loggedIn) return json({}, 401);
    return path === '/api/auth/session' ? json({ user: { id: 'one' } })
      : json({ ownerId: 'one', items: [operation('1', 'Моя история')], nextCursor: null });
  });
  vi.stubGlobal('fetch', fetchMock);
  await render();
  expect(container.textContent).toContain('Моя история');
  const requestsBeforeLogout = fetchMock.mock.calls.length;
  let finishAuthenticationChange!: () => void;
  await act(async () => {
    finishAuthenticationChange = await beginAuthenticationChange();
    window.dispatchEvent(new Event('focus'));
  });
  expect(container.textContent).not.toContain('Моя история');
  expect(fetchMock).toHaveBeenCalledTimes(requestsBeforeLogout);
  loggedIn = false;
  await act(async () => finishAuthenticationChange());
  expect(container.textContent).not.toContain('Моя история');
  expect(container.textContent).toContain('Войдите, чтобы увидеть историю операций.');
});


test('waits for all overlapping authentication requests before refreshing', async () => {
  const fetchMock = vi.fn(async (path: string) => path === '/api/auth/session'
    ? json({ user: { id: 'one' } })
    : json({ ownerId: 'one', items: [operation('1', 'Моя история')], nextCursor: null }));
  vi.stubGlobal('fetch', fetchMock);
  await render();
  const requestsBeforeAuth = fetchMock.mock.calls.length;
  let finishAuthenticationChange!: () => void;
  await act(async () => {
    const finishFirst = await beginAuthenticationChange();
    finishAuthenticationChange = await beginAuthenticationChange();
    finishFirst();
  });
  expect(fetchMock).toHaveBeenCalledTimes(requestsBeforeAuth);
  expect(container.textContent).not.toContain('Моя история');
  await act(async () => finishAuthenticationChange());
  expect(container.textContent).toContain('Моя история');
});

test('waits for authentication in another tab to finish', async () => {
  const channels: FakeChannel[] = [];
  class FakeChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor() { channels.push(this); }
    close() { /* No resources in the test channel. */ }
  }
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  let loggedIn = true;
  const fetchMock = vi.fn(async (path: string) => {
    if (!loggedIn) return json({}, 401);
    return path === '/api/auth/session' ? json({ user: { id: 'one' } })
      : json({ ownerId: 'one', items: [operation('1', 'Моя история')], nextCursor: null });
  });
  vi.stubGlobal('fetch', fetchMock);
  await render();
  const requestsBeforeLogout = fetchMock.mock.calls.length;
  await act(async () => { channels[0].onmessage?.(new MessageEvent('message', { data: { id: 'auth-1', phase: 'start', senderId: 'other-tab' } })); });
  expect(container.textContent).not.toContain('Моя история');
  expect(fetchMock).toHaveBeenCalledTimes(requestsBeforeLogout);
  loggedIn = false;
  await act(async () => { channels[0].onmessage?.(new MessageEvent('message', { data: { id: 'auth-1', phase: 'end', senderId: 'other-tab' } })); });
  expect(container.textContent).toContain('Войдите, чтобы увидеть историю операций.');
});
