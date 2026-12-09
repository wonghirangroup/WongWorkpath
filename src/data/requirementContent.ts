// Requirement ของ Phase แบบเต็ม (ผู้ใช้ 2569-12-09, แบบ SUT e-Learning): หัวข้อ + รายละเอียด (ตัวหนา/หัวข้อ/รายการ)
// + ลิงก์ + ไฟล์ใน Drive. Kept in the existing project_requirement.text column as JSON (no migration); a row
// written the old way (plain text) reads as a title only. Shared by the server (src/data ships to the VPS).

export interface RequirementLink { label: string; url: string }
export interface RequirementContent { title: string; body: string; links: RequirementLink[]; fileIds: string[] }

export const REQ_TITLE_MAX = 200;
export const REQ_BODY_MAX = 12000; // characters of HTML — keeps the JSON well inside a TEXT column even in Thai
export const REQ_MAX_LINKS = 10;
export const REQ_MAX_FILES = 10;

// The editor's HTML, cut down to a fixed set of bare tags (no attributes): everything else is dropped and any
// stray < or > left in the text is escaped, so the result is safe to render as HTML.
const ALLOWED = new Set(['b', 'strong', 'i', 'em', 'u', 'h3', 'h4', 'p', 'div', 'br', 'ul', 'ol', 'li']);
export function sanitizeRichText(html: string): string {
  const src = String(html ?? '').replace(/<(script|style|iframe|object|embed|template)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  const tagRe = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)\b[^<>]*>/g;
  let out = '';
  let last = 0;
  for (let m = tagRe.exec(src); m; m = tagRe.exec(src)) {
    out += src.slice(last, m.index).replace(/</g, '&lt;').replace(/>/g, '&gt;');
    last = m.index + m[0].length;
    const name = m[2].toLowerCase() === 'h2' || m[2].toLowerCase() === 'h1' ? 'h3' : m[2].toLowerCase();
    if (!ALLOWED.has(name)) continue;
    out += name === 'br' ? '<br>' : `<${m[1] ? '/' : ''}${name}>`;
  }
  out += src.slice(last).replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return out.trim();
}

const decode = (s: string) => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// Plain text of the body (task description when a requirement becomes a task, and "is it empty?").
export function richTextToPlain(html: string): string {
  // One pass in document order, so each <ol> numbers its own items (nested lists: the inner one restarts).
  const stack: number[] = [];
  const text = sanitizeRichText(html).replace(/<(\/?)([a-z0-9]+)>/g, (_, close: string, tag: string) => {
    if (tag === 'ol' || tag === 'ul') { if (close) stack.pop(); else stack.push(tag === 'ol' ? 0 : -1); return '\n'; }
    if (tag === 'li' && !close) { const top = stack.length - 1; if (top >= 0 && stack[top] >= 0) return `${++stack[top]}. `; return '• '; }
    if (tag === 'br' || (close && ['li', 'p', 'div', 'h3', 'h4'].includes(tag))) return '\n';
    return '';
  });
  return decode(text).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function parseRequirement(text: string | null | undefined): RequirementContent {
  const raw = String(text ?? '');
  if (raw.startsWith('{')) {
    try {
      const j = JSON.parse(raw) as Partial<RequirementContent> & { v?: number };
      if (j && j.v === 2 && typeof j.title === 'string') {
        return {
          title: j.title,
          body: typeof j.body === 'string' ? j.body : '',
          links: Array.isArray(j.links) ? j.links.filter((l): l is RequirementLink => !!l && typeof l.url === 'string').map((l) => ({ label: String(l.label ?? ''), url: l.url })) : [],
          fileIds: Array.isArray(j.fileIds) ? j.fileIds.filter((x): x is string => typeof x === 'string') : [],
        };
      }
    } catch { /* plain text that happens to start with { */ }
  }
  return { title: raw, body: '', links: [], fileIds: [] };
}

// Validated + cleaned content ready to store, or an error message (Thai) for the user.
export function cleanRequirement(input: unknown): { ok: true; value: RequirementContent; stored: string } | { ok: false; message: string } {
  const o = (input ?? {}) as Record<string, unknown>;
  const title = typeof o.title === 'string' ? o.title.trim() : typeof o.text === 'string' ? o.text.trim() : '';
  if (!title) return { ok: false, message: 'กรุณาใส่หัวข้อ requirement' };
  if (title.length > REQ_TITLE_MAX) return { ok: false, message: `หัวข้อยาวเกิน ${REQ_TITLE_MAX} ตัวอักษร` };
  const body = sanitizeRichText(typeof o.body === 'string' ? o.body : '');
  if (body.length > REQ_BODY_MAX) return { ok: false, message: 'รายละเอียดยาวเกินไป' };
  const links = (Array.isArray(o.links) ? o.links : []).map((l) => ({ label: String((l as RequirementLink)?.label ?? '').trim().slice(0, 120), url: String((l as RequirementLink)?.url ?? '').trim() }));
  if (links.length > REQ_MAX_LINKS) return { ok: false, message: `แนบลิงก์ได้ไม่เกิน ${REQ_MAX_LINKS} ลิงก์` };
  if (links.some((l) => !/^https?:\/\/\S+$/i.test(l.url) || l.url.length > 1000)) return { ok: false, message: 'ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://' };
  const fileIds = (Array.isArray(o.fileIds) ? o.fileIds : []).filter((x): x is string => typeof x === 'string' && x.length <= 64);
  if (fileIds.length > REQ_MAX_FILES) return { ok: false, message: `แนบไฟล์ได้ไม่เกิน ${REQ_MAX_FILES} ไฟล์` };
  const value: RequirementContent = { title, body: richTextToPlain(body) ? body : '', links, fileIds };
  // A bare title stays plain text, like before — older pages read it fine.
  const stored = !value.body && !links.length && !fileIds.length ? title : JSON.stringify({ v: 2, ...value });
  return { ok: true, value, stored };
}
