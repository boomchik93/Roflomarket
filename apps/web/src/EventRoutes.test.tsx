// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from './App';

vi.mock('./quoteStream', () => ({ watchQuotes: () => () => {} }));

const id = '10000000-0000-0000-0000-000000000001';
const quote = { unitPrice: { numerator: '500', denominator: '1000' },
  multiplier: { numerator: '1000', denominator: '500' } };
const event = { id, question: 'Будет ли снег?', resolutionCriteria: 'По данным метеостанции',
  closesAt: '2099-12-10T12:00:00Z', closedAt: null, status: 'OPEN', outcome: null,
  quotes: { YES: quote, NO: quote } };

function open(path: string, respond: (url: string) => Response) {
  const request = vi.fn(async (url: string) =>
    url === '/api/auth/session' ? Response.json({ user: null }) : respond(url));
  vi.stubGlobal('fetch', request);
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
  return request;
}

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

test('session recheck preserves outcome and confirmation without executing it', async () => {
  const account = { id: 'user-a', login: 'author001', balance: '1000' };
  const awaiting = { ...event, creatorId: account.id, status: 'AWAITING_OUTCOME', quotes: null,
    closedAt: '2026-01-01T10:00:00Z', resultDeadline: '2099-01-04T10:00:00Z' };
  const fetcher = vi.fn(async (url: string) => url === '/api/auth/session' ? Response.json({ user: account }) : Response.json(awaiting));
  vi.stubGlobal('fetch', fetcher);
  const actor = userEvent.setup();
  render(<MemoryRouter initialEntries={['/events/' + id]}><App /></MemoryRouter>);
  await actor.click(await screen.findByLabelText('Нет'));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect((await screen.findByLabelText('Нет') as HTMLInputElement).checked).toBe(true);
  await actor.click(screen.getByRole('button', { name: 'Выбрать исход' }));
  expect(screen.getByText(/Подтвердить исход «Нет»/)).toBeTruthy();
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(await screen.findByText(/Подтвердить исход «Нет»/)).toBeTruthy();
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/resolve'))).toBe(false);
});

test('a session rejection arriving after focus refresh allows cancelling the rejected request', async () => {
  const account = { id: 'user-a', login: 'author001', balance: '1000' };
  let respond!: (value: Response) => void;
  const waiting = new Promise<Response>(resolve => { respond = resolve; });
  const fetcher = vi.fn(async (url: string) => {
    if (url === '/api/auth/session') return Response.json({ user: account });
    if (url.endsWith('/cancel')) return waiting;
    return Response.json({ ...event, creatorId: account.id });
  });
  vi.stubGlobal('fetch', fetcher);
  const actor = userEvent.setup();
  render(<MemoryRouter initialEntries={['/events/' + id]}><App /></MemoryRouter>);
  await actor.click(await screen.findByRole('button', { name: 'Отменить событие' }));
  await actor.click(screen.getByRole('button', { name: 'Отменить событие' }));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await screen.findByRole('button', { name: 'Не повторять' });
  await act(async () => { respond(Response.json({ error: { code: 'AUTH_REQUIRED' } }, { status: 401 })); });
  await actor.click(await screen.findByRole('button', { name: 'Отказаться от действия' }));
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/cancel'))).toHaveLength(1);
  expect(await screen.findByRole('button', { name: 'Отменить событие' })).toBeTruthy();
});

