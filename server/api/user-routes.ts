import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { ZodError, ZodType } from 'zod';

import { authRuntime } from '../auth/runtime.js';
import { isAdmin } from '../invites/admin.js';
import { requireUser } from '../app/auth-context.js';
import { ListSnapshotTiming } from '../app/list-snapshot-timing.js';
import { PaginationError } from '../app/pagination.js';
import { apiError, conflictBody, errorCodes } from '../app/errors.js';
import { createDb } from '../db/client.js';
import { AccessError, type Transaction, type UserAccess } from '../repo/access.js';
import { withIdempotency } from '../repo/idempotency-keys.js';
import { createProject, getProject, listProjects, updateProject } from '../repo/projects.js';
import { dismissRun, getRun, markRunDone, updateRun } from '../repo/runs.js';
import { findOwnedRun, listUserAgents, listUserRuns, pollCollection, readAccount } from '../repo/views.js';
import {
  detailFromGetRun,
  toAccount,
  toAgent,
  toClosePatch,
  toProject,
  toRepoProjectInput,
  toRepoProjectPatch,
  toRunListItem,
  toRunPatch,
} from './map.js';
import { applyAlertPreferences } from '../alerts/preferences.js';
import { setPublicHandle, setPublicProfile } from '../public/account.js';
import { deleteUserAvatar, putUserAvatar } from '../public/avatar.js';
import { AVATAR_MAX_BYTES, avatarMagicMatches, avatarMediaType } from '../public/image.js';
import {
  closeRunSchema,
  dismissRunSchema,
  markRunDoneSchema,
  createProjectSchema,
  patchAccountSchema,
  patchProjectSchema,
  patchRunSchema,
  projectListQuerySchema,
  scopedListQuerySchema,
} from './schemas.js';

interface SavedResponse {
  statusCode: number;
  payload: unknown;
}

