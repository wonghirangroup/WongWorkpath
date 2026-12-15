import { useMemo } from 'react';
import { useAppData } from '../context/AppDataContext';
import { isPendingTask } from './pendingWork';

/** Where the red "งานค้าง" number on จัดการงานและโครงการ comes from: per project, งานทั้งหมด (loose), งานส่วนตัว. */
export function usePendingTasks() {
  const { projectTasks, currentUser } = useAppData();
  return useMemo(() => {
    const me = currentUser?.id ?? '';
    const isExec = currentUser?.accountType === 'executive';
    const byProject = new Map<string, number>();
    let inProjects = 0, loose = 0, priv = 0;
    for (const t of projectTasks) {
      if (!me || !isPendingTask(t, me, isExec)) continue;
      if (t.projectId) { inProjects++; byProject.set(t.projectId, (byProject.get(t.projectId) ?? 0) + 1); }
      else if (t.visibility === 'private') priv++;
      else loose++;
    }
    return { byProject, inProjects, loose, priv };
  }, [projectTasks, currentUser]);
}
