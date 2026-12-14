import { useEffect, useSyncExternalStore } from 'react';
import { fetchReviewerSettings, saveProjectReviewers, type ReviewerSettings } from './api';
import type { Employee } from '../types';
import type { ProjectRow } from '../components/projectBoard/types';

// ผู้ตรวจงานของโครงการ (ตั้งค่าโครงการ, 2569-12-09): loaded once per tab, shared by the project settings
// modal and the add-task form.

let value: ReviewerSettings | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function reloadReviewerSettings(): Promise<void> {
  loading = fetchReviewerSettings()
    .then((v) => { value = v; })
    .catch(() => { if (!value) value = { projects: {} }; })
    .finally(() => { loading = null; emit(); });
  return loading;
}

const snapshot = () => value;
export function useReviewerSettings(): ReviewerSettings | null {
  const v = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, snapshot, snapshot);
  useEffect(() => { if (!value && !loading) void reloadReviewerSettings(); }, []);
  return v;
}

export async function updateProjectReviewers(projectId: string, reviewerIds: string[]): Promise<void> {
  value = await saveProjectReviewers(projectId, reviewerIds);
  emit();
}

/** Who a new task in this project goes to for review, first that applies: the project's ผู้ตรวจงาน
 *  (ตั้งค่าโครงการ) → its ผู้รับผิดชอบหลัก → nobody. Never the executives by default (ผู้ใช้ 14 ธ.ค. 2569):
 *  they review tasks that are flagged 🚩. The form drops the doer, so an owner doing it alone closes it themselves. */
export function defaultReviewersFor(project: Pick<ProjectRow, 'id' | 'ownerEmployeeIds'> | undefined, settings: ReviewerSettings | null, employees: Employee[]): string[] {
  if (!project) return [];
  const active = new Set(employees.filter((e) => e.isActive !== false).map((e) => e.id));
  const set = (settings?.projects?.[project.id] ?? []).filter((id) => active.has(id));
  if (set.length) return set;
  return (project.ownerEmployeeIds ?? []).filter((id) => active.has(id));
}
