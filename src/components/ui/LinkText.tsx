import { Fragment, type ReactNode } from 'react';

// Turns http(s)://… and www.… inside plain text into clickable links (new tab).
// Text stays React text nodes — nothing is injected as HTML.
const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"']+)/gi;
const TRAIL_RE = /[.,;:!?)\]}'"]+$/;

export function linkifyText(text: string, keyPrefix = 'l'): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    let url = m[0];
    const trail = url.match(TRAIL_RE)?.[0] ?? '';
    if (trail) url = url.slice(0, -trail.length);
    if (start > last) out.push(<Fragment key={`${keyPrefix}t${last}`}>{text.slice(last, start)}</Fragment>);
    const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    out.push(
      <a key={`${keyPrefix}a${start}`} href={href} target="_blank" rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="text-brand underline underline-offset-2 decoration-brand/40 hover:decoration-brand break-all">
        {url}
      </a>,
    );
    last = start + url.length;
  }
  if (last < text.length) out.push(<Fragment key={`${keyPrefix}t${last}`}>{text.slice(last)}</Fragment>);
  return out;
}

export default function LinkText({ text }: { text: string }) {
  return <>{linkifyText(text)}</>;
}
