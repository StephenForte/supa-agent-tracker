import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { RouteDeps } from '../app/routes.js';
import { sendMcpCredentialChallenge } from '../app/auth-context.js';
import { apiError } from '../app/errors.js';
import { createDb } from '../db/client.js';
import { secretSafeLogger, bindCredentialDatabase, authenticateBearer, isMcpBearerHeader } from '../tokens/auth.js';
import { registerTokenRoutes } from '../tokens/routes.js';
import { API_VERSION, registerRunTools } from './tools.js';
import { registerStepTools } from './step-tools.js';
import { registerBoardTools } from './board-tools.js';
import { createToolRegistrar, type ToolContext } from './registry.js';
import { createRejectedBearerLimiter } from './auth-limit.js';

export const CREDENTIAL_REQUESTS_PER_MINUTE = 120;
export const REJECTED_BEARERS_PER_MINUTE_PER_IP = 20;
export const MAX_CONCURRENT_BEARER_LOOKUPS = 4;
export const MAX_WAITING_BEARER_LOOKUPS = 100;
/** JSON-RPC batches were removed in the MCP spec (2025-06-18). One message per POST. */
export const JSON_RPC_BATCH_UNSUPPORTED = 'Invalid Request: batch requests are not supported; send one message per request';
const MINUTE_MS = 60_000;

