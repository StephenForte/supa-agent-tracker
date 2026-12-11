import type { TrackerDataSource, BrowserAuth } from '../contracts.js';
import type { Account, McpToken, NextStep, Project, ProjectNextSteps, PublicProfile, Run, TokenIssueResult } from '../../domain/types.js';
import type { BoardEntry, BoardPage, BoardSummary } from '../../domain/types.js';
import { emptyPublicProfile } from '../../domain/public/profile.js';
import { actionFields, HttpError, nullable, pages, segment, write, type HttpClient } from './client.js';
import { createListCache } from './incremental.js';
import { projectReader } from './projectReader.js';
import { createObservable, type Visibility } from './observable.js';
export function createHttpTracker(client: HttpClient, visibility?: Visibility, onSessionChange: () => void = () => {}): TrackerDataSource {
  const observable = createObservable(visibility);
  const lists = createListCache(client, observable.clearPolled);
  client.onUnauthorized(path => {
    lists.reset();
    observable.invalidate('session');
    // Refresh after the original 401 without emitting a second expiry signal
    // or recursively retrying a failed session endpoint.
    if (path !== '/api/auth/get-session') void getSession(false).catch(() => {});
  });
  const readSteps = projectReader<ProjectNextSteps>(client, '/api/next-steps', 'next-steps');
  const stepProjects = new Map<string, string>();
  async function mutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = await operation();
    if (result && typeof result === 'object' && 'status' in result && (result.status === 'saved' || result.status === 'created' || result.status === 'conflict')) observable.changed();
    return result;
  }
  async function issue(path: string, body: unknown): Promise<TokenIssueResult> {
    try {
      const result = await client.request<{ token: McpToken; plaintext: string | null }>(path, 'POST', body);
      observable.changed();
      return result.plaintext === null ? { status: 'invalid', message: 'This token was already issued. Create or rotate a token to reveal a new value.' } : { status: 'created', ...result, plaintext: result.plaintext };
    } catch (error) {
      if (error instanceof HttpError) {
        if (error.status === 404) return { status: 'not_found' };
        if (error.status === 400) return { status: 'invalid', message: error.message };
        if (error.status === 409 && error.current !== undefined) { observable.changed(); return { status: 'conflict', current: error.current as McpToken }; }
      }
      throw error;
    }
  }
  function withAccount(value: Omit<Account, 'demo'>): Account {
    const profile = value.publicProfile;
    const publicProfile: PublicProfile = profile ? {
      name: profile.name ?? null, bio: profile.bio ?? null, github: profile.github ?? null, x: profile.x ?? null,
      linkedin: profile.linkedin ?? null, timezone: profile.timezone || 'UTC', avatarUpdatedAt: profile.avatarUpdatedAt ?? null,
    } : emptyPublicProfile();
    return { ...value, demo: false, publicProfile };
  }
  function accountFailure(error: unknown): { status: 'invalid'; message: string } | { status: 'conflict'; message: string } | null {
    if (error instanceof HttpError && error.status === 400) return { status: 'invalid', message: error.message };
    if (error instanceof HttpError && error.status === 409) return { status: 'conflict', message: error.message };
    if (error instanceof HttpError && (error.status === 413 || error.status === 415)) return { status: 'invalid', message: error.message };
    return null;
  }
  function getSession(notifyUnauthorized = true) {
    return observable.read('session', async () => {
      const generation = lists.generation();
      const result = await client.request<{ user: { id: string; name: string; email: string; emailVerified: boolean } } | null>('/api/auth/get-session', 'GET', undefined, notifyUnauthorized);
      if (generation === lists.generation()) lists.identify(result?.user.id ?? null);
      return result ? { ...result.user, demo: false } : null;
    }, false);
  }
  const auth: BrowserAuth = {
    getSession,
    async submit(action, body = {}) {
      const result = await client.request<unknown>(`/api/auth/${action}`, 'POST', body); if (['sign-in/email', 'sign-out', 'sign-up/email'].includes(action)) lists.reset();
      onSessionChange(); observable.invalidate('session'); observable.changed(); return result;
    },
    async verify(token) { await client.request(`/api/auth/verify-email?token=${segment(token)}`); observable.invalidate('session'); observable.changed(); },
  };
  return {
    subscribe: observable.subscribe, getSnapshot: observable.getSnapshot, observe: observable.observe, auth,
    getAccount: () => observable.read('account', async () => withAccount(await client.request<Omit<Account, 'demo'>>('/api/account'))),
    updateAccount: (input) => mutation(async () => {
      try {
        const body: { publicHandle?: string | null; alerts?: { blocked: boolean; stale: boolean; review: boolean }; publicProfile?: typeof input.publicProfile; request_id?: string } = { ...actionFields() };
        if (input.publicHandle !== undefined) body.publicHandle = input.publicHandle;
        if (input.alerts !== undefined) body.alerts = input.alerts;
        if (input.publicProfile !== undefined) body.publicProfile = input.publicProfile;
        return { status: 'saved' as const, value: withAccount(await client.request<Omit<Account, 'demo'>>('/api/account', 'PATCH', body)) };
      } catch (error) {
        const failure = accountFailure(error);
        if (failure) return failure;
        throw error;
      }
    }),
    uploadAvatar: (blob) => mutation(async () => {
      try { return { status: 'saved' as const, value: withAccount(await client.requestRaw<Omit<Account, 'demo'>>('/api/account/avatar', 'PUT', blob)) }; }
      catch (error) { const failure = accountFailure(error); if (failure && failure.status === 'invalid') return failure; throw error; }
    }),
    removeAvatar: () => mutation(async () => {
      try { return { status: 'saved' as const, value: withAccount(await client.requestRaw<Omit<Account, 'demo'>>('/api/account/avatar', 'DELETE')) }; }
      catch (error) { const failure = accountFailure(error); if (failure && failure.status === 'invalid') return failure; throw error; }
    }),
    listProjects: () => observable.read('projects', () => pages<Project>(client, '/api/projects?include_archived=true')),
    getProject: id => observable.read(`project:${id}`, () => nullable(() => client.request<Project>(`/api/projects/${segment(id)}`))),
    createProject: input => mutation(() => write<Project>(client, '/api/projects', 'POST', { ...input, ...actionFields() })),
    updateProject: (id, patch, revision) => mutation(() => write<Project>(client, `/api/projects/${segment(id)}`, 'PATCH', { ...patch, expected_revision: revision, ...actionFields() })),
    listAgents: id => observable.readList('agents', lists.agents, id),
    listRuns: id => observable.readList('runs', async () => (await lists.runs()).map(run => ({ ...run, events: [] })), id),
    getRun: id => observable.read(`run:${id}`, () => nullable(() => client.request<Run>(`/api/runs/${segment(id)}`))),
    updateRunMetadata: (id, patch, revision) => mutation(() => write<Run>(client, `/api/runs/${segment(id)}`, 'PATCH', { ...patch, expected_revision: revision, ...actionFields() })),
    closeRun: (id, outcome, reason) => mutation(async () => {
      const run = await nullable(() => client.request<Run>(`/api/runs/${segment(id)}`));
      return run ? write<Run>(client, `/api/runs/${segment(id)}/close`, 'POST', { outcome, reason, expected_revision: run.revision, ...actionFields() }) : { status: 'not_found' as const };
    }),
    markRunDone: (id) => mutation(async () => {
      const run = await nullable(() => client.request<Run>(`/api/runs/${segment(id)}`));
      return run ? write<Run>(client, `/api/runs/${segment(id)}/mark-done`, 'POST', { expected_revision: run.revision, ...actionFields() }) : { status: 'not_found' as const };
    }),
    dismissRun: (id) => mutation(async () => {
      const run = await nullable(() => client.request<Run>(`/api/runs/${segment(id)}`));
      return run ? write<Run>(client, `/api/runs/${segment(id)}/dismiss`, 'POST', { expected_revision: run.revision, ...actionFields() }) : { status: 'not_found' as const };
    }),
    listBoard: (id, query = {}) => {
      const params = new URLSearchParams();
      if (query.status) params.set('status', query.status);
      if (query.kind) params.set('kind', query.kind);
      if (query.cursor) params.set('cursor', query.cursor);
      if (query.limit !== undefined) params.set('limit', String(query.limit));
      return observable.read(`board:${id}:${params}`, () => client.request<BoardPage>(`/api/projects/${segment(id)}/board?${params}`));
    },
    // A single cache key for every card, both on mount and on each polling cycle.
    listBoardSummaries: () => observable.read('board:summary', async () => {
      const result = await client.request<{ items: BoardSummary[] }>('/api/board/summary');
      if (!Array.isArray(result.items)) throw new Error('Unable to load message board summaries.');
      return result.items;
    }),
    resolveBoardEntry: (projectId, id, revision, resolution) => mutation(() => write<BoardEntry>(client, `/api/projects/${segment(projectId)}/board/${segment(id)}/resolve`, 'POST', { resolution, expected_revision: revision, ...actionFields() })),
    reopenBoardEntry: (projectId, id, revision) => mutation(() => write<BoardEntry>(client, `/api/projects/${segment(projectId)}/board/${segment(id)}/reopen`, 'POST', { expected_revision: revision, ...actionFields() })),
    listNextSteps: id => observable.read(`steps:${id}`, async () => {
      const { steps, waitingNote } = await readSteps(id);
      const bundle = { steps, waitingNote };
      for (const [step, project] of stepProjects) if (project === id) stepProjects.delete(step);
      bundle.steps.forEach(step => stepProjects.set(step.id, id)); return bundle;
    }),
    setNextStepDone: (id, done, revision) => mutation(async () => {
      const project = stepProjects.get(id);
      return project ? write<NextStep>(client, `/api/projects/${segment(project)}/next-steps/${segment(id)}/completion`, 'POST', { done, expected_revision: revision, ...actionFields() }) : { status: 'not_found' as const };
    }),
    async simulateAgentStepUpdate() { return { status: 'invalid', message: 'Agent simulation is available only in the demo.' }; },
    listTokens: () => observable.read('tokens', () => client.request<McpToken[]>('/api/tokens')),
    createToken: input => issue('/api/tokens', { label: input.label, all_projects: input.allProjects === true, project_ids: input.allProjects ? [] : input.projectIds, ...actionFields() }),
    updateTokenScope: (id, input) => mutation(async () => {
      const token = (await client.request<(McpToken & { revision: number })[]>('/api/tokens')).find(item => item.id === id);
      if (!token) return { status: 'not_found' as const };
      const result = await write<{ token: McpToken }>(client, `/api/tokens/${segment(id)}/scope`, 'POST', { all_projects: input.allProjects, project_ids: input.allProjects ? [] : input.projectIds, expected_revision: token.revision, ...actionFields() });
      if (result.status === 'saved') return { status: 'saved' as const, value: result.value.token };
      if (result.status === 'conflict') return { status: 'conflict' as const, current: result.current as unknown as McpToken };
      return result;
    }),
    revokeToken: id => mutation(async () => {
      const token = (await client.request<(McpToken & { revision: number })[]>('/api/tokens')).find(token => token.id === id);
      if (!token) return { status: 'not_found' as const };
      const result = await write<{ token: McpToken }>(client, `/api/tokens/${segment(id)}/revoke`, 'POST', { expected_revision: token.revision, ...actionFields() });
      // The server's conflict value is metadata, while successful revoke is wrapped.
      return result.status === 'saved' ? { status: 'saved' as const, value: result.value.token } : result.status === 'conflict' ? { status: 'conflict' as const, current: result.current as unknown as McpToken } : result;
    }),
    rotateToken: async id => {
      const token = (await client.request<(McpToken & { revision: number })[]>('/api/tokens')).find(token => token.id === id);
      return token ? issue(`/api/tokens/${segment(id)}/rotate`, { expected_revision: token.revision, ...actionFields() }) : { status: 'not_found' };
    },
    async resetDemo() { throw new Error('Reset demo is unavailable for live accounts.'); },
  };
}
