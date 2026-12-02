import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { registerSpa } from './spa.js';

it('caches built assets for a year and revalidates HTML and root files', async () => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'supa-spa-cache-'));
  const dist = path.join(scratch, 'dist');
  const app = Fastify();
  try {
    await build({ logLevel: 'silent', build: { outDir: dist, emptyOutDir: true } });
    await registerSpa(app, dist);

    const script = readdirSync(path.join(dist, 'assets')).find(file => file.endsWith('.js'));
    expect(script).toBeDefined();
    const asset = await app.inject(`/assets/${script}`);
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');

    const index = await app.inject('/index.html');
    expect(index.statusCode).toBe(200);
    expect(index.headers['content-type']).toContain('text/html');
    expect(index.headers['cache-control']).toBe('public, max-age=0');

    for (const url of ['/', '/projects', '/needs-me', '/anything-else']) {
      const response = await app.inject(url);
      expect(response.statusCode, url).toBe(200);
      expect(response.headers['cache-control'], url).toBe('public, max-age=0');
      expect(response.body, url).toBe(index.body);
    }
    for (const url of ['/manifest.webmanifest', '/icon-192.png']) {
      const response = await app.inject(url);
      expect(response.statusCode, url).toBe(200);
      expect(response.headers['cache-control'], url).toBe('public, max-age=0');
    }

    const missing = await app.inject('/assets/missing-p2-ak.js');
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['cache-control']).toBe('no-store');
    expect(missing.headers['content-type']).toContain('application/json');
    expect(missing.body).not.toBe(index.body);
  } finally {
    await app.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}, 30_000);
