import { Router } from 'express';
import { getLinkPreview, normalizePreviewUrl } from '../lib/linkPreview.ts';

// GET /api/link-preview?url=… → { preview: {...} | null }. Logged-in users only (mounted after requireAuth).
// A small per-user rate limit keeps one person from making the server crawl lots of sites.
export const linkPreviewRouter = Router();

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 60;
const hits = new Map<string, { n: number; resetAt: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
}, WINDOW_MS).unref();

linkPreviewRouter.get('/', async (req, res) => {
  const url = normalizePreviewUrl(String(req.query.url ?? ''));
  if (!url) { res.status(400).json({ error: 'ลิงก์ไม่ถูกต้อง' }); return; }
  const who = String(req.actorId ?? req.ip);
  const now = Date.now();
  const b = hits.get(who);
  if (b && b.resetAt > now) {
    if (b.n >= MAX_PER_WINDOW) { res.status(429).json({ error: 'เรียกบ่อยเกินไป' }); return; }
    b.n += 1;
  } else hits.set(who, { n: 1, resetAt: now + WINDOW_MS });
  const preview = await getLinkPreview(url);
  res.set('Cache-Control', 'private, max-age=3600');
  res.json({ preview });
});
