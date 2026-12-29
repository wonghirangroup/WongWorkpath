import { useEffect, useState, type ReactNode } from 'react';
import { Globe, Link2, Play } from 'lucide-react';
import { motion } from 'motion/react';
import { API_BASE_URL, authFetch } from '../../lib/api';

// Chat-style link previews (YouTube, GitHub, news sites, public Google Docs …).
// The server reads the page's preview tags (/api/link-preview). Results are kept in memory and in
// localStorage for 12 h, so opening the same task again shows the cards at once. While loading nothing is
// drawn; a card that arrives opens softly and its picture fades in — a link with no preview (e.g. a private
// GitHub repo) never flashes a placeholder.

export interface LinkPreviewData {
  url: string;
  title: string;
  description: string;
  image: string;
  siteName: string;
  favicon: string;
}

const MAX_CARDS = 3;
const cache = new Map<string, LinkPreviewData | null>();
const inflight = new Map<string, Promise<LinkPreviewData | null>>();
const STORE_KEY = 'wp_link_previews';
const STORE_MS = 12 * 60 * 60 * 1000;
const STORE_MAX = 300;
type Stored = Record<string, { at: number; v: LinkPreviewData | null }>;

function readStore(): Stored {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') as Stored; } catch { return {}; }
}
(() => {
  const now = Date.now();
  for (const [u, e] of Object.entries(readStore())) if (now - e.at < STORE_MS) cache.set(u, e.v);
})();
function remember(url: string, v: LinkPreviewData | null) {
  try {
    const all = readStore();
    all[url] = { at: Date.now(), v };
    const keys = Object.keys(all).sort((a, b) => all[a].at - all[b].at);
    for (const k of keys.slice(0, Math.max(0, keys.length - STORE_MAX))) delete all[k];
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch { /* storage full or blocked: memory cache still works */ }
}

function loadPreview(url: string): Promise<LinkPreviewData | null> {
  if (cache.has(url)) return Promise.resolve(cache.get(url) ?? null);
  const running = inflight.get(url);
  if (running) return running;
  const p = authFetch(`${API_BASE_URL}/api/link-preview?url=${encodeURIComponent(url)}`)
    .then(async (r) => {
      if (!r.ok) return null; // 429/5xx: don't remember, try again next time
      const v = ((await r.json()) as { preview: LinkPreviewData | null }).preview;
      cache.set(url, v);
      remember(url, v);
      return v;
    })
    .catch(() => null)
    .finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

function usePreview(url: string | undefined) {
  const [data, setData] = useState<LinkPreviewData | null | undefined>(() => (url && cache.has(url) ? cache.get(url) : undefined));
  useEffect(() => {
    if (!url) return;
    let live = true;
    if (cache.has(url)) { setData(cache.get(url)); return; }
    setData(undefined);
    loadPreview(url).then((v) => { if (live) setData(v); });
    return () => { live = false; };
  }, [url]);
  return data;
}

const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"']+)/gi;
const TRAIL_RE = /[.,;:!?)\]}'"]+$/;

/** The http(s) links inside a piece of text, in order, no repeats. */
export function extractUrls(text: string | null | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const m of text.matchAll(URL_RE)) {
    let u = m[0].replace(TRAIL_RE, '');
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    if (!out.includes(u)) out.push(u);
  }
  return out;
}

function isYouTube(url: string) {
  return /^https?:\/\/([\w-]+\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(url);
}

function hostOf(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

/** A preview card for one link. `fallback` shows while loading and when the page has no preview data
 *  (used where the link already had a plain row); without it, loading and none both draw nothing. */
export function LinkPreviewCard({ url, fallback }: { url: string; fallback?: ReactNode }) {
  const data = usePreview(url);
  const [imgOk, setImgOk] = useState(true);
  const [iconOk, setIconOk] = useState(true);
  const [imgLoaded, setImgLoaded] = useState(false);
  // Already known when the card mounts (cache) = draw it straight away, no opening animation.
  const [known] = useState(() => data !== undefined);
  if (fallback !== undefined && (!data || (!data.title && !(data.image && imgOk)))) return <>{fallback}</>;
  if (!data) return null;
  const yt = isYouTube(url);
  const showImg = !!data.image && imgOk;
  return (
    <motion.div
      initial={known ? false : fallback !== undefined ? { opacity: 0 } : { opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      transition={{ duration: 0.22, ease: [0.25, 0.1, 0.25, 1] }}
      className="overflow-hidden"
    >
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="group flex w-full max-w-[440px] overflow-hidden rounded-xl border border-line bg-white hover:bg-soft transition-colors"
    >
      {showImg && (
        <span className="relative w-[120px] shrink-0 self-stretch min-h-[76px] bg-soft">
          <img src={data.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgOk(false)}
            onLoad={() => setImgLoaded(true)}
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${imgLoaded ? 'opacity-100' : 'opacity-0'}`} />
          {yt && (
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid place-items-center w-8 h-8 rounded-full bg-black/60 text-white"><Play size={14} fill="currentColor" /></span>
            </span>
          )}
        </span>
      )}
      <span className="min-w-0 flex-1 px-3 py-2 flex flex-col justify-center gap-0.5">
        <span className="flex items-center gap-1.5 text-[11.5px] text-ink-3 min-w-0">
          {data.favicon && iconOk
            ? <img src={data.favicon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setIconOk(false)} className="w-3.5 h-3.5 rounded-sm shrink-0" />
            : <Globe size={12} className="shrink-0" />}
          <span className="truncate">{data.siteName || hostOf(url)}</span>
        </span>
        {data.title && <span className="text-[13px] font-semibold text-ink leading-snug line-clamp-2 group-hover:underline">{data.title}</span>}
        {data.description && <span className="text-[12px] text-ink-3 leading-snug line-clamp-1">{data.description}</span>}
      </span>
    </a>
    </motion.div>
  );
}

/** Preview cards for the links in a piece of text (first 3 links). */
export function LinkPreviews({ text, urls, className = 'mt-2' }: { text?: string | null; urls?: string[]; className?: string }) {
  const list = (urls ?? extractUrls(text)).slice(0, MAX_CARDS);
  if (!list.length) return null;
  return (
    <div className={`flex flex-col gap-2 empty:hidden ${className}`}>
      {list.map((u) => <LinkPreviewCard key={u} url={u} />)}
    </div>
  );
}

/** Small square thumbnail for a link (Drive list): the page's image, else its site icon. */
export function LinkThumb({ url, size = 36, fallback }: { url: string; size?: number; fallback?: ReactNode }) {
  const data = usePreview(url);
  const [imgOk, setImgOk] = useState(true);
  const [iconOk, setIconOk] = useState(true);
  const box = { width: size, height: size };
  if (data?.image && imgOk) {
    return <img src={data.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgOk(false)} style={box}
      className="rounded-lg object-cover shrink-0 bg-soft" />;
  }
  if (data?.favicon && iconOk) {
    return (
      <span style={box} className="rounded-lg bg-slate-100 grid place-items-center shrink-0">
        <img src={data.favicon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setIconOk(false)} className="w-1/2 h-1/2" />
      </span>
    );
  }
  return <>{fallback ?? <span style={box} className="rounded-lg bg-slate-100 grid place-items-center shrink-0"><Link2 size={size / 2} className="text-emerald-600" /></span>}</>;
}
