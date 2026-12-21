// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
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
  expect((screen.getByRole('button', { name: 'Перейти к подтверждению' }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(screen.getByLabelText('Нет'));
  await user.click(screen.getByRole('button', { name: 'Перейти к подтверждению' }));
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
  open(); await user.click(screen.getByLabelText('Да')); await user.click(screen.getByRole('button', { name: 'Перейти к подтверждению' }));
  await user.click(screen.getByRole('button', { name: 'Подтвердить исход' }));
  await screen.findByText(/Результат действия неизвестен/); cleanup(); open();
  await user.click(screen.getByRole('button', { name: 'Повторить запрос' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(fetcher.mock.calls[1][1].headers['Idempotency-Key']).toBe(fetcher.mock.calls[0][1].headers['Idempotency-Key']);
  expect(fetcher.mock.calls[1][1].body).toBe(fetcher.mock.calls[0][1].body);
});

test('result is unavailable after the deadline and a finalized event has no controls', () => {
  const { rerender } = render(<EventControls event={{ ...event, resultDeadline: '2000-01-01T00:00:00Z' }} userId="owner" onChanged={() => {}} />);
  expect(screen.queryByRole('button', { name: 'Перейти к подтверждению' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Отменить событие' })).toBeTruthy();
  rerender(<EventControls event={{ ...event, status: 'RESOLVED', outcome: 'YES' }} userId="owner" onChanged={() => {}} />);
  expect(screen.queryByText('Управление событием')).toBeNull();
});

test('a session mismatch retains the pending action', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ error: { code: 'SESSION_CHANGED' } }, { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  const onSessionChanged = vi.fn();
  render(<EventControls event={{ ...event, status: 'OPEN' }} userId="owner" onChanged={() => {}} onSessionChanged={onSessionChanged} />);
  const user = userEvent.setup(); await user.click(screen.getByRole('button', { name: 'Закрыть торги' }));
  await user.click(screen.getByRole('button', { name: 'Закрыть торги' }));
  await screen.findByText(/Сессия изменилась/);
  expect(onSessionChanged).toHaveBeenCalled();
  expect(sessionStorage.getItem('roflomarket:event-action:owner:event-1')).toBeTruthy();
  cleanup();
  render(<EventControls event={{ ...event, status: 'OPEN' }} userId="owner" onChanged={() => {}} />);
  await user.click(screen.getByRole('button', { name: 'Отказаться от действия' }));
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem('roflomarket:event-action:owner:event-1')).toBeNull();
  expect(screen.getByRole('button', { name: 'Закрыть торги' })).toBeTruthy();
});

test('a successfully replayed close leaves management available for an already closed event', async () => {
  sessionStorage.setItem('roflomarket:event-action:owner:event-1', JSON.stringify({ action: 'close', key: 'old-key' }));
  const fetcher = vi.fn().mockResolvedValue(success('AWAITING_OUTCOME'));
  vi.stubGlobal('fetch', fetcher);
  render(<EventControls event={event} userId="owner" onChanged={() => {}} />);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Повторить запрос' }));
  expect(await screen.findByLabelText('Да')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Отменить событие' })).toBeTruthy();
});

test('a cancellation rejected for an expired session can be abandoned without resending it', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ error: { code: 'AUTH_REQUIRED' } }, { status: 401 }));
  vi.stubGlobal('fetch', fetcher);
  const user = userEvent.setup();
  render(<EventControls event={event} userId="owner" onChanged={() => {}} />);
  await user.click(screen.getByRole('button', { name: 'Отменить событие' }));
  await user.click(screen.getByRole('button', { name: 'Отменить событие' }));
  await screen.findByText(/Сессия изменилась/);
  await user.click(screen.getByRole('button', { name: 'Отказаться от действия' }));
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Отменить событие' })).toBeTruthy();
});

test('a retried rejected action becomes uncertain before it is sent', async () => {
  sessionStorage.setItem('roflomarket:event-action:owner:event-1', JSON.stringify({ action: 'cancel', key: 'key', rejected: true }));
  const fetcher = vi.fn(() => new Promise<Response>(() => {})); vi.stubGlobal('fetch', fetcher);
  const user = userEvent.setup();
  render(<EventControls event={event} userId="owner" onChanged={() => {}} />);
  await user.click(screen.getByRole('button', { name: 'Повторить действие' }));
  expect(JSON.parse(sessionStorage.getItem('roflomarket:event-action:owner:event-1')!).rejected).toBe(false);
  cleanup();
  render(<EventControls event={event} userId="owner" onChanged={() => {}} />);
  expect(screen.queryByRole('button', { name: 'Отказаться от действия' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Не повторять' })).toBeTruthy();
});

test('a late session rejection updates the remounted view without repeating cancellation', async () => {
  let respond!: (value: Response) => void;
  const fetcher = vi.fn(() => new Promise<Response>(resolve => { respond = resolve; }));
  vi.stubGlobal('fetch', fetcher);
  const open = () => render(<EventControls event={event} userId="owner" onChanged={() => {}} />);
  const user = userEvent.setup(); open();
  await user.click(screen.getByRole('button', { name: 'Отменить событие' }));
  await user.click(screen.getByRole('button', { name: 'Отменить событие' }));
  cleanup(); open();
  expect(screen.getByRole('button', { name: 'Не повторять' })).toBeTruthy();
  await act(async () => { respond(Response.json({ error: { code: 'AUTH_REQUIRED' } }, { status: 401 })); });
  expect(await screen.findByText(/действие отклонено из-за смены сессии/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Отказаться от действия' }));
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem('roflomarket:event-action:owner:event-1')).toBeNull();
  expect(screen.getByRole('button', { name: 'Отменить событие' })).toBeTruthy();
});

test('a late rejection cannot mark a newer in-flight retry as rejected', async () => {
  let rejectOld!: (value: Response) => void;
  const fetcher = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { rejectOld = resolve; }))
    .mockImplementationOnce(() => new Promise<Response>(() => {}));
  vi.stubGlobal('fetch', fetcher);
  const open = () => render(<EventControls event={event} userId="owner" onChanged={() => {}} />);
  const user = userEvent.setup(); open();
  await user.click(screen.getByRole('button', { name: 'Отменить событие' }));
  await user.click(screen.getByRole('button', { name: 'Отменить событие' }));
  cleanup(); open();
  await user.click(screen.getByRole('button', { name: 'Повторить запрос' }));
  await act(async () => { rejectOld(Response.json({ error: { code: 'AUTH_REQUIRED' } }, { status: 401 })); });
  expect(JSON.parse(sessionStorage.getItem('roflomarket:event-action:owner:event-1')!).rejected).toBe(false);
  expect(screen.queryByRole('button', { name: 'Отказаться от действия' })).toBeNull();
});

test('after a lost response and a session rejection the user can stop without retrying or losing the unknown action', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ error: { code: 'AUTH_REQUIRED' } }, { status: 401 }));
  vi.stubGlobal('fetch', fetcher);
  const open = () => render(<EventControls event={event} userId="owner" onChanged={() => {}} />);
  const user = userEvent.setup(); open();
  await user.click(screen.getByRole('button', { name: 'Отменить событие' }));
  await user.click(screen.getByRole('button', { name: 'Отменить событие' }));
  await screen.findByText(/Результат действия неизвестен/);
  await user.click(screen.getByRole('button', { name: 'Повторить запрос' }));
  await screen.findByText(/Сессия изменилась/);
  await user.click(screen.getByRole('button', { name: 'Не повторять' }));
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(sessionStorage.getItem('roflomarket:event-action:owner:event-1')).toBeTruthy();
  cleanup(); open();
  expect(screen.getByText(/другие действия заблокированы до проверки/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Вернуться к проверке' })).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test('a saved confirmation is isolated by account and cannot resolve after expiry', () => {
  sessionStorage.setItem('roflomarket:event-action-draft:owner:event-1:AWAITING_OUTCOME', JSON.stringify({ selection: 'YES', confirm: 'resolve' }));
  const { rerender } = render(<EventControls event={event} userId="another-user" onChanged={() => {}} />);
  expect(screen.queryByText(/Подтвердить исход «Да»/)).toBeNull();
  rerender(<EventControls key="owner" event={{ ...event, resultDeadline: '2000-01-01T00:00:00Z' }} userId="owner" onChanged={() => {}} />);
  expect((screen.getByRole('button', { name: 'Подтвердить исход' }) as HTMLButtonElement).disabled).toBe(true);
});
