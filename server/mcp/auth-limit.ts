const MAX_ADDRESSES = 10_000;

export function createRejectedBearerLimiter(limit: number, windowMs: number) {
  const rejections = new Map<string, { count: number; expires: number }>();

  return {
    isBlocked(ip: string): boolean {
      const current = rejections.get(ip);
      return current !== undefined && current.expires > Date.now() && current.count >= limit;
    },
    recordRejection(ip: string): void {
      const now = Date.now();
      const current = rejections.get(ip);
      if (current && current.expires > now) {
        current.count += 1;
      } else if (current || rejections.size < MAX_ADDRESSES) {
        rejections.set(ip, { count: 1, expires: now + windowMs });
      }
    },
    prune(now: number): void {
      for (const [ip, entry] of rejections) {
        if (entry.expires <= now) rejections.delete(ip);
      }
    },
  };
}
