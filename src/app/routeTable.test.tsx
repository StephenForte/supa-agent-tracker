import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { routes } from './routes';
import { DataProvider } from '../data/hooks';
import { createDemoSources } from '../data/mock/createDemoSources';
import { createClock } from '../domain/clock';

const shellCases = [
  ['/', 'Projects'], ['/needs-me', 'Needs me'], ['/projects', 'Projects'], ['/projects/new', 'New project'],
  ['/projects/prj_offers', 'Offers workspace'], ['/projects/prj_offers?run=run_3', 'Offers workspace'],
  ['/projects/prj_offers/edit', 'Edit project'], ['/agents', 'All agents'],
  ['/settings', 'Account settings'], ['/settings/tokens', 'MCP tokens'], ['/settings/invites', 'Invites'],
  ['/settings/integrations', 'Integration setup'],
  ['/login', 'Log in'], ['/register', 'Register'], ['/verify-email', 'Verify email'],
  ['/forgot-password', 'Forgot password'], ['/reset-password', 'Reset password'], ['/logout', 'Log out'],
  ['/projects/unknown', 'Project not found'], ['/projects/unknown/edit', 'Project not found'], ['/unknown/path', 'Page not found'],
] as const;

const publicCases = [
  ['/public/ada-bot', 'ada-bot'],
  ['/public/ada-bot/agents', 'ada-bot'],
] as const;

describe('route table', () => {
  it('lists the same paths in the same order', () => {
    const layout = routes[2];
    expect(routes.map(route => route.path)).toEqual(['/public/:handle', '/public/:handle/agents', undefined]);
    expect(layout?.children?.map(route => route.path)).toEqual([
      '/', '/needs-me', '/projects', '/projects/new', '/projects/:projectId', '/projects/:projectId/edit',
      '/agents', '/settings', '/settings/tokens', '/settings/invites', '/settings/integrations',
      '/login', '/register', '/verify-email', '/forgot-password', '/reset-password', '/logout', '*',
    ]);
  });

  it.each(shellCases)('%s resolves to %s', async (path, heading) => {
    const sources = createDemoSources({ clock: createClock(Date.parse('2026-10-14T20:00:00Z')) });
    const router = createMemoryRouter(routes, { initialEntries: [path] });
    render(<DataProvider sources={sources}><RouterProvider router={router} /></DataProvider>);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeVisible();
    expect(screen.getByText('Demo — simulated data')).toBeVisible();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
    router.dispose();
  });

  it.each(publicCases)('%s resolves to the public page', async (path, heading) => {
    const sources = createDemoSources({ clock: createClock(Date.parse('2026-10-14T20:00:00Z')) });
    const router = createMemoryRouter(routes, { initialEntries: [path] });
    render(<DataProvider sources={sources}><RouterProvider router={router} /></DataProvider>);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument();
    router.dispose();
  });
});