export async function registerUserApiRoutes(app: FastifyInstance, deps: { pool: pg.Pool }): Promise<void> {
  const db = createDb(deps.pool);
  const guard = { preHandler: requireUser };
  const accountBody = (account: ReturnType<typeof toAccount>) => ({ ...account, isAdmin: isAdmin(account, authRuntime(app)!.settings) });

  app.get('/api/account', guard, (request, reply) => handle(reply, async () => {
    const account = toAccount(await readAccount(db, accessOf(request)));
    return reply.send(accountBody(account));
  }));

  app.patch('/api/account', guard, (request, reply) => handle(reply, async () => {
    const body = parse(patchAccountSchema, request.body, reply);
    if (!body) return;
    const access = accessOf(request);
    return commit(db, reply, access, body.request_id, 'account_update', body, async (tx) => {
      if (body.publicHandle !== undefined) {
        const updated = await setPublicHandle(tx, access, body.publicHandle);
        if (updated.status === 'taken') {
          return { statusCode: 409, payload: apiError(errorCodes.conflict, 'That public handle is already taken') };
        }
      }
      if (body.alerts) await applyAlertPreferences(tx, access.userId, body.alerts, new Date());
      if (body.publicProfile !== undefined) await setPublicProfile(tx, access, body.publicProfile);
      return { statusCode: 200, payload: accountBody(toAccount(await readAccount(tx, access))) };
    });
  }));

  app.get('/api/projects', guard, (request, reply) => handle(reply, async () => {
    const query = parse(projectListQuerySchema, request.query, reply);
    if (!query) return;
    const page = await listProjects(db, accessOf(request), {
      cursor: query.cursor,
      limit: query.limit,
      includeArchived: query.include_archived === 'true',
    });
    return reply.send({ items: page.items.map(toProject), nextCursor: page.nextCursor });
  }));

  app.post('/api/projects', guard, (request, reply) => handle(reply, async () => {
    const body = parse(createProjectSchema, request.body, reply);
    if (!body) return;
    const access = accessOf(request);
    return commit(db, reply, access, body.request_id, 'project_create', body, async (tx) => {
      const row = await createProject(tx, access, toRepoProjectInput(body));
      return { statusCode: 201, payload: toProject(row) };
    });
  }));

  app.get<{ Params: { projectId: string } }>('/api/projects/:projectId', guard, (request, reply) => handle(reply, async () => {
    const row = await getProject(db, accessOf(request), request.params.projectId);
    return reply.send(toProject(row)); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write plain object → Fastify JSON serialiser
  }));

  app.patch<{ Params: { projectId: string } }>('/api/projects/:projectId', guard, (request, reply) => handle(reply, async () => {
    const body = parse(patchProjectSchema, request.body, reply);
    if (!body) return;
    const access = accessOf(request);
    const projectId = request.params.projectId;
    return commit(db, reply, access, body.request_id, 'project_update', body, async (tx) => {
      const result = await updateProject(tx, access, projectId, body.expected_revision, toRepoProjectPatch(body));
      if (result.status === 'conflict') return conflict('Revision conflict', toProject(result.current));
      return { statusCode: 200, payload: toProject(result.value) };
    });
  }));

  app.get('/api/agents', guard, (request, reply) => handle(reply, async () => {
    const started = performance.now();
    const query = parse(scopedListQuerySchema, request.query, reply);
    if (!query) return;
    const access = accessOf(request);
    const timing = request.method === 'GET' && query.changed_since === 'start' && query.ids === undefined
      ? new ListSnapshotTiming('agents', started) : undefined;
    const tokenStarted = timing ? performance.now() : 0;
    const poll = query.changed_since === undefined ? undefined
      : await pollCollection(db, access, 'agents', query.project_id, query.changed_since);
    if (timing) timing.tokenMs = performance.now() - tokenStarted;
    if (poll && 'changes' in poll) return reply.send(poll);
    const page = await listUserAgents(db, access, {
      projectId: query.project_id, cursor: query.cursor, limit: query.limit,
      changedSince: query.changed_since, ids: query.ids?.split(','),
    }, timing);
    const mapStarted = timing ? performance.now() : 0;
    const body = { items: page.items.map(toAgent), nextCursor: page.nextCursor, ...poll };
    if (!timing) return reply.send(body);
    timing.mapped(mapStarted);
    return timing.send(reply, app.log, body);
  }));

  app.get('/api/runs', guard, (request, reply) => handle(reply, async () => {
    const started = performance.now();
    const query = parse(scopedListQuerySchema, request.query, reply);
    if (!query) return;
    const access = accessOf(request);
    const timing = request.method === 'GET' && query.changed_since === 'start' && query.ids === undefined
      ? new ListSnapshotTiming('runs', started) : undefined;
    const tokenStarted = timing ? performance.now() : 0;
    const poll = query.changed_since === undefined ? undefined
      : await pollCollection(db, access, 'runs', query.project_id, query.changed_since);
    if (timing) timing.tokenMs = performance.now() - tokenStarted;
    if (poll && 'changes' in poll) return reply.send(poll);
    const page = await listUserRuns(db, access, {
      projectId: query.project_id, cursor: query.cursor, limit: query.limit,
      changedSince: query.changed_since, ids: query.ids?.split(','),
    }, timing);
    const mapStarted = timing ? performance.now() : 0;
    const body = { items: page.items.map(toRunListItem), nextCursor: page.nextCursor, ...poll };
    if (!timing) return reply.send(body);
    timing.mapped(mapStarted);
    return timing.send(reply, app.log, body);
  }));

  app.get<{ Params: { runId: string } }>('/api/runs/:runId', guard, (request, reply) => handle(reply, async () => {
    const access = accessOf(request);
    const owned = await findOwnedRun(db, access, request.params.runId);
    const row = await getRun(db, access, owned.projectId, request.params.runId);
    return reply.send(detailFromGetRun(row)); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write plain object → Fastify JSON serialiser
  }));

  app.patch<{ Params: { runId: string } }>('/api/runs/:runId', guard, (request, reply) => handle(reply, async () => {
    const body = parse(patchRunSchema, request.body, reply);
    if (!body) return;
    const access = accessOf(request);
    const runId = request.params.runId;
    return commit(db, reply, access, body.request_id, 'run_update', body, async (tx) => {
      const owned = await findOwnedRun(tx, access, runId);
      const { patch, prReferences } = toRunPatch(body);
      const result = await updateRun(tx, access, owned.projectId, runId, body.expected_revision, patch, { prReferences });
      if (result.status === 'conflict') return conflict('Revision conflict', detailFromGetRun(await getRun(tx, access, owned.projectId, runId)));
      return { statusCode: 200, payload: detailFromGetRun(await getRun(tx, access, owned.projectId, runId)) };
    });
  }));

  app.post<{ Params: { runId: string } }>('/api/runs/:runId/close', guard, (request, reply) => handle(reply, async () => {
    const body = parse(closeRunSchema, request.body, reply);
    if (!body) return;
    const access = accessOf(request);
    const runId = request.params.runId;
    return commit(db, reply, access, body.request_id, 'run_close', body, async (tx) => {
      const owned = await findOwnedRun(tx, access, runId);
      const current = await getRun(tx, access, owned.projectId, runId);
      if (current.revision !== body.expected_revision) return conflict('Revision conflict', detailFromGetRun(current));
      // A close of an ended run is a 409 conflict carrying the current run, including a repeat of the same outcome.
      if (current.executionState !== 'running') return conflict('Run has already ended', detailFromGetRun(current));
      const result = await updateRun(tx, access, owned.projectId, runId, body.expected_revision, toClosePatch(body));
      if (result.status === 'conflict') return conflict('Revision conflict', detailFromGetRun(await getRun(tx, access, owned.projectId, runId)));
      return { statusCode: 200, payload: detailFromGetRun(await getRun(tx, access, owned.projectId, runId)) };
    });
  }));

  app.post<{ Params: { runId: string } }>('/api/runs/:runId/mark-done', guard, (request, reply) => handle(reply, async () => {
    const body = parse(markRunDoneSchema, request.body, reply);
    if (!body) return;
    const access = accessOf(request);
    const runId = request.params.runId;
    return commit(db, reply, access, body.request_id, 'run_mark_done', body, async (tx) => {
      const owned = await findOwnedRun(tx, access, runId);
      const current = await getRun(tx, access, owned.projectId, runId);
      if (current.revision !== body.expected_revision) return conflict('Revision conflict', detailFromGetRun(current));
      if (current.executionState !== 'finished') return conflict('Only finished runs can be marked done', detailFromGetRun(current));
      if (current.workStatus === 'completed') return conflict('Run is already completed', detailFromGetRun(current));
      const result = await markRunDone(tx, access, owned.projectId, runId, body.expected_revision);
      if (result.status === 'conflict') return conflict('Revision conflict', detailFromGetRun(await getRun(tx, access, owned.projectId, runId)));
      if (result.status === 'not_finished') return conflict('Only finished runs can be marked done', detailFromGetRun(await getRun(tx, access, owned.projectId, runId)));
      if (result.status === 'already_completed') return conflict('Run is already completed', detailFromGetRun(await getRun(tx, access, owned.projectId, runId)));
      return { statusCode: 200, payload: detailFromGetRun(await getRun(tx, access, owned.projectId, runId)) };
    });
  }));

  app.post<{ Params: { runId: string } }>('/api/runs/:runId/dismiss', guard, (request, reply) => handle(reply, async () => {
    const body = parse(dismissRunSchema, request.body, reply);
    if (!body) return;
    const access = accessOf(request);
    const runId = request.params.runId;
    return commit(db, reply, access, body.request_id, 'run_dismiss', body, async (tx) => {
      const owned = await findOwnedRun(tx, access, runId);
      const current = await getRun(tx, access, owned.projectId, runId);
      if (current.revision !== body.expected_revision) return conflict('Revision conflict', detailFromGetRun(current));
      if (current.executionState !== 'failed' && current.executionState !== 'cancelled') return conflict('Only failed or cancelled runs can be dismissed', detailFromGetRun(current));
      if (current.workStatus === current.executionState) return conflict('Run is already dismissed', detailFromGetRun(current));
      const result = await dismissRun(tx, access, owned.projectId, runId, body.expected_revision);
      if (result.status === 'conflict') return conflict('Revision conflict', detailFromGetRun(await getRun(tx, access, owned.projectId, runId)));
      if (result.status === 'not_dismissible') return conflict('Only failed or cancelled runs can be dismissed', detailFromGetRun(await getRun(tx, access, owned.projectId, runId)));
      if (result.status === 'already_dismissed') return conflict('Run is already dismissed', detailFromGetRun(await getRun(tx, access, owned.projectId, runId)));
      return { statusCode: 200, payload: detailFromGetRun(await getRun(tx, access, owned.projectId, runId)) };
    });
  }));

  app.delete('/api/account/avatar', guard, (request, reply) => handle(reply, async () => {
    const access = accessOf(request);
    await deleteUserAvatar(db, access);
    return reply.send(accountBody(toAccount(await readAccount(db, access)))); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write plain object → Fastify JSON serialiser
  }));

  await app.register(async function accountAvatar(scope) {
    scope.addHook('preParsing', async (request, _reply, payload) => {
      const header = request.headers['content-type'];
      const raw = Array.isArray(header) ? header[0] : header;
      if (avatarMediaType(raw)) return payload;
      const error = new Error('Unsupported media type');
      Object.assign(error, { statusCode: 415 });
      throw error;
    });
    scope.addContentTypeParser(
      ['image/png', 'image/jpeg', 'image/webp'],
      { parseAs: 'buffer', bodyLimit: AVATAR_MAX_BYTES },
      (_request, body, done) => { done(null, body); },
    );
    scope.setErrorHandler((error, request, reply) => {
      if (reply.sent) return;
      const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
      const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
      if (statusCode === 413 || code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
        return reply.code(413).send(apiError(errorCodes.payload_too_large, 'Avatar exceeds the size limit'));
      }
      if (statusCode === 415) {
        return reply.code(415).send(apiError(errorCodes.validation_error, 'Unsupported media type'));
      }
      if (statusCode >= 500) {
        request.log.error('avatar request failed');
        return reply.code(500).send(apiError(errorCodes.internal_error, 'Internal server error'));
      }
      return reply.code(statusCode).send(apiError(errorCodes.validation_error, 'Request could not be processed'));
    });
    scope.put('/api/account/avatar', { bodyLimit: AVATAR_MAX_BYTES, preHandler: requireUser }, (request, reply) => handle(reply, async () => {
      const header = request.headers['content-type'];
      const raw = Array.isArray(header) ? header[0] : header;
      const type = avatarMediaType(raw);
      const body = request.body;
      if (!type || !Buffer.isBuffer(body) || !avatarMagicMatches(type, body)) {
        return reply.code(400).send(apiError(errorCodes.validation_error, 'Request could not be processed'));
      }
      const access = accessOf(request);
      await putUserAvatar(db, access, type, body);
      return reply.send(accountBody(toAccount(await readAccount(db, access)))); // nosemgrep: javascript.express.security.audit.xss.direct-response-write.direct-response-write plain object → Fastify JSON serialiser
    }));
  });
}

