// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Countdown, Skeleton } from './MarketFeedback';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('counts down to the deadline and stops without negative values', () => {
  vi.useFakeTimers();
  render(<Countdown closesAt={new Date(Date.now() + 61000).toISOString()}/>);
  const timer = screen.getByRole('timer');
  expect(timer.textContent).toBe('Осталось 1 мин 01 с');
  act(() => vi.advanceTimersByTime(2000));
  expect(timer.textContent).toBe('Осталось 0 мин 59 с');
  act(() => vi.advanceTimersByTime(60000));
  expect(timer.textContent).toBe('Срок истёк');
  expect(vi.getTimerCount()).toBe(0);
});

test('updates the displayed time when the deadline changes and cleans up on unmount', () => {
  vi.useFakeTimers();
  const after = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString();
  const view = render(<Countdown closesAt={after(26)}/>);
  expect(screen.getByText('Осталось 1 д 2 ч')).toBeTruthy();
  view.rerender(<Countdown closesAt={after(1.5)}/>);
  expect(screen.getByText('Осталось 1 ч 30 мин')).toBeTruthy();
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test('exposes loading text without announcing decorative cards', () => {
  render(<Skeleton label="Загружаем события…" layout="feed"/>);
  const status = screen.getByRole('status');
  expect(status.textContent).toBe('Загружаем события…');
  expect(status.querySelectorAll('[aria-hidden=true]')).toHaveLength(3);
});
