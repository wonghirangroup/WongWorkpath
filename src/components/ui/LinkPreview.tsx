import { useEffect, useState, type ReactNode } from 'react';
import { Globe, Link2, Play } from 'lucide-react';
import { API_BASE_URL, authFetch } from '../../lib/api';

// Chat-style link previews (YouTube, GitHub, news sites, public Google Docs …).
// The server reads the page's preview tags (/api/link-preview); results are cached per tab so a list
// of updates doesn't ask twice. A link without preview data simply shows no card.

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

function loadPreview(url: string): Promise<LinkPreviewData | null> {
  if (cache.has(url)) return Promise.resolve(cache.get(url) ?? null);
  const running = inflight.get(url);
  if (running) return running;
  const p = authFetch(`${API_BASE_URL}/api/link-preview?url=${encodeURIComponent(url)}`)
    .then(async (r) => (r.ok ? ((await r.json()) as { preview: LinkPreviewData | null }).preview : null))
    .catch(() => null)
    .then((v) => { cache.set(url, v); inflight.delete(url); return v; });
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
 *  (used where the link already had a plain row); without it, loading = a soft placeholder, none = nothing. */
export function LinkPreviewCard({ url, fallback }: { url: string; fallback?: ReactNode }) {
  const data = usePreview(url);
  const [imgOk, setImgOk] = useState(true);
  const [iconOk, setIconOk] = useState(true);
  if (fallback !== undefined && (!data || (!data.title && !(data.image && imgOk)))) return <>{fallback}</>;
  if (data === null) return null;
  if (data === undefined) {
    return <div aria-hidden className="h-[76px] w-full max-w-[440px] rounded-xl border border-line bg-soft/60 animate-pulse" />;
  }
  const yt = isYouTube(url);
  const showImg = !!data.image && imgOk;
  return (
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
            className="absolute inset-0 w-full h-full object-cover" />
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
  );
}

/** Preview cards for the links in a piece of text (first 3 links). */
export function LinkPreviews({ text, urls, className = 'mt-2' }: { text?: string | null; urls?: string[]; className?: string }) {
  const list = (urls ?? extractUrls(text)).slice(0, MAX_CARDS);
  if (!list.length) return null;
  return (
    <div className={`flex flex-col gap-2 ${className}`}>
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