function accessOf(request: FastifyRequest): UserAccess {
  const userId = request.user?.userId;
  if (!userId) throw new AccessError('forbidden');
  return { kind: 'user', userId };
}

function parse<T>(schema: ZodType<T>, value: unknown, reply: FastifyReply): T | undefined {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  reply.code(400).send(validationBody(parsed.error));
  return undefined;
}

async function commit(
  db: ReturnType<typeof createDb>,
  reply: FastifyReply,
  access: UserAccess,
  requestId: string,
  operationName: string,
  body: unknown,
  operation: (tx: Transaction) => Promise<SavedResponse>,
) {
  const result = await withIdempotency(db, access, requestId, requestHash(body), operation, operationName);
  return sendSaved(reply, result);
}

function sendSaved(reply: FastifyReply, result: Awaited<ReturnType<typeof withIdempotency>>) {
  if (result.status === 'idempotency_mismatch') {
    return reply.code(409).send(apiError(errorCodes.idempotency_mismatch, 'request_id was reused with a different body'));
  }
  if (!isSaved(result.response)) throw new Error('stored response is invalid');
  return reply.code(result.response.statusCode).send(result.response.payload);
}

function isSaved(value: unknown): value is SavedResponse {
  return typeof value === 'object' && value !== null && typeof (value as SavedResponse).statusCode === 'number' && 'payload' in value;
}

