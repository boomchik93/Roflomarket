// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProfileEdit } from './ProfileEdit';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('loads profile, saves edited fields, then returns to account', async () => {
  const fetcher = vi.fn(async (_url: string, options: RequestInit) => options.method === 'PUT'
    ? Response.json({ userId: 'user-1', profile: JSON.parse(String(options.body)) })
    : Response.json({ userId: 'user-1', profile: { displayName: 'Полина', bio: '', email: '' } }));
  vi.stubGlobal('fetch', fetcher);
  const actor = userEvent.setup();
  render(<MemoryRouter initialEntries={['/account/edit']}><Routes>
    <Route path="/account/edit" element={<ProfileEdit userId="user-1" onSessionChanged={() => {}} draft={{ current: null }} />} />
    <Route path="/account" element={<p>Профиль сохранён</p>} />
  </Routes></MemoryRouter>);
  await actor.type(await screen.findByLabelText('О себе'), 'Читаю книги');
  await actor.type(screen.getByLabelText('Email'), 'polina@example.com');
  await actor.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(await screen.findByText('Профиль сохранён')).toBeTruthy();
  expect(JSON.parse(String(fetcher.mock.calls[1][1].body))).toEqual({ displayName: 'Полина', bio: 'Читаю книги', email: 'polina@example.com' });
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
});