export async function registerMcpRoutes(app: FastifyInstance, deps: RouteDeps & { config?: { publicUrl: string } }): Promise<void> {
  const db = createDb(deps.pool);
  const origin = new URL(deps.config?.publicUrl ?? process.env.PUBLIC_URL ?? 'http://localhost:3000').origin;
  bindCredentialDatabase(app, db, origin);
  const limits = new Map<string, { start: number; count: number }>();
  const rejectedBearers = createRejectedBearerLimiter(REJECTED_BEARERS_PER_MINUTE_PER_IP, MINUTE_MS);
  let lookupsInFlight = 0;
  const waiters: Array<() => void> = [];
  function releaseSlot() {
    const next = waiters.shift();
    if (next) next();
    else lookupsInFlight -= 1;
  }
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [id, entry] of limits) if (now - entry.start >= MINUTE_MS) limits.delete(id);
    rejectedBearers.prune(now);
  }, MINUTE_MS);
  timer.unref();
  app.addHook('onClose', async () => { clearInterval(timer); });
  registerProtectedResourceMetadata(app, origin);
  await registerTokenRoutes(app, db);
  app.route({ method: app.supportedMethods, url: '/mcp',
    // Query credentials and arbitrary metadata must not enter request logs.
    childLoggerFactory: secretSafeLogger,
    onRequest: async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (request.headers.origin !== undefined) return reply.code(403).send(apiError('forbidden', 'Origin is not allowed'));

      if (!isMcpBearerHeader(request.headers.authorization)) {
        return sendMcpCredentialChallenge(request, reply);
      }

      const ip = request.ip;
      if (rejectedBearers.isBlocked(ip)) {
        return reply.header('Retry-After', '60').code(429).send(apiError('rate_limited', 'Address bearer rejection limit exceeded'));
      }
      const mustWait = lookupsInFlight >= MAX_CONCURRENT_BEARER_LOOKUPS;
      if (mustWait) {
        if (waiters.length >= MAX_WAITING_BEARER_LOOKUPS) {
          return reply.header('Retry-After', '1').code(429).send(apiError('rate_limited', 'Bearer lookup capacity reached'));
        }
        // The releasing request transfers its occupied slot directly to this waiter.
        await new Promise<void>((resolve) => waiters.push(resolve));
      } else {
        lookupsInFlight += 1;
      }

      let credential;
      try {
        if (mustWait && rejectedBearers.isBlocked(ip)) {
          return reply.header('Retry-After', '60').code(429).send(apiError('rate_limited', 'Address bearer rejection limit exceeded'));
        }
        credential = await authenticateBearer(request);
        if (!credential) rejectedBearers.recordRejection(ip);
      } catch {
        // Query errors can embed parameters, including the presented token hash.
        throw new Error('MCP bearer lookup failed');
      } finally {
        releaseSlot();
      }
      if (!credential) return sendMcpCredentialChallenge(request, reply);
      request.mcpCredential = credential;
      const { credentialId } = credential;
      const now = Date.now();
      let limit = limits.get(credentialId);
      if (!limit || now - limit.start >= MINUTE_MS) { limit = { start: now, count: 0 }; limits.set(credentialId, limit); }
      if (++limit.count > CREDENTIAL_REQUESTS_PER_MINUTE) return reply.header('Retry-After', '60').code(429).send(apiError('rate_limited', 'Credential request limit exceeded'));
      if (request.method !== 'POST') return reply.header('Allow', 'POST').code(405).send(apiError('method_not_allowed', 'Use POST for MCP requests'));
    },
    handler: async (request, reply) => {
      // onRequest runs before the body is parsed, so a check there never sees an array.
      // Reject every array before any server or transport exists. Do not pass the array
      // into handleRequest: the SDK dispatches each element, and an omitted body makes
      // it parse the raw stream and do the same.
      if (Array.isArray(request.body)) {
        // Fastify appends "; charset=utf-8" on reply.send. The SDK's own 400s
        // (createJsonErrorResponse) set Content-Type to application/json exactly,
        // so this response is written on the raw reply the same way.
        const payload = JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32600, message: JSON_RPC_BATCH_UNSUPPORTED },
          id: null,
        });
        reply.hijack();
        reply.raw.writeHead(400, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'x-request-id': request.id,
          'X-Content-Type-Options': 'nosniff',
        });
        reply.raw.end(payload);
        return;
      }
      const credential = request.mcpCredential!;
      const context: ToolContext = {
        access: { kind: 'credential', userId: credential.userId, credentialId: credential.credentialId, projectIds: credential.allowedProjectIds },
        clientInfo: null,
        userAgent: request.headers['user-agent']?.slice(0, 512) ?? null,
      };
      const info = { name: 'supa-agent-tracker', version: '1.0.0', api_version: API_VERSION, _meta: { api_version: API_VERSION } };
      const server = new McpServer(info);
      const register = createToolRegistrar(server, { db, context: () => context });
      registerRunTools(register);
      registerStepTools(register);
      registerBoardTools(register);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      try {
        await server.connect(transport);
      } catch {
        await server.close();
        return reply.code(500).send(apiError('internal_error', 'Internal server error'));
      }
      // McpServer.close also closes its connected transport. A disconnect can precede finish.
      const close = () => {
        reply.raw.off('finish', close);
        reply.raw.off('close', close);
        void server.close().catch(() => request.log.error('MCP request cleanup failed'));
      };
      if (reply.raw.destroyed) { close(); return; }
      reply.raw.once('finish', close);
      reply.raw.once('close', close);
      reply.hijack();
      // Fastify owns body parsing; the SDK owns protocol negotiation and the raw reply.
      // Copy safe application headers because hijack bypasses Fastify's send pipeline.
      reply.raw.setHeader('x-request-id', request.id);
      reply.raw.setHeader('Cache-Control', 'no-store');
      try {
        // undefined lets the transport read the raw stream and accept a batch that
        // Fastify did not parse into request.body. null stays on the parsed-body path.
        const parsedBody = request.body === undefined ? null : request.body;
        await transport.handleRequest(request.raw, reply.raw, parsedBody);
      } catch {
        if (!reply.raw.headersSent) { reply.raw.writeHead(500, { 'Content-Type': 'application/json' }); reply.raw.end(JSON.stringify(apiError('internal_error', 'Internal server error'))); }
        else reply.raw.end();
      }
    },
  });
}

/** RFC 9728 looks up https://host/mcp at /.well-known/oauth-protected-resource/mcp first. */
export function registerProtectedResourceMetadata(app: FastifyInstance, origin: string): void {
  const send = async (_request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    return { resource: `${origin}/mcp`, bearer_methods_supported: ['header'], resource_name: 'Supa Agent Tracker' };
  };
  const opts = { childLoggerFactory: secretSafeLogger };
  app.get('/.well-known/oauth-protected-resource', opts, send);
  app.get('/.well-known/oauth-protected-resource/mcp', opts, send);
}