function conflict(message: string, current: unknown): SavedResponse {
  return { statusCode: 409, payload: conflictBody(message, current) };
}

function validationBody(error: ZodError) {
  const fields = [...new Set(error.issues.map((issue) => issue.path.map(String).join('.')))].filter((field) => field.length > 0);
  return apiError(errorCodes.validation_error, 'Request could not be processed', fields.length > 0 ? { fields } : undefined);
}

function requestHash(body: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalize(body))).digest('hex');
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    return Object.fromEntries(entries.map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
}

async function handle(reply: FastifyReply, operation: () => Promise<unknown>) {
  try {
    return await operation();
  } catch (error) {
    if (reply.sent) return;
    if (sendKnown(reply, error)) return;
    throw error;
  }
}

function sendKnown(reply: FastifyReply, error: unknown): boolean {
  if (error instanceof PaginationError || (error instanceof AccessError && error.code === 'validation_error')) {
    reply.code(400).send(apiError(errorCodes.validation_error, 'Request could not be processed'));
    return true;
  }
  if (error instanceof AccessError && error.code === 'not_found') {
    reply.code(404).send(apiError(errorCodes.not_found, 'Not found'));
    return true;
  }
  if (error instanceof AccessError && error.code === 'forbidden') {
    reply.code(403).send(apiError(errorCodes.forbidden, 'Forbidden'));
    return true;
  }
  return false;
}
