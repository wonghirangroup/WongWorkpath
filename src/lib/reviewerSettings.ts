import { useEffect, useSyncExternalStore } from 'react';
import { fetchReviewerSettings, saveMyReviewers, saveReviewerSettings, type MyReviewers, type ReviewerSettings } from './api';
import type { Employee } from '../types';
import type { ProjectRow } from '../components/projectBoard/types';

// ตั้งค่า → ผู้ตรวจงาน (2569-12-09): loaded once per tab, shared by the settings page and the add-task form.

let value: ReviewerSettings | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function reloadReviewerSettings(): Promise<void> {
  loading = fetchReviewerSettings()
    .then((v) => { value = v; })
    .catch(() => { if (!value) value = { executiveIds: [], delegates: [] }; })
    .finally(() => { loading = null; emit(); });
  return loading;
}

const snapshot = () => value;
export function useReviewerSettings(): ReviewerSettings | null {
  const v = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, snapshot, snapshot);
  useEffect(() => { if (!value && !loading) void reloadReviewerSettings(); }, []);
  return v;
}

export async function updateMyReviewers(next: MyReviewers): Promise<ReviewerSettings> {
  value = await saveMyReviewers(next);
  emit();
  return value;
}

export async function updateReviewerSettings(next: ReviewerSettings): Promise<ReviewerSettings> {
  value = await saveReviewerSettings({ executiveIds: next.executiveIds, delegates: next.delegates });
  emit();
  return value;
}

const activeExecutives = (employees: Employee[]) => employees.filter((e) => e.accountType === 'executive' && e.isActive !== false);

/** Who a new task in this project goes to for review, first that applies: my own pick for this project → my own
 *  default (ผู้ตรวจของฉัน) → the project's delegate → the executives picked in ผู้ตรวจงาน → every active executive. */
export function defaultReviewersFor(project: Pick<ProjectRow, 'id' | 'approvalDelegateId'> | undefined, settings: ReviewerSettings | null, employees: Employee[]): string[] {
  if (!project) return [];
  const active = new Set(employees.filter((e) => e.isActive !== false).map((e) => e.id));
  const live = (ids: string[] | undefined) => (ids ?? []).filter((id) => active.has(id));
  const mineHere = live(settings?.mine?.projects.find((p) => p.projectId === project.id)?.reviewerIds);
  if (mineHere.length) return mineHere;
  const mineDefault = live(settings?.mine?.defaultIds);
  if (mineDefault.length) return mineDefault;
  if (project.approvalDelegateId && active.has(project.approvalDelegateId)) return [project.approvalDelegateId];
  const picked = (settings?.executiveIds ?? []).filter((id) => active.has(id));
  return picked.length ? picked : activeExecutives(employees).map((e) => e.id);
}
