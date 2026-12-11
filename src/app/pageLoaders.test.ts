import { isValidElement, type ReactNode } from 'react';
import { matchRoutes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { matchedPageKey } from './pageLoaders';
import { routes } from './routes';

const samples = [
  ['/', null],
  ['/public/ada-bot', 'publicAgents'],
  ['/public/ada-bot/agents', 'publicAgents'],
  ['/needs-me', 'needsMe'],
  ['/projects', 'projects'],
  ['/projects/new', 'projectForm'],
  ['/projects/prj_offers', 'projectDetail'],
  ['/projects/prj_offers/edit', 'projectForm'],
  ['/agents', 'agents'],
  ['/settings', 'settings'],
  ['/settings/tokens', 'settings'],
  ['/settings/invites', 'settings'],
  ['/settings/integrations', 'settings'],
  ['/login', 'auth'],
  ['/register', 'auth'],
  ['/verify-email', 'auth'],
  ['/forgot-password', 'auth'],
  ['/reset-password', 'auth'],
  ['/logout', 'auth'],
  ['/unknown/path', 'notFound'],
  ['/public', 'notFound'],
  ['/settings/other', 'notFound'],
] as const;

function specKey(node: ReactNode): string | null {
  if (!isValidElement(node)) return null;
  const props = node.props as { spec?: { key?: string }; children?: ReactNode };
  if (props.spec?.key) return props.spec.key;
  return specKey(props.children);
}

describe('matched page chunk', () => {
  it.each(samples)('%s selects %s', (path, key) => {
    expect(matchedPageKey(path)).toBe(key);
  });

  it('selects the same chunk the route element renders', () => {
    for (const [path] of samples) {
      const matches = matchRoutes(routes, path);
      const leaf = matches?.at(-1)?.route.element;
      expect(specKey(leaf)).toBe(matchedPageKey(path));
    }
  });
});
