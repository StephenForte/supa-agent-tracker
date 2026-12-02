import type { ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DataProvider } from '../data/hooks';
import { createDemoSources } from '../data/mock/createDemoSources';
import { createClock } from '../domain/clock';

const { gates } = vi.hoisted(() => {
  function gate<T>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve: (value: T) => resolve(value) };
  }
  return {
    gates: {
      projects: gate<{ ProjectsPage: () => ReactElement }>(),
      auth: gate<{ AuthPage: (props: { title: string }) => ReactElement }>(),
      publicAgents: gate<{ PublicAgentsPage: () => ReactElement }>(),
    },
  };
});

vi.mock('../pages/projects/ProjectsPage', () => gates.projects.promise);
vi.mock('../pages/auth/AuthPage', () => gates.auth.promise);
vi.mock('../pages/public/PublicAgentsPage', () => gates.publicAgents.promise);

import { routes } from './routes';

function renderAt(path: string) {
  const sources = createDemoSources({ clock: createClock(Date.parse('2026-10-14T20:00:00Z')) });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<DataProvider sources={sources}><RouterProvider router={router} /></DataProvider>);
  return router;
}

function expectLoadingStatus() {
  expect(screen.getByText('Loading page…')).toHaveAttribute('role', 'status');
}

describe('route chunk loading', () => {
  it('shows a loading status inside the shell and then the page', async () => {
    const router = renderAt('/projects');
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
    expectLoadingStatus();
    expect(screen.queryByRole('heading', { level: 1, name: 'Projects' })).not.toBeInTheDocument();
    gates.projects.resolve({ ProjectsPage: () => <h1>Projects</h1> });
    expect(await screen.findByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
    expect(screen.queryByText('Loading page…')).not.toBeInTheDocument();
    router.dispose();
  });

  it('shows a loading status and then the login page', async () => {
    const router = renderAt('/login');
    expectLoadingStatus();
    gates.auth.resolve({ AuthPage: ({ title }) => <h1>{title}</h1> });
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    router.dispose();
  });

  it('shows a loading status and then the public page', async () => {
    const router = renderAt('/public/ada-bot');
    expectLoadingStatus();
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument();
    gates.publicAgents.resolve({ PublicAgentsPage: () => <h1>ada-bot</h1> });
    expect(await screen.findByRole('heading', { level: 1, name: 'ada-bot' })).toBeVisible();
    router.dispose();
  });
});
