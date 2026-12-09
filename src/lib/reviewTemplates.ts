import { useEffect, useSyncExternalStore } from 'react';
import { ApiError, authFetch, API_BASE_URL } from './api';

// แม่แบบการส่งงาน (2569-12-01) — server/routes/review-templates.ts. A template only says who reviews; the
// executive step comes from the 🚩 flag on a task. Loaded once per tab and shared by the template page and
// the new-project wizard; every change refreshes the shared list.

export interface ReviewStep { label: string; role: 'work' | 'review' }
// ใครตรวจ (sql/070): pick = the person adding the task chooses · none · head = the doer's ฝ่าย head (deputy if none) · fixed = reviewerIds
export type ReviewerMode = 'pick' | 'none' | 'head' | 'fixed';
export interface ReviewTemplate { id: string; name: string; department: string | null; steps: ReviewStep[]; isDefault: boolean; projectCount: number;
  reviewerMode: ReviewerMode; reviewerIds: string[]; autoFlag: boolean; taskCount: number }
export type ReviewTemplateInput = { name: string; department: string | null; steps: ReviewStep[]; reviewerMode: ReviewerMode; reviewerIds: string[]; autoFlag: boolean };
export const REVIEWER_MODE_LABEL: Record<ReviewerMode, string> = { pick: 'คนเพิ่มงานเลือกเอง', head: 'หัวหน้าฝ่ายของคนทำ', fixed: 'คนที่ระบุไว้', none: 'ไม่มีผู้ตรวจ' };

let list: ReviewTemplate[] | null = null;
let loading: Promise<void> | null = null;
let failed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

async function jsonOrThrow(res: Response, fallback: string) {
  const data = res.status === 204 ? null : await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as { message?: string } | null)?.message ?? fallback, res.status);
  return data;
}

export function reloadReviewTemplates(): Promise<void> {
  loading = authFetch(`${API_BASE_URL}/api/review-templates`)
    .then((res) => jsonOrThrow(res, 'โหลดแม่แบบไม่สำเร็จ'))
    .then((data) => { list = data as ReviewTemplate[]; failed = false; })
    .catch(() => { failed = true; if (!list) list = []; })
    .finally(() => { loading = null; emit(); });
  return loading;
}

const snapshot = () => list;
/** All templates (null while the first load is running). */
export function useReviewTemplates(): { templates: ReviewTemplate[] | null; failed: boolean } {
  const templates = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, snapshot, snapshot);
  useEffect(() => { if (!list && !loading) void reloadReviewTemplates(); }, []);
  return { templates, failed };
}

export async function createReviewTemplate(input: ReviewTemplateInput): Promise<ReviewTemplate> {
  const res = await authFetch(`${API_BASE_URL}/api/review-templates`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  const t = (await jsonOrThrow(res, 'สร้างแม่แบบไม่สำเร็จ')) as ReviewTemplate;
  await reloadReviewTemplates();
  return t;
}
export async function updateReviewTemplate(id: string, input: ReviewTemplateInput): Promise<ReviewTemplate> {
  const res = await authFetch(`${API_BASE_URL}/api/review-templates/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  const t = (await jsonOrThrow(res, 'บันทึกแม่แบบไม่สำเร็จ')) as ReviewTemplate;
  await reloadReviewTemplates();
  return t;
}
export async function deleteReviewTemplate(id: string): Promise<void> {
  const res = await authFetch(`${API_BASE_URL}/api/review-templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await jsonOrThrow(res, 'ลบแม่แบบไม่สำเร็จ');
  await reloadReviewTemplates();
}

/** Templates someone in this ฝ่าย can use: their ฝ่าย's own, then the ones for every ฝ่าย (default first). */
export function templatesForDivision(all: ReviewTemplate[], division: string | undefined): ReviewTemplate[] {
  return [...all.filter((t) => t.department === null), ...all.filter((t) => division && t.department === division)]
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}
