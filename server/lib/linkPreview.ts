import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';

// Link preview (title / image / site) for any http(s) link people paste, like chat apps do.
// The server fetches the page because the browser can't read other sites. Guarded against SSRF:
// every hop (incl. redirects) resolves DNS through checkedLookup, which refuses private/loopback/
// link-local addresses, so a link can never make the server call something inside the VPS network.

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  image: string;
  siteName: string;
  favicon: string;
}

const TIMEOUT_MS = 6000;
const MAX_BYTES = 768 * 1024;
const MAX_REDIRECTS = 4;
const CACHE_MS = 12 * 60 * 60 * 1000;
const FAIL_CACHE_MS = 30 * 60 * 1000;
const CACHE_MAX = 800;

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9')
    || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

const checkedLookup: net.LookupFunction = (hostname, options, cb) => {
  dns.lookup(hostname, { ...(options as dns.LookupOptions), all: true }, (err, addrs) => {
    if (err) return (cb as (e: Error | null, a: string, f: number) => void)(err, '', 4);
    const list = (addrs as unknown as dns.LookupAddress[]) ?? [];
    if (!list.length || list.some((a) => isPrivateIp(a.address))) {
      return (cb as (e: Error | null, a: string, f: number) => void)(new Error('blocked address'), '', 4);
    }
    if ((options as dns.LookupOptions)?.all) return (cb as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    (cb as (e: null, a: string, f: number) => void)(null, list[0].address, list[0].family);
  });
};

export function normalizePreviewUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.port && !['80', '443', ''].includes(u.port)) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateIp(host)) return null;
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host)) return null;
  u.hash = '';
  return u.toString();
}

interface RawResponse { status: number; headers: http.IncomingHttpHeaders; body: Buffer; finalUrl: string }

