// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Events } from './Events';

class Socket {
  static clients: Socket[] = [];
  constructor() { Socket.clients.push(this); }
  onopen?: () => void;
  onmessage?: (message: { data: string }) => void;
  onclose?: () => void;
  close = vi.fn();
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Socket.clients = [];
});

const cancelled = { id: 'abc', question: 'Снег?', resolutionCriteria: 'Прогноз',
  closesAt: '2025-01-01T00:00:00Z', status: 'CANCELLED', quotes: null };

function feed(id: string, numerator: string) {
  const quote = { multiplier: { numerator, denominator: '1' } };
  return Response.json({ items: [{
    ...cancelled, id, question: id, status: 'OPEN', closesAt: '2099-01-01T00:00:00Z',
    quotes: { YES: quote, NO: quote },
  }], hasMore: false });
}

function delayedResponse() {
  let release!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  return { pending, release };
}

test('a trade for a card entering the page during GET triggers one fresh snapshot', async () => {
  vi.stubGlobal('WebSocket', Socket);
  const get = vi.fn(async () => feed('old', '2'));
  vi.stubGlobal('fetch', get);
  render(<MemoryRouter><Events /></MemoryRouter>);
  const socket = Socket.clients[0];
  await act(async () => socket.onopen?.());
  const snapshot = delayedResponse(), fresh = delayedResponse();
  get.mockClear().mockReturnValueOnce(snapshot.pending).mockReturnValueOnce(fresh.pending);
  act(() => socket.onmessage?.({ data: 'status:old' }));
  act(() => socket.onmessage?.({ data: 'incoming' }));
  act(() => socket.onmessage?.({ data: 'incoming' }));
  expect(get).toHaveBeenCalledTimes(1);
  await act(async () => snapshot.release(feed('incoming', '3')));
  expect(get).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Последние известные котировки')).toBeTruthy();
  await act(async () => fresh.release(feed('incoming', '4')));
  expect(screen.getAllByText('×4,00')).toHaveLength(2);
  expect(screen.getByText('Текущие котировки')).toBeTruthy();
});

test('visible quotes become stale before GET finishes and stay stale through queued updates', async () => {
  vi.stubGlobal('WebSocket', Socket);
  const get = vi.fn(async () => feed('abc', '2'));
  vi.stubGlobal('fetch', get);
  render(<MemoryRouter><Events /></MemoryRouter>);
  const socket = Socket.clients[0];
  await act(async () => socket.onopen?.());
  const first = delayedResponse(), second = delayedResponse();
  get.mockClear().mockReturnValueOnce(first.pending).mockReturnValueOnce(second.pending);
  act(() => socket.onmessage?.({ data: 'abc' }));
  expect(screen.getByText('Последние известные котировки')).toBeTruthy();
  expect(screen.queryByText('Текущие котировки')).toBeNull();
  act(() => socket.onmessage?.({ data: 'abc' }));
  await act(async () => first.release(feed('abc', '3')));
  expect(screen.queryByText('Текущие котировки')).toBeNull();
  act(() => socket.onmessage?.({ data: 'unrelated' }));
  await act(async () => second.release(feed('abc', '4')));
  expect(get).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Текущие котировки')).toBeTruthy();
});

test('a newly cancelled event enters an empty finished feed without losing the query', async () => {
  vi.stubGlobal('WebSocket', Socket);
  const query = '?filter=finished&q=snow&sort=late';
  let items: typeof cancelled[] = [];
  const get = vi.fn(async () => Response.json({ items, hasMore: false }));
  vi.stubGlobal('fetch', get);
  render(<MemoryRouter initialEntries={['/' + query]}><Events /></MemoryRouter>);
  const socket = Socket.clients[0];
  await act(async () => socket.onopen?.());
  expect(screen.getByText(/Событий не найдено/)).toBeTruthy();
  get.mockClear();
  items = [cancelled];
  await act(async () => socket.onmessage?.({ data: 'status:abc' }));
  expect(get).toHaveBeenCalledWith('/api/events' + query, expect.anything());
  expect(screen.getByText('Отменено')).toBeTruthy();
});

test('an awaiting detail refreshes only for its own status change', async () => {
  vi.stubGlobal('WebSocket', Socket);
  let status = 'AWAITING_OUTCOME';
  const get = vi.fn(async () => Response.json({ ...cancelled, status }));
  vi.stubGlobal('fetch', get);
  render(<MemoryRouter initialEntries={['/events/abc']}>
    <Routes><Route path="/events/:id" element={<Events />} /></Routes>
  </MemoryRouter>);
  const socket = Socket.clients[0];
  await act(async () => socket.onopen?.());
  expect(screen.getByText('Ожидает результата')).toBeTruthy();
  get.mockClear();
  socket.onmessage?.({ data: 'status:another' });
  expect(get).not.toHaveBeenCalled();
  status = 'CANCELLED';
  await act(async () => socket.onmessage?.({ data: 'status:abc' }));
  expect(screen.getByText('Отменено')).toBeTruthy();
});

test('refreshes visible prices and marks them stale until reconnection and a successful GET', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Socket);
  let multiplier = '2';
  const get = vi.fn(async () => {
    const quote = { multiplier: { numerator: multiplier, denominator: '1' } };
    return new Response(JSON.stringify({ items: [{
      id: 'abc', question: 'Снег?', resolutionCriteria: 'Прогноз', status: 'OPEN',
      closesAt: '2099-01-01T00:00:00Z', quotes: { YES: quote, NO: quote },
    }], hasMore: false }));
  });
  vi.stubGlobal('fetch', get);
  const page = render(<MemoryRouter><Events /></MemoryRouter>);
  const first = Socket.clients[0];
  await act(async () => first.onopen?.());
  expect(screen.getAllByText('×2,00')).toHaveLength(2);
  get.mockClear();
  first.onmessage?.({ data: 'other' });
  expect(get).not.toHaveBeenCalled();
  multiplier = '3';
  await act(async () => first.onmessage?.({ data: 'abc' }));
  expect(screen.getAllByText('×3,00')).toHaveLength(2);
  act(() => first.onclose?.());
  expect(screen.getByText(/Связь потеряна/)).toBeTruthy();
  expect(screen.queryByText('Текущие котировки')).toBeNull();
  act(() => vi.advanceTimersByTime(1000));
  get.mockRejectedValueOnce(new Error('offline'));
  await act(async () => Socket.clients[1].onopen?.());
  expect(screen.getByText('Последние известные котировки')).toBeTruthy();
  multiplier = '4';
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getAllByText('×4,00')).toHaveLength(2);
  expect(screen.getByText('Текущие котировки')).toBeTruthy();
  page.unmount();
  expect(Socket.clients[1].close).toHaveBeenCalledOnce();
});
