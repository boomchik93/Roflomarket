// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { CreateEvent } from './CreateEvent';
import { App } from './App';

vi.mock('./quoteStream', () => ({ watchQuotes: () => () => {} }));

function Destination() { const { id } = useParams(); return <p>Создано: {id}</p>; }
function open(userId = 'user-a') {
  render(<MemoryRouter initialEntries={['/events/new']}><Routes>
    <Route path="/events/new" element={<CreateEvent userId={userId} onSessionChanged={() => {}} />} />
    <Route path="/events/:id" element={<Destination />} />
  </Routes></MemoryRouter>);
}
afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); });
async function fill() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Вопрос события'), '  Будет снег?  ');
  await user.type(screen.getByLabelText('Условие определения результата'), '  По данным станции  ');
  await user.type(screen.getByLabelText('Дата и время окончания торгов'), '2099-01-01T12:30');
  return user;
}
test('validates required fields and rejects a past date', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  const user = userEvent.setup(); open();
  await user.click(screen.getByRole('button', { name: 'Создать событие' }));
  expect(screen.getAllByRole('alert')).toHaveLength(3);
  expect(document.activeElement).toBe(screen.getByLabelText('Вопрос события'));
  await user.type(screen.getByLabelText('Вопрос события'), 'Тест?');
  await user.type(screen.getByLabelText('Условие определения результата'), 'По данным');
  await user.type(screen.getByLabelText('Дата и время окончания торгов'), '2000-01-01T12:30');
  await user.click(screen.getByRole('button', { name: 'Создать событие' }));
  expect(screen.getByRole('alert').textContent).toContain('в будущем');
  expect(document.activeElement).toBe(screen.getByLabelText('Дата и время окончания торгов'));
  expect(fetcher).not.toHaveBeenCalled();
});
test('preview reflects the draft and its time without making a network request', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  open();
  const user = await fill();
  const preview = within(screen.getByRole('complementary', { name: /Предпросмотр/ }));
  const toggle = preview.getByRole('button', { name: /Предпросмотр/ });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await user.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(preview.getByRole('heading', { name: 'Будет снег?' })).toBeTruthy();
  const quotes = within(preview.getByRole('group', { name: 'Стартовые коэффициенты' }));
  expect(quotes.getAllByText('×2,00')).toHaveLength(2);
  expect(preview.getByText('По данным станции')).toBeTruthy();
  expect(preview.getByText(/12:30/).getAttribute('datetime')).toBe(new Date('2099-01-01T12:30').toISOString());
  expect(fetcher).not.toHaveBeenCalled();
});
test('sends trimmed text and UTC with account and idempotency key', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ id: 'event-1', creatorId: 'user-a' }, { status: 201 }));
  vi.stubGlobal('fetch', fetcher); open(); const user = await fill();
  await user.click(screen.getByRole('button', { name: 'Создать событие' }));
  expect(await screen.findByText('Создано: event-1')).toBeTruthy();
  const [path, options] = fetcher.mock.calls[0];
  expect(path).toBe('/api/events');
  expect(options.headers['X-Expected-User-Id']).toBe('user-a');
  expect(options.headers['Idempotency-Key']).toBeTruthy();
  expect(JSON.parse(options.body)).toEqual({ question: 'Будет снег?', resolutionCriteria: 'По данным станции', closesAt: new Date('2099-01-01T12:30').toISOString() });
});
test('lost response survives reload and retries the same request and key', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json({ id: 'same', creatorId: 'user-a' }, { status: 201 }));
  vi.stubGlobal('fetch', fetcher); open(); const user = await fill();
  await user.click(screen.getByRole('button', { name: 'Создать событие' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Не удалось узнать');
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  cleanup(); open();
  await user.click(screen.getByRole('button', { name: 'Проверить создание' }));
  expect(await screen.findByText('Создано: same')).toBeTruthy();
  expect(fetcher.mock.calls[1][1].body).toBe(fetcher.mock.calls[0][1].body);
  expect(fetcher.mock.calls[1][1].headers['Idempotency-Key']).toBe(fetcher.mock.calls[0][1].headers['Idempotency-Key']);
});
test('pending attempts are isolated by account', () => {
  sessionStorage.setItem('roflomarket:create-event:user-a', JSON.stringify({ key: 'key', event: { question: 'Личное', resolutionCriteria: 'По данным', closesAt: '2099-01-01T00:00:00Z' } }));
  open('user-b');
  expect(screen.queryByText('Личное')).toBeNull();
  expect(screen.getByRole('button', { name: 'Создать событие' })).toBeTruthy();
});
test('returning to the window preserves all fields after a session recheck', async () => {
  let finishCheck!: (response: Response) => void;
  const secondCheck = new Promise<Response>(resolve => { finishCheck = resolve; });
  const account = { id: 'user-a', login: 'user_a123', balance: '1000' };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ user: account })).mockReturnValueOnce(secondCheck);
  vi.stubGlobal('fetch', fetcher);
  render(<MemoryRouter initialEntries={['/events/new']}><App /></MemoryRouter>);
  const question = await screen.findByLabelText('Вопрос события');
  await fill();
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(screen.getByLabelText('Вопрос события')).toBe(question);
  await act(async () => { finishCheck(Response.json({ user: account })); });
  expect((await screen.findByLabelText('Вопрос события') as HTMLTextAreaElement).value).toBe('  Будет снег?  ');
  expect((screen.getByLabelText('Условие определения результата') as HTMLTextAreaElement).value).toBe('  По данным станции  ');
  expect((screen.getByLabelText('Дата и время окончания торгов') as HTMLInputElement).value).toBe('01.01.2099 12:30');
});
test('drafts are isolated by account and removed after successful creation', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ id: 'event-1', creatorId: 'user-a' }, { status: 201 })));
  open('user-a');
  const user = await fill();
  cleanup();
  open('user-b');
  expect((screen.getByLabelText('Вопрос события') as HTMLTextAreaElement).value).toBe('');
  cleanup();
  open('user-a');
  expect((screen.getByLabelText('Вопрос события') as HTMLTextAreaElement).value).toBe('  Будет снег?  ');
  await user.click(screen.getByRole('button', { name: 'Создать событие' }));
  await screen.findByText('Создано: event-1');
  expect(sessionStorage.getItem('roflomarket:create-event-draft:user-a')).toBeNull();
});
test('a session mismatch keeps the pending request for the original account', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ error: { code: 'SESSION_CHANGED' } }, { status: 409 }));
  const onSessionChanged = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  render(<MemoryRouter><CreateEvent userId="user-a" onSessionChanged={onSessionChanged} /></MemoryRouter>);
  const user = await fill();
  await user.click(screen.getByRole('button', { name: 'Создать событие' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Сессия изменилась');
  expect(onSessionChanged).toHaveBeenCalled();
  expect(sessionStorage.getItem('roflomarket:create-event:user-a')).toBeTruthy();
});
test('a late successful response after leaving keeps the attempt for safe recovery', async () => {
  let resolve!: (response: Response) => void;
  const fetcher = vi.fn(() => new Promise<Response>(done => { resolve = done; }));
  vi.stubGlobal('fetch', fetcher); open(); const user = await fill();
  await user.click(screen.getByRole('button', { name: 'Создать событие' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  cleanup();
  resolve(Response.json({ id: 'old-event', creatorId: 'user-a' }, { status: 201 }));
  await Promise.resolve();
  open();
  expect(screen.getByRole('button', { name: 'Проверить создание' })).toBeTruthy();
});

test('picks a leap day, rejects impossible times and clears the deadline', async () => {
  open();
  const user = userEvent.setup();
  const field = screen.getByLabelText<HTMLInputElement>('Дата и время окончания торгов');
  await user.type(field, '31.01.2096 14:30');
  await user.click(screen.getByLabelText('Календарь'));
  await user.click(screen.getByLabelText('Следующий месяц'));
  await user.click(screen.getByLabelText(/29 февраля 2096/));
  await user.type(screen.getByLabelText('Часы'), '24');
  await user.click(screen.getByText('Готово'));
  expect(screen.getByRole('alert')).toBeTruthy();
  await user.type(screen.getByLabelText('Часы'), '09');
  await user.click(screen.getByText('Готово'));
  expect(field.value).toBe('29.02.2096 09:30');
  await user.click(field);
  await user.click(screen.getByText('Завтра'));
  await user.keyboard('{Escape}');
  expect(field.value).toBe('29.02.2096 09:30');
  await user.click(field);
  await user.click(screen.getByText('Очистить'));
  expect(field.value).toBe('');
});

test('combines mouse selection, keyboard navigation and manual time entry', async () => {
  open();
  const user = userEvent.setup();
  await user.click(screen.getByLabelText('Календарь'));
  await user.click(screen.getByLabelText('Часы'));
  expect(screen.getAllByRole('option')).toHaveLength(24);
  await user.click(screen.getByRole('option', { name: '23' }));
  await user.click(screen.getByLabelText('Минуты'));
  expect(screen.getAllByRole('option')).toHaveLength(60);
  await user.click(screen.getByRole('option', { name: '59' }));
  await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
  expect(screen.getByDisplayValue('00')).toBeTruthy();
  await user.click(screen.getByLabelText('Минуты'));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox')).toBeNull();
  await user.type(screen.getByLabelText('Минуты'), '37');
  await user.click(screen.getByText('Готово'));
  expect(screen.getByLabelText<HTMLInputElement>('Дата и время окончания торгов').value).toMatch(/ 23:37$/);
});

test('calendar focuses the selected day and uses one tab stop across month boundaries', async () => {
  open();
  const user = userEvent.setup();
  const field = screen.getByLabelText<HTMLInputElement>('Дата и время окончания торгов');
  await user.type(field, '31.01.2096 14:30');
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(screen.getByLabelText(/31 января 2096/));
  expect(document.querySelectorAll('.calendar-grid button[tabindex="0"]')).toHaveLength(1);
  await user.keyboard('{ArrowRight}');
  expect(document.activeElement).toBe(screen.getByLabelText(/^1 февраля 2096/));
  await user.keyboard('{ArrowDown}{Enter}');
  expect(screen.getByLabelText(/^8 февраля 2096/).getAttribute('aria-pressed')).toBe('true');
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('31.01.2096 14:30');
});