test.each(['resolve', 'cancel'] as const)('after %s the account shows refreshed balance', async action => {
  const account = { id: 'user-a', login: 'author001', balance: '1000' };
  let completed = false;
  const awaiting = { ...event, creatorId: account.id, status: 'AWAITING_OUTCOME', quotes: null,
    closedAt: '2026-01-01T10:00:00Z', resultDeadline: '2099-01-04T10:00:00Z' };
  const fetcher = vi.fn(async (url: string) => {
    if (url === '/api/auth/session') return Response.json({ user: { ...account, balance: completed ? '1225' : '1000' } });
    if (url.endsWith('/resolve') || url.endsWith('/cancel')) {
      completed = true;
      return Response.json({ ...awaiting, status: action === 'resolve' ? 'RESOLVED' : 'CANCELLED', outcome: action === 'resolve' ? 'YES' : null });
    }
    if (url === '/api/events/' + id) return Response.json(completed
      ? { ...awaiting, status: action === 'resolve' ? 'RESOLVED' : 'CANCELLED', outcome: action === 'resolve' ? 'YES' : null } : awaiting);
    if (url === '/api/me/pending-results') return Response.json({ userId: account.id, items: [] });
    if (url.startsWith('/api/me/history')) return Response.json({ userId: account.id, items: [], nextCursor: null });
    return Response.json({});
  });
  vi.stubGlobal('fetch', fetcher);
  const actor = userEvent.setup();
  render(<MemoryRouter initialEntries={['/events/' + id]}><App /></MemoryRouter>);
  if (action === 'resolve') {
    await actor.click(await screen.findByLabelText('Да'));
    await actor.click(screen.getByRole('button', { name: 'Выбрать исход' }));
    await actor.click(screen.getByRole('button', { name: 'Подтвердить исход' }));
  } else {
    await actor.click(await screen.findByRole('button', { name: 'Отменить событие' }));
    await actor.click(screen.getByRole('button', { name: 'Отменить событие' }));
  }
  await waitFor(() => expect(fetcher.mock.calls.filter(([url]) => url === '/api/auth/session').length).toBeGreaterThanOrEqual(2));
  await actor.click(screen.getByRole('link', { name: 'Аккаунт' }));
  expect(await screen.findByText('1225')).toBeTruthy();
});

test('only the author sees the event management controls', async () => {
  const account = { id: 'user-a', login: 'example01', balance: '1000' };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/auth/session'
    ? Response.json({ user: account }) : Response.json({ ...event, creatorId: 'user-b' })));
  const view = render(<MemoryRouter initialEntries={['/events/' + id]}><App /></MemoryRouter>);
  await screen.findByText(event.resolutionCriteria);
  expect(screen.queryByText('Управление событием')).toBeNull();
  view.unmount();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/auth/session'
    ? Response.json({ user: account }) : Response.json({ ...event, creatorId: 'user-a' })));
  render(<MemoryRouter initialEntries={['/events/' + id]}><App /></MemoryRouter>);
  expect(await screen.findByText('Управление событием')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Закрыть торги' })).toBeTruthy();
});

test('filter menu applies the selected status', async () => {
  const actor = userEvent.setup();
  const request = open('/', () => Response.json({ items: [], hasMore: false }));
  await actor.click(await screen.findByLabelText('Статус', { selector: 'summary' }));
  await actor.click(screen.getByRole('button', { name: 'Открытые' }));
  await actor.click(screen.getByRole('button', { name: 'Применить' }));
  expect(screen.getByLabelText('Статус', { selector: 'summary' }).textContent).toBe('Открытые');
  expect(request.mock.calls.some(([url]) => url.includes('filter=open'))).toBe(true);
});

test('opening one filter closes the other', async () => {
  const actor = userEvent.setup();
  open('/', () => Response.json({ items: [], hasMore: false }));
  const status = await screen.findByLabelText('Статус', { selector: 'summary' });
  const sort = screen.getByLabelText('Сортировка', { selector: 'summary' });
  await actor.click(status);
  expect(status.parentElement?.hasAttribute('open')).toBe(true);
  await actor.click(sort);
  await waitFor(() => expect(status.parentElement?.hasAttribute('open')).toBe(false));
  expect(sort.parentElement?.hasAttribute('open')).toBe(true);
});

test('public feed opens the selected outcome and restores filters without another session request', async () => {
  const actor = userEvent.setup();
  const search = '?q=snow&filter=open&sort=late&page=2';
  const request = open('/' + search, url => url === '/api/events/' + id
    ? Response.json(event) : Response.json({ items: [event], hasMore: false }));
  await screen.findByText(event.question);
  expect(screen.getByRole('main').id).toBe('main-content');
  expect(screen.getByRole('link', { name: 'Перейти к содержимому' }).getAttribute('href')).toBe('#main-content');
  await actor.click(await screen.findByRole('link', { name: /Нет ×2,00/ }));
  expect(await screen.findByText(event.resolutionCriteria)).toBeTruthy();
  expect(screen.getByRole('main').id).toBe('main-content');
  expect(screen.getByRole('link', { current: true }).textContent).toContain('Нет');
  expect(screen.queryByText('История операций')).toBeNull();
  const back = screen.getByText('← К списку событий');
  expect(back.getAttribute('href')).toBe('/' + search + '#' + id);
  await actor.click(back);
  expect(await screen.findByDisplayValue('snow')).toBeTruthy();
  await screen.findByText(event.question);
  const paths = request.mock.calls.map(([url]) => url);
  expect(paths.filter(url => url === '/api/auth/session')).toHaveLength(1);
  expect(paths.filter(url => url !== '/api/auth/session')).toEqual([
    '/api/events' + search, '/api/events/' + id, '/api/events' + search,
  ]);
});

