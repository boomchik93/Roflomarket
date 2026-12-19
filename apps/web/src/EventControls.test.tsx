// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EventControls } from './EventControls';
import type { MarketEvent } from './Events';

const event: MarketEvent = { id: 'event-1', creatorId: 'owner', question: 'Будет ли снег?',
  resolutionCriteria: 'По данным станции', closesAt: '2026-01-01T10:00:00Z', closedAt: '2026-01-01T10:00:00Z',
  resultDeadline: '2099-01-04T10:00:00Z', status: 'AWAITING_OUTCOME', outcome: null, quotes: null };
afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); });
const success = (status: string, outcome: string | null = null) => Response.json({ id: event.id, creatorId: 'owner', status, outcome });

test('outcome requires selection and explicit confirmation', async () => {
  const fetcher = vi.fn().mockResolvedValue(success('RESOLVED', 'NO'));
  vi.stubGlobal('fetch', fetcher); const onChanged = vi.fn();
  render(<EventControls event={event} userId="owner" onChanged={onChanged} />);
  const user = userEvent.setup();
  expect((screen.getByRole('button', { name: 'Выбрать исход' }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(screen.getByLabelText('Нет'));
  await user.click(screen.getByRole('button', { name: 'Выбрать исход' }));
  expect(fetcher).not.toHaveBeenCalled();
  expect(screen.getByText(/Подтвердить исход «Нет»/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Подтвердить исход' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(fetcher.mock.calls[0][0]).toBe('/api/events/event-1/resolve');
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ outcome: 'NO' });
  expect(fetcher.mock.calls[0][1].headers['X-Expected-User-Id']).toBe('owner');
});

test('cancellation asks for confirmation before contacting server', async () => {
  const fetcher = vi.fn().mockResolvedValue(success('CANCELLED')); vi.stubGlobal('fetch', fetcher);
  render(<EventControls event={event} userId="owner" onChanged={() => {}} />);
  const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Отменить событие' }));
  expect(fetcher).not.toHaveBeenCalled();
  expect(screen.getByText(/Участникам вернут средства/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Отменить событие' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  expect(fetcher.mock.calls[0][0]).toBe('/api/events/event-1/cancel');
});

test('a lost response is retried with same action, outcome and key after reload', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(success('RESOLVED', 'YES'));
  vi.stubGlobal('fetch', fetcher); const user = userEvent.setup();
  const open = () => render(<EventControls event={event} userId="owner" onChanged={() => {}} />);
  open(); await user.click(screen.getByLabelText('Да')); await user.click(screen.getByRole('button', { name: 'Выбрать исход' }));
  await user.click(screen.getByRole('button', { name: 'Подтвердить исход' }));
  await screen.findByText(/Результат действия неизвестен/); cleanup(); open();
  await user.click(screen.getByRole('button', { name: 'Проверить действие' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(fetcher.mock.calls[1][1].headers['Idempotency-Key']).toBe(fetcher.mock.calls[0][1].headers['Idempotency-Key']);
  expect(fetcher.mock.calls[1][1].body).toBe(fetcher.mock.calls[0][1].body);
});

test('result is unavailable after the deadline and a finalized event has no controls', () => {
  const { rerender } = render(<EventControls event={{ ...event, resultDeadline: '2000-01-01T00:00:00Z' }} userId="owner" onChanged={() => {}} />);
  expect(screen.queryByRole('button', { name: 'Выбрать исход' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Отменить событие' })).toBeTruthy();
  rerender(<EventControls event={{ ...event, status: 'RESOLVED', outcome: 'YES' }} userId="owner" onChanged={() => {}} />);
  expect(screen.queryByText('Управление событием')).toBeNull();
});

test('a session mismatch retains the pending action', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: { code: 'SESSION_CHANGED' } }, { status: 409 })));
  const onSessionChanged = vi.fn();
  render(<EventControls event={{ ...event, status: 'OPEN' }} userId="owner" onChanged={() => {}} onSessionChanged={onSessionChanged} />);
  const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Закрыть торги' }));
  await user.click(screen.getByRole('button', { name: 'Закрыть торги' }));
  await screen.findByText(/Сессия изменилась/);
  expect(onSessionChanged).toHaveBeenCalled();
  expect(sessionStorage.getItem('roflomarket:event-action:owner:event-1')).toBeTruthy();
});

test('a saved confirmation is isolated by account and cannot resolve after expiry', () => {
  sessionStorage.setItem('roflomarket:event-action-draft:owner:event-1:AWAITING_OUTCOME', JSON.stringify({ selection: 'YES', confirm: 'resolve' }));
  const { rerender } = render(<EventControls event={event} userId="another-user" onChanged={() => {}} />);
  expect(screen.queryByText(/Подтвердить исход «Да»/)).toBeNull();
  rerender(<EventControls key="owner" event={{ ...event, resultDeadline: '2000-01-01T00:00:00Z' }} userId="owner" onChanged={() => {}} />);
  expect((screen.getByRole('button', { name: 'Подтвердить исход' }) as HTMLButtonElement).disabled).toBe(true);
});
