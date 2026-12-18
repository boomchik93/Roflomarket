import { test, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { App } from './App';
import { HistoryItem } from './OperationHistory';

test('history explains payouts and refunds without a trade', () => {
  const item = { id: '1', eventId: '2', question: 'Будет ли снег?', amount: '225',
    createdAt: '2030-01-01T10:00:00Z', shares: null };
  const payout = renderToStaticMarkup(<HistoryItem operation={{ ...item, kind: 'PAYOUT', outcome: 'NO' }} />);
  expect(payout).toContain('Выплата за выигрыш');
  expect(payout).toContain('Победивший исход — НЕТ');
  expect(payout).toContain(item.question);
  const refund = renderToStaticMarkup(<HistoryItem operation={{ ...item, kind: 'REFUND', outcome: null }} />);
  expect(refund).toContain('Возврат при отмене события');
  expect(refund).toContain(item.question);
  expect(refund).not.toContain('Победивший исход');
});
import { PendingResultsView } from './PendingResults';

test('renders application placeholder', () => {
  expect(renderToStaticMarkup(<App />)).toContain('Roflomarket');
});

test('pending results prompt only shows events needing an outcome', () => {
  expect(renderToStaticMarkup(<PendingResultsView view={{ kind: 'guest' }} />)).toBe('');
  expect(renderToStaticMarkup(<PendingResultsView view={{ kind: 'ready', items: [] }} />)).toBe('');
  const html = renderToStaticMarkup(<PendingResultsView view={{ kind: 'ready', items: [
    { id: 'one', question: 'Будет ли снег?', resultDeadline: '2030-01-01T10:00:00Z' },
  ] }} />);
  expect(html).toContain('Нужно указать результат');
  expect(html).toContain('Будет ли снег?');
  expect(renderToStaticMarkup(<PendingResultsView view={{ kind: 'error' }} />)).toContain('Не удалось проверить');
});