test('direct event URL distinguishes a temporary failure from a missing event', async () => {
  const actor = userEvent.setup();
  let attempts = 0;
  open('/events/' + id, () => new Response(null, { status: ++attempts === 1 ? 503 : 404 }));
  await actor.click(await screen.findByRole('button', { name: 'Повторить' }));
  expect(await screen.findByText('Событие не найдено')).toBeTruthy();
  expect(screen.getByText('← К списку событий').getAttribute('href')).toBe('/#' + id);
});

test('a different event returned for a direct link is never shown', async () => {
  open('/events/' + id, () => Response.json({ ...event, id: 'other' }));
  expect(await screen.findByRole('button', { name: 'Повторить' })).toBeTruthy();
  expect(screen.queryByText(event.question)).toBeNull();
});

test('selected NO is passed to the trade and confirmed execution refreshes event and session', async () => {
  const account = { id: 'user-a', login: 'polina_2026', balance: '1000' };
  const tradeQuote = { eventId: id, side: 'BUY', outcome: 'NO', amount: '125', shares: '225',
    unitPrice: quote.unitPrice, multiplier: { numerator: '225', denominator: '125' },
    payout: '225', profit: '100', zeroProfit: false };
  const fetcher = vi.fn(async (url: string) => {
    if (url === '/api/auth/session') return Response.json({ user: account });
    if (url.endsWith('/quote')) return Response.json(tradeQuote);
    if (url.endsWith('/buy')) return Response.json({ ...tradeQuote, id: 'trade', balance: '875', position: '225' });
    return Response.json(event);
  });
  vi.stubGlobal('fetch', fetcher);
  const actor = userEvent.setup();
  render(<MemoryRouter initialEntries={['/events/' + id + '?outcome=NO']}><App /></MemoryRouter>);
  expect((await screen.findByRole('button', { name: 'Нет' })).getAttribute('aria-pressed')).toBe('true');
  await actor.type(screen.getByLabelText('Сумма в тугриках'), '125');
  await actor.click(screen.getByRole('button', { name: 'Рассчитать' }));
  await actor.click(await screen.findByRole('button', { name: 'Подтвердить покупку' }));
  await screen.findByText('Покупка выполнена');
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/events/' + id).length).toBeGreaterThanOrEqual(2);
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/auth/session').length).toBeGreaterThanOrEqual(2);
});

test('changing outcome during a quote clears the stale terms before confirmation', async () => {
  const account = { id: 'user-a', login: 'polina_2026', balance: '1000' };
  let finishQuote!: (response: Response) => void;
  const waiting = new Promise<Response>(resolve => { finishQuote = resolve; });
  const fetcher = vi.fn(async (url: string) => {
    if (url === '/api/auth/session') return Response.json({ user: account });
    if (url.endsWith('/quote')) return waiting;
    return Response.json(event);
  });
  vi.stubGlobal('fetch', fetcher);
  const actor = userEvent.setup();
  render(<MemoryRouter initialEntries={['/events/' + id + '?outcome=YES']}><App /></MemoryRouter>);
  await actor.type(await screen.findByLabelText('Сумма в тугриках'), '125');
  await actor.click(screen.getByRole('button', { name: 'Рассчитать' }));
  await actor.click(screen.getByRole('button', { name: 'Нет' }));
  expect(screen.getByRole('button', { name: 'Нет', pressed: true }).textContent).toContain('×2,00');
  await act(async () => { finishQuote(Response.json({ eventId: id, side: 'BUY', outcome: 'YES', amount: '125', shares: '225',
    unitPrice: quote.unitPrice, multiplier: { numerator: '225', denominator: '125' }, payout: '225', profit: '100', zeroProfit: false })); });
  const form = screen.getByRole('form', { name: 'Торговля долями' });
  await waitFor(() => expect(within(form).getByRole('button', { name: 'Нет' }).getAttribute('aria-pressed')).toBe('true'));
  expect(within(form).queryByRole('button', { name: 'Подтвердить покупку' })).toBeNull();
  expect((within(form).getByLabelText('Сумма в тугриках') as HTMLInputElement).value).toBe('');
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/buy'))).toHaveLength(0);
});

