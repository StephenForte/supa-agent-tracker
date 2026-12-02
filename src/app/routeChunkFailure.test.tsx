import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataProvider } from '../data/hooks';
import { createDemoSources } from '../data/mock/createDemoSources';
import { createClock } from '../domain/clock';
import { pageChunk } from './pageChunk';

vi.mock('../pages/projects/ProjectsPage', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

import { routes } from './routes';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe('rejected page import', () => {
  it('shows a reload prompt inside the shell and reloads only once', async () => {
    const reload = vi.spyOn(pageChunk, 'reload').mockImplementation(() => {});
    const sources = createDemoSources({ clock: createClock(Date.parse('2026-10-14T20:00:00Z')) });
    const first = createMemoryRouter(routes, { initialEntries: ['/projects'] });
    render(<DataProvider sources={sources}><RouterProvider router={first} /></DataProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent('This page failed to load. Reload to continue.');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeVisible();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
    expect(reload).toHaveBeenCalledTimes(1);
    first.dispose();

    cleanup();
    const second = createMemoryRouter(routes, { initialEntries: ['/projects'] });
    render(<DataProvider sources={sources}><RouterProvider router={second} /></DataProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent('This page failed to load. Reload to continue.');
    expect(reload).toHaveBeenCalledTimes(1);
    second.dispose();
  });
});
