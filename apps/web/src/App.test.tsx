import { test, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { App } from './App';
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
