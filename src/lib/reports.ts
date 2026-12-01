import type { ProjectRow, ProjectTaskItem } from '../components/projectBoard/types';
import { daysUntil, inReview, isApproved, isOpen, isOverdue, needsRevision, todayISO } from './myWork';

// Rules behind "ภาพรวม / รายงาน". Everything is computed from the same projects/tasks the rest of the
// app shows — nobody types a summary in. The rules (kept in one place so the page, its charts and the
// PDF always agree):
//  • A task belongs to a period when its working range (start → due) overlaps it. A task with no dates
//    yet counts only in a period that includes today (it's "current" work).
//  • A project belongs to a period the same way, from its start/end dates. Cancelled projects are left out.
//  • "เสร็จแล้ว" = status done, i.e. passed the final check — work still waiting for approval is NOT done.
//  • "ล่าช้า" = not done and past its due date (as of today).
//  • Project % = the project's own progress figure, the same number its detail page shows.

export type ReportPeriod = '7d' | '30d' | 'quarter' | 'year';
export const PERIOD_LABEL: Record<ReportPeriod, string> = { '7d': '7 วันล่าสุด', '30d': '30 วันล่าสุด', quarter: 'ไตรมาสนี้', year: 'ปีนี้' };

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00`); d.setDate(d.getDate() + n); return iso(d); };

export type Window = { from: string; to: string };
export function periodWindow(p: ReportPeriod, today = todayISO()): { current: Window; previous: Window } {
  const t = new Date(`${today}T00:00:00`);
  let from: string; let to: string;
  if (p === '7d' || p === '30d') { const n = p === '7d' ? 7 : 30; from = addDays(today, -(n - 1)); to = today; }
  else if (p === 'quarter') { const q = Math.floor(t.getMonth() / 3); from = iso(new Date(t.getFullYear(), q * 3, 1)); to = iso(new Date(t.getFullYear(), q * 3 + 3, 0)); }
  else { from = `${t.getFullYear()}-01-01`; to = `${t.getFullYear()}-12-31`; }
  const len = daysUntil(to, from) + 1;
  return { current: { from, to }, previous: { from: addDays(from, -len), to: addDays(from, -1) } };
}

const overlaps = (start: string | null | undefined, end: string | null | undefined, w: Window, today: string) => {
  const s = start || end; const e = end || start;
  if (!s || !e) return w.from <= today && today <= w.to;
  return s <= w.to && e >= w.from;
};
export const taskInWindow = (t: ProjectTaskItem, w: Window, today = todayISO()) => overlaps(t.startDateISO, t.dueDateISO, w, today);
export const projectInWindow = (p: ProjectRow, w: Window, today = todayISO()) => p.status !== 'cancelled' && overlaps(p.startDateISO, p.endDateISO, w, today);

// Donut groups.
export type ProjectGroup = 'completed' | 'in_progress' | 'waiting' | 'on_hold';
export const PROJECT_GROUPS: { id: ProjectGroup; label: string; color: string }[] = [
  { id: 'completed', label: 'เสร็จสิ้น', color: '#16A34A' },
  { id: 'in_progress', label: 'กำลังดำเนินการ', color: '#3B82F6' },
  { id: 'waiting', label: 'รอเริ่ม', color: '#F59E0B' },
  { id: 'on_hold', label: 'พัก/ชะลอ', color: '#94A3B8' },
];
export function projectGroup(p: ProjectRow): ProjectGroup {
  if (p.status === 'completed') return 'completed';
  if (p.status === 'on_hold') return 'on_hold';
  if (p.status === 'draft' || p.status === 'pending_review' || p.status === 'idea') return 'waiting';
  return 'in_progress'; // in_progress + any custom status
}

// Task buckets for the monthly chart (bottom → top). Each task lands in exactly one.
export type TaskBucket = 'done' | 'review' | 'revise' | 'late' | 'working';
export const TASK_BUCKETS: { id: TaskBucket; label: string; color: string }[] = [
  { id: 'done', label: 'เสร็จแล้ว', color: '#16A34A' },
  { id: 'review', label: 'รอตรวจ', color: '#3B82F6' },
  { id: 'revise', label: 'ต้องแก้ไข', color: '#F59E0B' },
  { id: 'late', label: 'ล่าช้า', color: '#EF4444' },
  { id: 'working', label: 'กำลังทำ / ยังไม่เริ่ม', color: '#CBD5E1' },
];
export function taskBucket(t: ProjectTaskItem): TaskBucket {
  if (isApproved(t)) return 'done';
  if (inReview(t)) return 'review';
  if (needsRevision(t)) return 'revise';
  if (isOverdue(t)) return 'late';
  return 'working';
}

const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const thDate = (s: string | null | undefined) => { if (!s) return '-'; const d = new Date(`${s}T00:00:00`); return `${d.getDate()} ${TH_MONTH[d.getMonth()]} ${d.getFullYear() + 543}`; };

// Tasks grouped by the month they're due, for the last 6 months (this month included).
export function monthlyBuckets(tasks: ProjectTaskItem[], today = todayISO()) {
  const t = new Date(`${today}T00:00:00`);
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(t.getFullYear(), t.getMonth() - 5 + i, 1);
    const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    const inMonth = tasks.filter((x) => x.dueDateISO?.startsWith(key));
    const counts = Object.fromEntries(TASK_BUCKETS.map((b) => [b.id, 0])) as Record<TaskBucket, number>;
    inMonth.forEach((x) => { counts[taskBucket(x)] += 1; });
    return { key, label: TH_MONTH[d.getMonth()], fullLabel: `${TH_MONTH[d.getMonth()]} ${d.getFullYear() + 543}`, counts, total: inMonth.length };
  });
}

// Things worth a look — computed, never typed in.
export type Insight = { tone: 'risk' | 'info'; text: string; projectId?: string };
export function insightsFor(projects: ProjectRow[], tasks: ProjectTaskItem[]): Insight[] {
  const out: Insight[] = [];
  projects
    .filter((p) => projectGroup(p) === 'in_progress' && p.endDateISO && daysUntil(p.endDateISO) >= 0 && daysUntil(p.endDateISO) <= 7 && (p.progress ?? 0) < 50)
    .forEach((p) => out.push({ tone: 'risk', projectId: p.id, text: `${p.title} ใกล้ครบกำหนด (อีก ${daysUntil(p.endDateISO!)} วัน) แต่คืบหน้าเพียง ${p.progress ?? 0}%` }));
  projects
    .filter((p) => projectGroup(p) === 'in_progress' && p.endDateISO && daysUntil(p.endDateISO) < 0)
    .forEach((p) => out.push({ tone: 'risk', projectId: p.id, text: `${p.title} เลยกำหนดสิ้นสุดมาแล้ว ${-daysUntil(p.endDateISO!)} วัน` }));
  const revise = tasks.filter(needsRevision).length;
  const review = tasks.filter(inReview).length;
  if (revise) out.push({ tone: 'info', text: `มีงานถูกส่งกลับมาแก้ไข ${revise} งาน` });
  if (review) out.push({ tone: 'info', text: `มีงานรอการตรวจ ${review} งาน` });
  return out;
}

// ── PDF export ────────────────────────────────────────────────────────────────────────────────────
// Builds a plain, printable HTML report and opens the browser's print dialog in a hidden frame
// ("บันทึกเป็น PDF"). No server needed; what's printed is exactly what the page computed.
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export type ReportSection = { heading: string; html: string; lead?: string };
// A cell is plain text (escaped) or { html } for pre-built markup such as an inline progress bar.
export type Cell = string | number | { html: string; align?: 'left' | 'center' };
const cellHtml = (c: Cell) => (typeof c === 'object' ? c.html : esc(c));
const plain = (c: Cell) => (typeof c === 'object' ? c.html.replace(/<[^>]+>/g, '') : String(c));
// Alignment is decided per COLUMN (header + cells together) so nothing looks skewed: the first
// column and long-text columns (names, notes) read from the left; numbers, dates, %, status tags
// and other short values sit centred under their header.
function columnAlign(head: string[], rows: Cell[][]): ('left' | 'center')[] {
  return head.map((_, i) => {
    if (i === 0) return 'left';
    const forced = rows.map((r) => r[i]).find((c) => typeof c === 'object' && c.align);
    if (forced && typeof forced === 'object' && forced.align) return forced.align;
    return rows.some((r) => typeof r[i] !== 'number' && plain(r[i]).length > 16) ? 'left' : 'center';
  });
}
export const htmlTable = (head: string[], rows: Cell[][], empty = 'ไม่มีข้อมูล') => {
  if (!rows.length) return `<p class="empty">${esc(empty)}</p>`;
  const al = columnAlign(head, rows);
  return `<table><thead><tr>${head.map((h, i) => `<th style="text-align:${al[i]}">${esc(h)}</th>`).join('')}</tr></thead>`
    + `<tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td style="text-align:${al[i]}">${cellHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
};

