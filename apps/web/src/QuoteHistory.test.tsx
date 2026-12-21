// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QuoteHistory } from './QuoteHistory';
import type { MarketEvent } from './Events';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

function snapshot(yes: string, no: string): MarketEvent {
  const quote = (numerator: string) => ({
    multiplier: { numerator, denominator: '100' },
    unitPrice: { numerator: '100', denominator: numerator },
  });
  return {
    id: 'event', question: 'Прогноз?', resolutionCriteria: 'Проверка',
    closesAt: '2099-12-10T12:00:00Z', closedAt: null, status: 'OPEN', outcome: null,
    quotes: { YES: quote(yes), NO: quote(no) },
  };
}

test('records observed prices, switches outcomes and restores the line on reload', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
  const first = snapshot('200', '200');
  const view = render(<QuoteHistory event={first} initialSide="YES" stale={false}/>);
  expect(screen.getByRole('img', { name: /наблюдений: 1/ })).toBeTruthy();
  expect(view.container.querySelector('.history-line')).toBeNull();
  vi.setSystemTime(new Date('2026-12-20T12:01:00Z'));
  const next = snapshot('183', '220');
  view.rerender(<QuoteHistory event={next} initialSide="YES" stale={false}/>);
  expect(screen.getByRole('img', { name: /наблюдений: 2/ })).toBeTruthy();
  expect(view.container.querySelector('.history-line')?.getAttribute('d')).toMatch(/M.*L/);
  fireEvent.click(screen.getByRole('button', { name: 'График Нет' }));
  expect(screen.getByText('2,20×')).toBeTruthy();
  view.unmount();
  render(<QuoteHistory event={next} initialSide="NO" stale={true}/>);
  expect(screen.getByRole('img', { name: /наблюдений: 2/ })).toBeTruthy();
  expect(screen.getByText('Последние данные')).toBeTruthy();
});
