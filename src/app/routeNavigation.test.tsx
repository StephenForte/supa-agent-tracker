import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { DataProvider } from '../data/hooks';
import { createDemoSources } from '../data/mock/createDemoSources';
import { createClock } from '../domain/clock';
import { routes } from './routes';

describe('in-app page navigation', () => {
  it('keeps the next auth screen on screen once its shared chunk is loaded', async () => {
    const sources = createDemoSources({ clock: createClock(Date.parse('2026-10-14T20:00:00Z')) });
    const router = createMemoryRouter(routes, { initialEntries: ['/login'] });
    render(<DataProvider sources={sources}><RouterProvider router={router} /></DataProvider>);
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    await act(async () => { await router.navigate('/register'); });
    expect(screen.getByRole('heading', { level: 1, name: 'Register' })).toBeVisible();
    expect(screen.queryByText('Loading page…')).not.toBeInTheDocument();
    router.dispose();
  });
});