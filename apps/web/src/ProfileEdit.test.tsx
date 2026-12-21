// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProfileEdit } from './ProfileEdit';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('saves edited fields, clears the change indicator and keeps the editor open', async () => {
  const fetcher = vi.fn(async (_url: string, options: RequestInit) => options.method === 'PUT'
    ? Response.json({ userId: 'user-1', profile: JSON.parse(String(options.body)) })
    : Response.json({ userId: 'user-1', profile: { displayName: 'Полина', bio: '', email: '' } }));
  vi.stubGlobal('fetch', fetcher);
  const actor = userEvent.setup();
  render(<MemoryRouter initialEntries={['/account/edit']}><Routes>
    <Route path="/account/edit" element={<ProfileEdit userId="user-1" onSessionChanged={() => {}} draft={{ current: null }} />} />
    <Route path="/account" element={<p>Открыт аккаунт</p>} />
  </Routes></MemoryRouter>);
  const bio = await screen.findByLabelText('О себе');
  const status = within(screen.getByRole('status'));
  expect(screen.getByText('Напиши пару слов о том, за какими событиями следишь.')).toBeTruthy();
  expect(status.queryByText('Есть несохранённые изменения')).toBeNull();

  await actor.type(bio, 'Читаю книги');
  expect(screen.getByText('Так будет выглядеть твоё описание после сохранения.')).toBeTruthy();
  expect(status.getByText('О себе')).toBeTruthy();

  await actor.clear(bio);
  expect(screen.getByText('Напиши пару слов о том, за какими событиями следишь.')).toBeTruthy();
  expect(status.queryByText('Есть несохранённые изменения')).toBeNull();

  await actor.type(bio, 'Читаю книги');
  await actor.type(screen.getByLabelText('Email'), 'polina@example.com');
  expect(status.getByText('Email')).toBeTruthy();
  const preview = within(screen.getByRole('complementary', { name: 'Предпросмотр профиля' }));
  expect(preview.getByText('Полина')).toBeTruthy();
  expect(preview.getByText('Читаю книги')).toBeTruthy();
  expect(preview.queryByText('polina@example.com')).toBeNull();
  await actor.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(await screen.findByText('Изменения сохранены.')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Редактировать профиль' })).toBeTruthy();
  expect(screen.queryByText('Открыт аккаунт')).toBeNull();
  expect(status.queryByText('Есть несохранённые изменения')).toBeNull();
  expect((screen.getByLabelText('О себе') as HTMLTextAreaElement).value).toBe('Читаю книги');
  expect(JSON.parse(String(fetcher.mock.calls[1][1].body))).toEqual({ displayName: 'Полина', bio: 'Читаю книги', email: 'polina@example.com' });
  await actor.type(bio, ' и статьи');
  expect(screen.queryByText('Изменения сохранены.')).toBeNull();
  expect(status.getByText('О себе')).toBeTruthy();
  await actor.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(await screen.findByText('Изменения сохранены.')).toBeTruthy();
  expect(JSON.parse(String(fetcher.mock.calls[2][1].body)).bio).toBe('Читаю книги и статьи');
});

test('requires a profile name and rejects whitespace before sending a save request', async () => {
  const fetcher = vi.fn(async (_url: string, options: RequestInit) => Response.json({
    userId: 'user-1',
    profile: options.method === 'PUT' ? JSON.parse(String(options.body)) : { displayName: '', bio: '', email: '' },
  }));
  vi.stubGlobal('fetch', fetcher);
  const actor = userEvent.setup();
  render(<MemoryRouter><ProfileEdit userId="user-1" onSessionChanged={() => {}} draft={{ current: null }} /></MemoryRouter>);

  const name = await screen.findByLabelText('Имя');
  const save = screen.getByRole('button', { name: 'Сохранить' });
  await actor.click(save);
  expect(screen.getByRole('alert').textContent).toBe('Укажите имя профиля.');
  expect(document.activeElement).toBe(name);
  expect(fetcher).toHaveBeenCalledTimes(1);

  await actor.type(name, '   ');
  await actor.click(save);
  expect(name.getAttribute('aria-invalid')).toBe('true');
  expect(fetcher).toHaveBeenCalledTimes(1);

  await actor.type(name, 'Никита');
  expect(screen.queryByRole('alert')).toBeNull();
  await actor.click(save);
  expect(await screen.findByText('Изменения сохранены.')).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test('keeps unsaved draft when profile form is remounted after a session check', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ userId: 'user-1', profile: { displayName: 'Полина', bio: '', email: '' } })));
  const draft: { current: { userId: string; profile: { displayName: string; bio: string; email: string } } | null } = { current: null };
  const actor = userEvent.setup();
  const form = () => <MemoryRouter><ProfileEdit userId="user-1" onSessionChanged={() => {}} draft={draft} /></MemoryRouter>;
  const view = render(form());
  await actor.type(await screen.findByLabelText('О себе'), 'Черновик');
  view.unmount();
  render(form());
  expect((await screen.findByLabelText('О себе') as HTMLTextAreaElement).value).toBe('Черновик');
  expect(within(screen.getByRole('status')).getByText('О себе')).toBeTruthy();
});