// ── Report building blocks (printed HTML/SVG — no chart library) ─────────────────────────────────
// Chart rules (dataviz): one axis, thin marks with rounded ends, a legend for ≥2 series, values in
// ink colour (never the series colour), status colours only for status, recessive gridlines.
const INK = '#272220';
const INK2 = '#515151';
const GRID = '#E5E7EB';

export const kpiTiles = (tiles: { label: string; value: string; note?: string }[]) =>
  `<div class="kpis">${tiles.map((t) => `<div class="kpi"><div class="kpi-l">${esc(t.label)}</div><div class="kpi-v">${esc(t.value)}</div>${t.note ? `<div class="kpi-n">${esc(t.note)}</div>` : ''}</div>`).join('')}</div>`;

export const legend = (items: { label: string; color: string; value?: string | number }[]) =>
  `<div class="legend">${items.map((i) => `<span><i style="background:${i.color}"></i>${esc(i.label)}${i.value !== undefined ? ` <b>${esc(i.value)}</b>` : ''}</span>`).join('')}</div>`;

// One horizontal 100% bar split into parts (e.g. projects by status) + legend with counts / %.
export function svgShareBar(parts: { label: string; value: number; color: string }[]) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return '<p class="empty">ไม่มีข้อมูล</p>';
  const W = 680, H = 22;
  let x = 0;
  const segs = parts.filter((p) => p.value > 0).map((p) => {
    const w = (p.value / total) * W;
    const r = `<rect x="${x.toFixed(1)}" y="0" width="${Math.max(0, w - 2).toFixed(1)}" height="${H}" rx="4" fill="${p.color}"/>`;
    x += w;
    return r;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img">${segs}</svg>`
    + legend(parts.map((p) => ({ label: p.label, color: p.color, value: `${p.value} (${Math.round((p.value / total) * 100)}%)` })));
}

// Labelled horizontal bars (one series): label | bar | value. maxValue fixes the scale (e.g. 100 for %).
export function svgHBars(rows: { label: string; value: number; color: string; suffix?: string }[], maxValue?: number) {
  if (!rows.length) return '<p class="empty">ไม่มีข้อมูล</p>';
  const max = maxValue ?? Math.max(1, ...rows.map((r) => r.value));
  const LW = 200, BW = 400, RH = 22, W = LW + BW + 70;
  const H = rows.length * RH + 4;
  const body = rows.map((r, i) => {
    const y = i * RH + 4;
    const w = Math.max(r.value > 0 ? 3 : 0, (r.value / max) * BW);
    const label = r.label.length > 34 ? `${r.label.slice(0, 33)}…` : r.label;
    return `<text x="0" y="${y + 11}" font-size="11" fill="${INK}" dominant-baseline="middle">${esc(label)}</text>`
      + `<rect x="${LW}" y="${y + 4}" width="${BW}" height="12" rx="4" fill="#F1F5F9"/>`
      + `<rect x="${LW}" y="${y + 4}" width="${w.toFixed(1)}" height="12" rx="4" fill="${r.color}"/>`
      + `<text x="${LW + BW + 8}" y="${y + 11}" font-size="11" font-weight="700" fill="${INK}" dominant-baseline="middle">${esc(r.value)}${esc(r.suffix ?? '')}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">${body}</svg>`;
}

// Stacked columns (e.g. tasks per month by status) with y gridlines and a legend.
export function svgStackedColumns(cols: { label: string; parts: { value: number; color: string }[] }[], series: { label: string; color: string }[]) {
  const max = Math.max(1, ...cols.map((c) => c.parts.reduce((s, p) => s + p.value, 0)));
  const step = max <= 5 ? 1 : max <= 10 ? 2 : max <= 25 ? 5 : max <= 50 ? 10 : Math.ceil(max / 5 / 10) * 10;
  const top = Math.ceil(max / step) * step;
  const W = 680, H = 190, L = 34, B = 24, T = 8;
  const plotH = H - B - T, plotW = W - L - 8;
  const slot = plotW / cols.length, bw = Math.min(46, slot * 0.5);
  const y = (v: number) => T + plotH - (v / top) * plotH;
  let grid = '';
  for (let v = 0; v <= top; v += step) {
    grid += `<line x1="${L}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" stroke="${GRID}" stroke-width="1"/>`
      + `<text x="${L - 6}" y="${y(v)}" font-size="10" fill="${INK2}" text-anchor="end" dominant-baseline="middle">${v}</text>`;
  }
  const bars = cols.map((c, i) => {
    const x = L + slot * i + (slot - bw) / 2;
    let acc = 0;
    const segs = c.parts.filter((p) => p.value > 0).map((p) => {
      const y1 = y(acc + p.value), h = y(acc) - y1;
      acc += p.value;
      return `<rect x="${x.toFixed(1)}" y="${(y1 + 1).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, h - 2).toFixed(1)}" rx="3" fill="${p.color}"/>`;
    }).join('');
    const total = c.parts.reduce((s, p) => s + p.value, 0);
    return segs
      + (total ? `<text x="${(x + bw / 2).toFixed(1)}" y="${(y(total) - 6).toFixed(1)}" font-size="10" font-weight="700" fill="${INK}" text-anchor="middle">${total}</text>` : '')
      + `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 6}" font-size="11" fill="${INK2}" text-anchor="middle">${esc(c.label)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">${grid}${bars}</svg>` + legend(series);
}

// Side-by-side columns per category (e.g. per month: ทั้งหมด vs เสร็จแล้ว) — easier to read than a
// five-colour stack. Each bar carries its value on top; gridlines stay faint.
export function svgGroupedColumns(cols: { label: string; values: number[] }[], series: { label: string; color: string }[]) {
  const max = Math.max(1, ...cols.flatMap((c) => c.values));
  const step = max <= 5 ? 1 : max <= 10 ? 2 : max <= 25 ? 5 : max <= 50 ? 10 : Math.ceil(max / 5 / 10) * 10;
  const top = Math.ceil(max / step) * step;
  const W = 680, H = 170, L = 30, B = 24, T = 14;
  const plotH = H - B - T, plotW = W - L - 8;
  const slot = plotW / cols.length;
  const bw = Math.min(22, (slot * 0.6) / series.length), gap = 4;
  const groupW = series.length * bw + (series.length - 1) * gap;
  const y = (v: number) => T + plotH - (v / top) * plotH;
  let grid = '';
  for (let v = 0; v <= top; v += step) {
    grid += `<line x1="${L}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" stroke="${GRID}" stroke-width="1"/>`
      + `<text x="${L - 6}" y="${y(v)}" font-size="10" fill="${INK2}" text-anchor="end" dominant-baseline="middle">${v}</text>`;
  }
  const bars = cols.map((c, i) => {
    const x0 = L + slot * i + (slot - groupW) / 2;
    return c.values.map((v, k) => {
      const x = x0 + k * (bw + gap);
      const h = y(0) - y(v);
      return (v > 0 ? `<rect x="${x.toFixed(1)}" y="${y(v).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${series[k].color}"/>` : '')
        + (v > 0 ? `<text x="${(x + bw / 2).toFixed(1)}" y="${(y(v) - 4).toFixed(1)}" font-size="10" font-weight="700" fill="${INK}" text-anchor="middle">${v}</text>` : '');
    }).join('') + `<text x="${(L + slot * i + slot / 2).toFixed(1)}" y="${H - 6}" font-size="11" fill="${INK2}" text-anchor="middle">${esc(c.label)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">${grid}${bars}</svg>` + legend(series);
}

// A small inline progress bar for table cells.
export const progressCell = (pct: number, color = '#3B82F6'): Cell => ({
  html: `<span class="pbar"><span style="width:${Math.max(0, Math.min(100, pct))}%;background:${color}"></span></span> <b>${pct}%</b>`,
});

// The browser names the saved PDF after the page's title, so it's swapped for "<report> <dd-mm-yyyy>"
// (Buddhist year, the day it's saved) while the print dialog is open, then put back.
export function pdfFileName(base: string, now = new Date()) {
  return `${base} ${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear() + 543}`;
}
export function printWithFileName(w: globalThis.Window, fileName: string) {
  const original = document.title;
  document.title = fileName;
  w.document.title = fileName;
  const restore = () => { document.title = original; };
  window.addEventListener('focus', restore, { once: true });
  w.focus(); w.print();
  setTimeout(restore, 1000);
}

export interface ReportMeta { title: string; scopeText: string; preparedBy?: string; subtitle?: string }

export function printReport(metaOrTitle: ReportMeta | string, scopeTextArg: string | ReportSection[], sectionsArg?: ReportSection[]) {
  const meta: ReportMeta = typeof metaOrTitle === 'string' ? { title: metaOrTitle, scopeText: scopeTextArg as string } : metaOrTitle;
  const sections = (typeof metaOrTitle === 'string' ? sectionsArg : scopeTextArg) as ReportSection[];
  const { title, scopeText } = meta;
  const now = new Date();
  const printedAt = `${thDate(iso(now))} ${pad(now.getHours())}:${pad(now.getMinutes())} น.`;
  const docNo = `WWP-RPT-${now.getFullYear() + 543}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const doc = `<!doctype html><html lang="th"><head><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=Kanit:wght@300;400;500;600;700&display=swap" rel="stylesheet"><title>${esc(title)}</title><style>
    @page { size: A4; margin: 14mm 14mm 16mm; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; box-sizing: border-box; }
    h1, h2, h3, .brand { font-family: 'Kanit', sans-serif; }
    td, .kpi-v, .docmeta b { font-variant-numeric: tabular-nums; }
    body { font-family: 'Kanit', 'Leelawadee UI', Tahoma, sans-serif; color: ${INK}; font-size: 12px; line-height: 1.5; margin: 0; }
    .cover { border-bottom: 3px solid #0066FF; padding-bottom: 12px; margin-bottom: 14px; display: flex; justify-content: space-between; gap: 16px; }
    .brand { font-weight: 800; font-size: 13px; color: #0066FF; letter-spacing: .3px; }
    .conf { font-size: 10px; color: ${INK2}; border: 1px solid #CBD5E1; border-radius: 4px; padding: 2px 6px; display: inline-block; margin-top: 4px; }
    h1 { font-size: 22px; margin: 6px 0 2px; } .sub { color: ${INK2}; margin: 0; }
    .docmeta { font-size: 11px; color: ${INK2}; text-align: right; white-space: nowrap; } .docmeta b { color: ${INK}; }
    .scope { width: 100%; margin: 0 0 6px; } .scope td { border: 0; padding: 2px 0; } .scope td:first-child { width: 110px; color: ${INK2}; }
    h2 { font-size: 15px; margin: 22px 0 4px; padding-bottom: 4px; border-bottom: 1px solid #CBD5E1; page-break-after: avoid; }
    h2 .n { color: #0066FF; margin-right: 6px; }
    .lead { color: ${INK2}; margin: 0 0 8px; }
    section { page-break-inside: avoid; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; } th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #E5E7EB; vertical-align: middle; font-variant-numeric: tabular-nums; }
    th { background: #F1F5F9; font-weight: 700; font-size: 11px; color: #334155; } tr { page-break-inside: avoid; }
    .empty { color: #6F6F6F; }
    ul { margin: 4px 0 0; padding-left: 18px; } li { margin: 3px 0; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 8px 0; }
    .kpi { border: 1px solid #E2E8F0; border-radius: 8px; padding: 8px 10px; } .kpi-l { font-size: 11px; color: ${INK2}; }
    .kpi-v { font-size: 20px; font-weight: 800; } .kpi-n { font-size: 10.5px; color: ${INK2}; }
    .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 6px; font-size: 11px; color: ${INK2}; }
    .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; } .legend b { color: ${INK}; }
    .pbar { display: inline-block; width: 70px; height: 7px; border-radius: 4px; background: #F1F5F9; vertical-align: middle; overflow: hidden; }
    .pbar span { display: block; height: 100%; border-radius: 4px; }
    .tag { display: inline-block; font-size: 10.5px; font-weight: 700; border-radius: 4px; padding: 0 5px; }
    .risk { background: #FEE2E2; color: #B91C1C; } .ok { background: #DCFCE7; color: #15803D; } .warn { background: #FEF3C7; color: #92400E; }
    .summary { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 12px; }
    .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; } .grid2 h3 { font-size: 12.5px; margin: 6px 0 4px; }
    .sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 36px; text-align: center; page-break-inside: avoid; }
    .sign .line { border-top: 1px dotted #475569; margin: 40px 10px 4px; } .sign .role { color: ${INK2}; font-size: 11px; }
    .foot { margin-top: 20px; font-size: 10px; color: #6F6F6F; border-top: 1px solid #E5E7EB; padding-top: 6px; }
  </style></head><body>
    <div class="cover">
      <div>
        <div class="brand">WONG WORKPATH</div>
        <h1>${esc(title)}</h1>
        ${meta.subtitle ? `<p class="sub">${esc(meta.subtitle)}</p>` : ''}
        <span class="conf">เอกสารใช้ภายในองค์กร</span>
      </div>
      <div class="docmeta">เลขที่เอกสาร <b>${esc(docNo)}</b><br>วันที่ออกรายงาน <b>${esc(printedAt)}</b>${meta.preparedBy ? `<br>ผู้จัดทำ <b>${esc(meta.preparedBy)}</b>` : ''}</div>
    </div>
    <table class="scope"><tr><td>ขอบเขตข้อมูล</td><td><b>${esc(scopeText)}</b></td></tr></table>
    ${sections.map((s, i) => `<section><h2><span class="n">${i + 1}.</span>${esc(s.heading)}</h2>${s.lead ? `<p class="lead">${esc(s.lead)}</p>` : ''}${s.html}</section>`).join('')}
    <div class="sign">
      <div><div class="line"></div>ผู้จัดทำรายงาน<div class="role">${esc(meta.preparedBy ?? '')}&nbsp;</div><div class="role">วันที่ ....../....../......</div></div>
      <div><div class="line"></div>ผู้ตรวจสอบ<div class="role">&nbsp;</div><div class="role">วันที่ ....../....../......</div></div>
      <div><div class="line"></div>ผู้อนุมัติ<div class="role">&nbsp;</div><div class="role">วันที่ ....../....../......</div></div>
    </div>
    <p class="foot">รายงานนี้สร้างอัตโนมัติจากระบบ SYNCZAG ตามข้อมูล ณ วันที่ออกรายงาน · ตัวเลข "ล่าช้า" นับงานที่เลยกำหนดและยังไม่เสร็จ ณ วันออกรายงาน</p>
  </body></html>`;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const w = frame.contentWindow!;
  w.document.open(); w.document.write(doc); w.document.close();
  // Wait for the web fonts (Kanit) before printing, else the PDF uses a fallback face.
  setTimeout(() => {
    const ready = w.document.fonts?.ready ?? Promise.resolve();
    // Cap the wait so a blocked font server never stops the print dialog from opening.
    Promise.race([ready, new Promise((r) => setTimeout(r, 2500))]).then(() => {
      printWithFileName(w, pdfFileName(title));
      setTimeout(() => frame.remove(), 1000);
    });
  }, 50);
}

export { isOpen, isOverdue, inReview, needsRevision, isApproved };
