import { afterEach, expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { EventCard, EventView, fetchEvents, type MarketEvent } from './Events';

import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';

const render = (element: ReactElement) => renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);
const quote = { unitPrice: { numerator: '500', denominator: '1000' },
  multiplier: { numerator: '1000', denominator: '500' } };
const event: MarketEvent = { id: 'abc', question: 'Будет ли снег?', resolutionCriteria: 'По данным метеостанции',
  closesAt: '2030-10-10T12:00:00Z', closedAt: null, status: 'OPEN', outcome: null,
  quotes: { YES: quote, NO: quote } };

test('feed links preserve the search and preselect an outcome', () => {
  const html = render(<EventCard event={event} search="?q=snow" />);
  expect(html).toContain(event.question);
  expect(html).toContain(event.closesAt);
  expect(html).toContain('/events/abc?q=snow&amp;outcome=NO');
  expect(html).toContain('×2,00');
  const detail = render(<EventCard event={event} detail search="?outcome=YES" />);
  expect(detail).toContain('aria-current="true"');
  expect(detail).toContain(event.resolutionCriteria);
  expect(detail).toContain('Итоговый коэффициент');
});

test('closed events show the result without active quotes', () => {
  for (const status of ['RESOLVED','CANCELLED','AWAITING_OUTCOME'] as const) {
    const html = render(<EventCard detail event={{ ...event, status, quotes: null, outcome: status === 'RESOLVED' ? 'NO' : null }} />);
    expect(html).not.toContain('×2,00');
    expect(html).toContain(status === 'RESOLVED' ? 'Итог — Нет' : 'Торги закрыты');
  }
});

test('loading, empty, missing and retry states are distinct', () => {
  const props = { search: '', retry: vi.fn() };
  expect(render(<EventView {...props} state="loading" />)).toContain('Загружаем');
  expect(render(<EventView {...props} state={{ items: [], hasMore: false }} />)).toContain('не найдено');
  expect(render(<EventView {...props} state="missing" />)).toContain('Событие не найдено');
  expect(render(<EventView {...props} state="error" />)).toContain('Повторить');
});

afterEach(() => { vi.unstubAllGlobals(); });
test('missing detail, bad responses and successful reads', async () => {
  const signal = new AbortController().signal;
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response(null, {status:404}))
    .mockResolvedValueOnce(new Response(null, {status:503}))
    .mockResolvedValueOnce(Response.json({items:[{}], hasMore:false}))
    .mockResolvedValueOnce(Response.json(event)));
  expect(await fetchEvents('/events/abc', signal)).toBe('missing');
  expect(await fetchEvents('/events', signal)).toBe('error');
  expect(await fetchEvents('/events', signal)).toBe('error');
  expect(await fetchEvents('/events/abc', signal)).toEqual(event);
});
