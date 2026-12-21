// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PersonalResult } from './PersonalResult';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const buy = { eventId: 'e', kind: 'BUY', shares: '10', outcome: 'NO' };
const sale = { ...buy, kind: 'SELL' };
function show(...pages: unknown[]) {
  const mock = vi.fn();
  for (const page of pages) mock.mockResolvedValueOnce(Response.json(page));
  mock.mockResolvedValueOnce(Response.json({ user: { id: 'me', login: 'test', balance: '1' } }));
  vi.stubGlobal('fetch', mock);
  render(<PersonalResult userId="me" eventId="e" winner="YES"/>);
  fireEvent.click(screen.getByText('Показать мой результат'));
}
test('accounts for both outcomes and partial sales across pages', async () => {
  show({ ownerId: 'me', nextCursor: 'next', items: [
    { eventId: 'e', kind: 'PAYOUT', amount: '10', outcome: 'YES' }, { ...sale, shares: '3' },
  ] }, { ownerId: 'me', nextCursor: null, items: [buy, { ...buy, outcome: 'YES' }] });
  await screen.findByText('Выплата — 10 туг.');
  screen.getByText('Долей без выплаты — 7');
  expect(document.querySelectorAll('.cat-win,.cat-loss')).toHaveLength(2);
});
test('fully sold positions are not losses', async () => {
  show({ ownerId: 'me', nextCursor: null, items: [sale, buy] });
  await screen.findByText(/не было долей/);
  expect(document.querySelector('.cat-loss')).toBeNull();
});
test('does not infer losses from a different owner or missing payout', async () => {
  show({ ownerId: 'other', nextCursor: null, items: [buy] });
  await screen.findByRole('alert');
  expect(document.querySelector('.cat-loss')).toBeNull();
});
test('rejects a winning position without a matching payment', async () => {
  show({ ownerId: 'me', nextCursor: null, items: [{ ...buy, outcome: 'YES' }] });
  await screen.findByRole('alert');
  expect(document.querySelector('.cat-win')).toBeNull();
});
