import { beginPageImport, type PageSpec } from './pageChunk';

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

export const pageSpecs = {
  publicAgents: { key: 'publicAgents', load: loadPublicAgentsPage },
  projects: { key: 'projects', load: loadProjectsPage },
  projectForm: { key: 'projectForm', load: loadProjectFormPage },
  projectDetail: { key: 'projectDetail', load: loadProjectDetailPage },
  needsMe: { key: 'needsMe', load: loadNeedsMePage },
  agents: { key: 'agents', load: loadAgentsPage },
  auth: { key: 'auth', load: loadAuthPage },
  settings: { key: 'settings', load: loadSettingsPage },
  notFound: { key: 'notFound', load: loadNotFound },
};

export type PageKey = keyof typeof pageSpecs;

/** Which page chunk the route table would render. `/` redirects and has no page chunk. */
export function matchedPageKey(pathname: string): PageKey | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'public' && parts[1] && (parts.length === 2 || (parts.length === 3 && parts[2] === 'agents'))) return 'publicAgents';
  if (parts.length === 0) return null;
  if (parts[0] === 'needs-me' && parts.length === 1) return 'needsMe';
  if (parts[0] === 'projects' && parts.length === 1) return 'projects';
  if (parts[0] === 'projects' && parts[1] === 'new' && parts.length === 2) return 'projectForm';
  if (parts[0] === 'projects' && parts[1] && parts.length === 2) return 'projectDetail';
  if (parts[0] === 'projects' && parts[1] && parts[2] === 'edit' && parts.length === 3) return 'projectForm';
  if (parts[0] === 'agents' && parts.length === 1) return 'agents';
  if (parts[0] === 'settings' && (parts.length === 1 || (parts.length === 2 && ['tokens', 'invites', 'integrations'].includes(parts[1] ?? '')))) return 'settings';
  const authPaths = ['login', 'register', 'verify-email', 'forgot-password', 'reset-password', 'logout'];
  if (parts.length === 1 && authPaths.includes(parts[0] ?? '')) return 'auth';
  return 'notFound';
}

/** Request the matched page chunk now, in parallel with session and data setup. */
export function preloadMatchedPage(pathname = window.location.pathname): void {
  const key = matchedPageKey(pathname);
  if (key) beginPageImport(pageSpecs[key] as PageSpec);
}

if (typeof window !== 'undefined') preloadMatchedPage();
