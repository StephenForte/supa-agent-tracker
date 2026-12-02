import { relative, sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

import { apiError, errorCodes } from './errors.js';

/** /api, /mcp, and /.well-known never fall back to the SPA. /mcp* includes /mcp and /mcp/... */
export function isReservedPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/mcp')
    || pathname === '/.well-known' || pathname.startsWith('/.well-known/');
}

export function requestPathname(url: string): string {
  const query = url.indexOf('?');
  return query === -1 ? url : url.slice(0, query);
}

export async function registerSpa(app: FastifyInstance, spaRoot: string): Promise<void> {
  await app.register(fastifyStatic, {
    root: spaRoot,
    wildcard: false,
    setHeaders(reply, filePath) {
      // Cache only files served from the built assets directory.
      if (relative(spaRoot, filePath).startsWith(`assets${sep}`)) {
        reply.header('cache-control', 'public, max-age=31536000, immutable');
      }
    },
  });

  app.setNotFoundHandler((request, reply) => {
    const pathname = requestPathname(request.url);
    if (pathname.startsWith('/assets/')) {
      return reply.header('cache-control', 'no-store').code(404).send(apiError(errorCodes.not_found, 'Not found'));
    }
    if (isReservedPath(pathname)) {
      return reply.code(404).send(apiError(errorCodes.not_found, 'Not found'));
    }
    return reply.sendFile('index.html'); // nosemgrep: javascript.express.security.audit.express-res-sendfile.express-res-sendfile constant filename, request path not used
  });
}