function fetchOnce(url: string, accept: string): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, {
      method: 'GET',
      lookup: checkedLookup,
      timeout: TIMEOUT_MS,
      headers: {
        // Many sites (YouTube, Facebook) only put preview tags in the page for link-preview bots.
        'User-Agent': 'Mozilla/5.0 (compatible; WorkpathLinkPreview/1.0; +facebookexternalhit/1.1)',
        Accept: accept,
        'Accept-Language': 'th,en;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
      },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) { res.resume(); resolve({ status, headers: res.headers, body: Buffer.alloc(0), finalUrl: url }); return; }
      const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
      const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip())
        : enc === 'deflate' ? res.pipe(zlib.createInflate())
        : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
      const chunks: Buffer[] = [];
      let size = 0;
      let done = false;
      const finish = () => { if (done) return; done = true; resolve({ status, headers: res.headers, body: Buffer.concat(chunks), finalUrl: url }); };
      stream.on('data', (c: Buffer) => {
        size += c.length;
        chunks.push(c);
        // Preview tags live in <head>: stop early once we have enough.
        if (size >= MAX_BYTES) { finish(); req.destroy(); }
      });
      stream.on('end', finish);
      stream.on('error', (e) => { if (chunks.length) finish(); else if (!done) { done = true; reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function fetchFollow(url: string, accept: string): Promise<RawResponse> {
  let current = url;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const r = await fetchOnce(current, accept);
    if (r.status >= 300 && r.status < 400 && r.headers.location) {
      const next = normalizePreviewUrl(new URL(String(r.headers.location), current).toString());
      if (!next) throw new Error('bad redirect');
      current = next;
      continue;
    }
    return { ...r, finalUrl: current };
  }
  throw new Error('too many redirects');
}

function decodeBody(body: Buffer, contentType: string): string {
  let charset = /charset=([\w-]+)/i.exec(contentType)?.[1];
  if (!charset) {
    const head = body.subarray(0, 4096).toString('latin1');
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  const cs = (charset || 'utf-8').toLowerCase();
  const label = cs === 'tis-620' || cs === 'iso-8859-11' ? 'windows-874' : cs;
  try { return new TextDecoder(label).decode(body); } catch { return body.toString('utf8'); }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function unescapeHtml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function clean(s: string | undefined, max: number): string {
  if (!s) return '';
  const t = unescapeHtml(s).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[2] ?? m[3] ?? m[4]) : undefined;
}

function absHttp(raw: string | undefined, base: string): string {
  if (!raw) return '';
  try {
    const u = new URL(unescapeHtml(raw.trim()), base);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch { return ''; }
}

export function parsePreview(html: string, pageUrl: string): LinkPreview {
  const head = html.slice(0, 400_000);
  const meta: Record<string, string> = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const key = (attr(m[0], 'property') ?? attr(m[0], 'name') ?? attr(m[0], 'itemprop'))?.toLowerCase();
    const content = attr(m[0], 'content');
    if (key && content != null && !(key in meta)) meta[key] = content;
  }
  let favicon = '';
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attr(m[0], 'rel') ?? '').toLowerCase();
    if (/\bicon\b/.test(rel) && !favicon) favicon = absHttp(attr(m[0], 'href'), pageUrl);
  }
  const host = new URL(pageUrl).hostname.replace(/^www\./, '');
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  return {
    url: pageUrl,
    title: clean(meta['og:title'] ?? meta['twitter:title'] ?? titleTag, 200),
    description: clean(meta['og:description'] ?? meta['twitter:description'] ?? meta.description, 300),
    image: absHttp(meta['og:image:secure_url'] ?? meta['og:image'] ?? meta['twitter:image'] ?? meta['twitter:image:src'], pageUrl),
    siteName: clean(meta['og:site_name'], 80) || host,
    favicon: favicon || `${new URL(pageUrl).origin}/favicon.ico`,
  };
}

function youtubeId(u: URL): string | null {
  const h = u.hostname.replace(/^(www\.|m\.|music\.)/, '');
  if (h === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
  if (h !== 'youtube.com' && h !== 'youtube-nocookie.com') return null;
  if (u.pathname === '/watch') return u.searchParams.get('v');
  const m = /^\/(shorts|embed|live|v)\/([\w-]{6,})/.exec(u.pathname);
  return m ? m[2] : null;
}

async function youtubePreview(url: string, id: string): Promise<LinkPreview | null> {
  const base: LinkPreview = {
    url, title: '', description: '', image: `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`,
    siteName: 'YouTube', favicon: 'https://www.youtube.com/favicon.ico',
  };
  try {
    const r = await fetchFollow(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, 'application/json');
    if (r.status === 200) {
      const j = JSON.parse(r.body.toString('utf8')) as { title?: string; author_name?: string };
      base.title = clean(j.title, 200);
      base.description = clean(j.author_name, 120);
    } else if (r.status === 400 || r.status === 404) return null; // no such video
  } catch { /* thumbnail alone is still a fine card */ }
  return base;
}

async function buildPreview(url: string): Promise<LinkPreview | null> {
  const u = new URL(url);
  const yt = youtubeId(u);
  if (yt) return youtubePreview(url, yt);
  const r = await fetchFollow(url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5');
  if (r.status < 200 || r.status >= 300) return null;
  const ct = String(r.headers['content-type'] ?? '');
  if (ct.startsWith('image/')) {
    return { url, title: '', description: '', image: r.finalUrl, siteName: new URL(r.finalUrl).hostname.replace(/^www\./, ''), favicon: '' };
  }
  if (!/html|xml/i.test(ct)) return null;
  const p = parsePreview(decodeBody(r.body, ct), r.finalUrl);
  p.url = url;
  if (!p.title && !p.image && !p.description) return null;
  return p;
}

const cache = new Map<string, { at: number; value: LinkPreview | null }>();
const inflight = new Map<string, Promise<LinkPreview | null>>();

export async function getLinkPreview(url: string): Promise<LinkPreview | null> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < (hit.value ? CACHE_MS : FAIL_CACHE_MS)) return hit.value;
  const running = inflight.get(url);
  if (running) return running;
  const p = buildPreview(url).catch(() => null).then((value) => {
    cache.delete(url);
    cache.set(url, { at: Date.now(), value });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    inflight.delete(url);
    return value;
  });
  inflight.set(url, p);
  return p;
}
