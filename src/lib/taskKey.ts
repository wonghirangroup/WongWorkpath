import { ProjectRow, ProjectTaskItem } from '../components/projectBoard/types';

// Jira-style task keys (mockup 2569-11-24): a short project prefix + the task's running number inside
// its project, e.g. "GS-3". Not stored in the DB yet — derived the same way on every screen:
//  · prefix = initials of the first two Latin words of the project title ("Grow store" → GS),
//    otherwise "P" + the number at the end of the project code (WP-69-P-003 → P003)
//  · number = order of creation within the project (numeric id order), starting at 1.
// ⚠️ When the backend stores a real key, use that instead (a deleted task shifts later numbers here).

export function projectKeyPrefix(p: Pick<ProjectRow, 'title' | 'code'> | undefined): string {
  if (!p) return 'T';
  const words = p.title.match(/[A-Za-z][A-Za-z0-9]*/g) ?? [];
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  const tail = p.code?.match(/(\d+)\s*$/)?.[1];
  return tail ? `P${tail}` : 'P';
}

const byCreation = (a: ProjectTaskItem, b: ProjectTaskItem) => {
  const na = Number(a.id), nb = Number(b.id);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a.id.localeCompare(b.id);
};

/** id → key for every task, computed once per task list. */
export function buildTaskKeys(tasks: ProjectTaskItem[], projectById: Map<string, ProjectRow>): Map<string, string> {
  const groups = new Map<string, ProjectTaskItem[]>();
  for (const t of tasks) groups.set(t.projectId, [...(groups.get(t.projectId) ?? []), t]);
  const out = new Map<string, string>();
  for (const [pid, list] of groups) {
    const prefix = pid ? projectKeyPrefix(projectById.get(pid)) : 'JOB';
    [...list].sort(byCreation).forEach((t, i) => out.set(t.id, `${prefix}-${i + 1}`));
  }
  return out;
}
