import { captureArticle } from "./site-preview";

type Target = {
  site: string;
  url: string;
  verifiedAt: string;
  exclusions: string[];
};
type Shot = { jpeg: string; capturedAt: string };
type Cached = { shot: Shot | null; expires: number; refreshAfter: number };

const cache = new Map<string, Cached>();
const pending = new Map<string, Promise<Shot | null>>();
const week = 7 * 24 * 60 * 60_000;
const retryDelay = 10 * 60_000;
const refreshDelay = 30_000;

export function liveScreenshot(
  projectId: string,
  target: Target,
  refresh: boolean,
): Promise<Shot | null> {
  const key = JSON.stringify([projectId, target]);
  const inflight = pending.get(key);
  if (inflight) return inflight;
  const saved = cache.get(key);
  if (saved && Date.now() < (refresh ? saved.refreshAfter : saved.expires))
    return Promise.resolve(saved.shot);
  const capture = captureArticle(target.site, target.url, target.exclusions)
    .then((jpeg) => {
      const now = Date.now();
      const shot = jpeg
        ? { jpeg, capturedAt: new Date(now).toISOString() }
        : null;
      cache.delete(key);
      const oldest = cache.keys().next().value;
      if (cache.size >= 48 && oldest) cache.delete(oldest);
      cache.set(key, {
        shot,
        expires: now + (shot ? week : retryDelay),
        refreshAfter: refresh ? now + refreshDelay : now,
      });
      return shot;
    })
    .finally(() => pending.delete(key));
  pending.set(key, capture);
  return capture;
}
