import { type ReactNode } from 'react';
import { Navigate, type RouteObject } from 'react-router';
import { SessionGuard } from './SessionGuard';
import { Shell } from './Shell';
import { lazyPage, PageChunk } from './pageChunk';

function loadPublicAgentsPage() {
  return import('../pages/public/PublicAgentsPage').then(module => ({ default: module.PublicAgentsPage }));
}
function loadProjectsPage() {
  return import('../pages/projects/ProjectsPage').then(module => ({ default: module.ProjectsPage }));
}
function loadProjectFormPage() {
  return import('../pages/projects/ProjectFormPage').then(module => ({ default: module.ProjectFormPage }));
}
function loadProjectDetailPage() {
  return import('../pages/project-detail/ProjectDetailPage').then(module => ({ default: module.ProjectDetailPage }));
}
function loadNeedsMePage() {
  return import('../pages/needs-me/NeedsMePage').then(module => ({ default: module.NeedsMePage }));
}
function loadAgentsPage() {
  return import('../pages/agents/AgentsPage').then(module => ({ default: module.AgentsPage }));
}
function loadAuthPage() {
  return import('../pages/auth/AuthPage').then(module => ({ default: module.AuthPage }));
}
function loadSettingsPage() {
  return import('../pages/settings/SettingsPage').then(module => ({ default: module.SettingsPage }));
}
function loadNotFound() {
  return import('./NotFound').then(module => ({ default: module.NotFound }));
}

const PublicAgentsPage = lazyPage(loadPublicAgentsPage);
const ProjectsPage = lazyPage(loadProjectsPage);
const ProjectFormPage = lazyPage(loadProjectFormPage);
const ProjectDetailPage = lazyPage(loadProjectDetailPage);
const NeedsMePage = lazyPage(loadNeedsMePage);
const AgentsPage = lazyPage(loadAgentsPage);
const AuthPage = lazyPage(loadAuthPage);
const SettingsPage = lazyPage(loadSettingsPage);
const NotFound = lazyPage(loadNotFound);

function page(node: ReactNode) {
  return <PageChunk>{node}</PageChunk>;
}

/** D-007 route map, plus the operator's public agents page outside the session. */
export const routes: RouteObject[] = [
  { path: '/public/:handle', element: page(<PublicAgentsPage />) },
  { path: '/public/:handle/agents', element: page(<PublicAgentsPage />) },
  { element: <Shell />, children: [
  { path: '/', element: <Navigate to="/projects" replace /> },
  { path: '/needs-me', element: <SessionGuard>{page(<NeedsMePage />)}</SessionGuard> },
  { path: '/projects', element: <SessionGuard>{page(<ProjectsPage />)}</SessionGuard> },
  { path: '/projects/new', element: <SessionGuard>{page(<ProjectFormPage />)}</SessionGuard> },
  { path: '/projects/:projectId', element: <SessionGuard>{page(<ProjectDetailPage />)}</SessionGuard> },
  { path: '/projects/:projectId/edit', element: <SessionGuard>{page(<ProjectFormPage />)}</SessionGuard> },
  { path: '/agents', element: <SessionGuard>{page(<AgentsPage />)}</SessionGuard> },
  { path: '/settings', element: <SessionGuard>{page(<SettingsPage title="Account settings" />)}</SessionGuard> },
  { path: '/settings/tokens', element: <SessionGuard>{page(<SettingsPage title="MCP tokens" />)}</SessionGuard> },
  { path: '/settings/invites', element: <SessionGuard>{page(<SettingsPage title="Invites" />)}</SessionGuard> },
  { path: '/settings/integrations', element: <SessionGuard>{page(<SettingsPage title="Integration setup" />)}</SessionGuard> },
  { path: '/login', element: page(<AuthPage title="Log in" />) },
  { path: '/register', element: page(<AuthPage title="Register" />) },
  { path: '/verify-email', element: page(<AuthPage title="Verify email" />) },
  { path: '/forgot-password', element: page(<AuthPage title="Forgot password" />) },
  { path: '/reset-password', element: page(<AuthPage title="Reset password" />) },
  { path: '/logout', element: page(<AuthPage title="Log out" />) },
  { path: '*', element: page(<NotFound />) },
  ] },
];