test('the single outcome selector shows live prices and updates the selection', async () => {
  const account = { id: 'user-a', login: 'polina_2026', balance: '1000' };
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url === '/api/auth/session' ? Response.json({ user: account }) : Response.json(event)));
  const actor = userEvent.setup();
  render(<MemoryRouter initialEntries={['/events/' + id + '?outcome=YES']}><App /></MemoryRouter>);
  const form = await screen.findByRole('form', { name: 'Торговля долями' });
  await actor.click(within(form).getByRole('button', { name: 'Нет' }));
  expect(screen.getByRole('button', { name: 'Нет', pressed: true }).textContent).toContain('×2,00');
  await actor.click(screen.getByRole('button', { name: 'Да' }));
  expect(within(form).getByRole('button', { name: 'Да' }).getAttribute('aria-pressed')).toBe('true');
});

test('account shows updated balance and positions after buying shares', async () => {
  const account = { id: 'user-a', login: 'author001', balance: '1000' };
  const terms = { eventId: id, outcome: 'YES', side: 'BUY', amount: '125', shares: '225',
    unitPrice: quote.unitPrice, multiplier: { numerator: '225', denominator: '125' },
    payout: '225', profit: '100', zeroProfit: false };
  let bought = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/auth/session') return Response.json({ user: { ...account, balance: bought ? '875' : '1000' } });
    if (url === '/api/events/' + id) return Response.json(event);
    if (url === '/api/events/' + id + '/quote') return Response.json(terms);
    if (url === '/api/events/' + id + '/buy') { bought = true; return Response.json({ ...terms, id: 'trade', balance: '875', position: '225' }); }
    if (url === '/api/me/positions?include=question') return Response.json({ items: bought ? [{ eventId: id, question: event.question, outcome: 'YES', shares: '225' }] : [] });
    if (url === '/api/me/pending-results') return Response.json({ userId: account.id, items: [] });
    if (url.startsWith('/api/me/history')) return Response.json({ ownerId: account.id, items: [], nextCursor: null });
    throw new Error('Unexpected request: ' + url);
  }));
  const actor = userEvent.setup();
  render(<MemoryRouter initialEntries={['/events/' + id]}><App /></MemoryRouter>);
  await actor.type(await screen.findByRole('textbox'), '125');
  await actor.click(screen.getByRole('button', { name: 'Рассчитать' }));
  await actor.click(await screen.findByRole('button', { name: 'Подтвердить покупку' }));
  await screen.findByText('Покупка выполнена');
  await actor.click(screen.getByRole('link', { name: 'Аккаунт' }));
  expect((await screen.findByLabelText('Доступный баланс')).textContent).toContain('875');
  expect(await screen.findByText('Да · 225 долей')).toBeTruthy();
});

test('spotlight lists open events only and links to the selected event', async () => {
  const actor = userEvent.setup();
  const next = { ...event, id: 'event-two', question: 'Кто победит в финале?' };
  const closed = { ...event, id: 'closed', status: 'CANCELLED', quotes: null };
  open('/', () => Response.json({ items: [closed, event, next], hasMore: false }));
  const slides = within(await screen.findByRole('region', { name: 'События в фокусе' }));
  const link = () => slides.getByRole('link', { name: 'Открыть событие' }).getAttribute('href');
  expect(link()).toBe('/events/' + id);
  await actor.click(slides.getByRole('button', { name: 'Следующее событие' }));
  expect(link()).toBe('/events/event-two');
  await actor.click(slides.getByRole('button', { name: 'Следующее событие' }));
  expect(link()).toBe('/events/' + id);
});

test('search results skip the spotlight', async () => {
  open('/?q=snow', () => Response.json({ items: [event], hasMore: false }));
  await screen.findByText(event.question);
  expect(screen.queryByRole('region', { name: 'События в фокусе' })).toBeNull();
});
