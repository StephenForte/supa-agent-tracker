import { type ReactNode } from 'react';
import { Navigate, type RouteObject } from 'react-router';
import { pageSpecs } from './pageLoaders';
import { PageFrame, type PageSpec } from './pageChunk';
import { SessionGuard } from './SessionGuard';
import { Shell } from './Shell';

function page<P extends object>(spec: PageSpec<P>, pageProps?: P): ReactNode {
  return <PageFrame spec={spec} pageProps={pageProps} />;
}

/** D-007 route map, plus the operator's public agents page outside the session. */
export const routes: RouteObject[] = [
  { path: '/public/:handle', element: page(pageSpecs.publicAgents) },
  { path: '/public/:handle/agents', element: page(pageSpecs.publicAgents) },
  { element: <Shell />, children: [
  { path: '/', element: <Navigate to="/projects" replace /> },
  { path: '/needs-me', element: <SessionGuard>{page(pageSpecs.needsMe)}</SessionGuard> },
  { path: '/projects', element: <SessionGuard>{page(pageSpecs.projects)}</SessionGuard> },
  { path: '/projects/new', element: <SessionGuard>{page(pageSpecs.projectForm)}</SessionGuard> },
  { path: '/projects/:projectId', element: <SessionGuard>{page(pageSpecs.projectDetail)}</SessionGuard> },
  { path: '/projects/:projectId/edit', element: <SessionGuard>{page(pageSpecs.projectForm)}</SessionGuard> },
  { path: '/agents', element: <SessionGuard>{page(pageSpecs.agents)}</SessionGuard> },
  { path: '/settings', element: <SessionGuard>{page(pageSpecs.settings, { title: 'Account settings' })}</SessionGuard> },
  { path: '/settings/tokens', element: <SessionGuard>{page(pageSpecs.settings, { title: 'MCP tokens' })}</SessionGuard> },
  { path: '/settings/invites', element: <SessionGuard>{page(pageSpecs.settings, { title: 'Invites' })}</SessionGuard> },
  { path: '/settings/integrations', element: <SessionGuard>{page(pageSpecs.settings, { title: 'Integration setup' })}</SessionGuard> },
  { path: '/login', element: page(pageSpecs.auth, { title: 'Log in' }) },
  { path: '/register', element: page(pageSpecs.auth, { title: 'Register' }) },
  { path: '/verify-email', element: page(pageSpecs.auth, { title: 'Verify email' }) },
  { path: '/forgot-password', element: page(pageSpecs.auth, { title: 'Forgot password' }) },
  { path: '/reset-password', element: page(pageSpecs.auth, { title: 'Reset password' }) },
  { path: '/logout', element: page(pageSpecs.auth, { title: 'Log out' }) },
  { path: '*', element: page(pageSpecs.notFound) },
  ] },
];
