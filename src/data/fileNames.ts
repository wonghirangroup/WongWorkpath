// Same file name twice in one folder (ผู้ใช้ 2569-12-21): keep both, the newcomer becomes
// "รายงาน (1).pdf", then "(2)", … like a computer's folder. Shared by the server (upload / move /
// rename in Drive, moving a task into a project) — compare names case-insensitively, trimmed.

export function splitFileName(name: string): { base: string; ext: string } {
  const i = name.lastIndexOf('.');
  // ".env" / "ไม่มีนามสกุล" → no extension
  return i > 0 && i < name.length - 1 ? { base: name.slice(0, i), ext: name.slice(i) } : { base: name, ext: '' };
}

const key = (s: string) => s.trim().toLowerCase();

export function uniqueFileName(name: string, taken: Iterable<string>): string {
  const used = new Set(Array.from(taken, key));
  const clean = name.trim();
  if (!used.has(key(clean))) return clean;
  const { base, ext } = splitFileName(clean);
  // "รายงาน (1).pdf" arriving again counts on from "รายงาน", not "รายงาน (1) (1)".
  const root = base.replace(/\s\(\d+\)$/, '');
  for (let n = 1; n < 10000; n++) {
    const next = `${root} (${n})${ext}`;
    if (!used.has(key(next))) return next;
  }
  return `${root} (${Date.now()})${ext}`;
}
