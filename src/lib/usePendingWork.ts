import { useMemo } from 'react';
import { useAppData } from '../context/AppDataContext';
import { isHandedOverStandalone, isPendingTask } from './pendingWork';
import { hasNews } from './taskNews';

/** Where the red "งานค้าง" number on จัดการงานและโครงการ comes from: per project, งานทั้งหมด (loose), งานส่วนตัว. */
export function usePendingTasks() {
  const { projectTasks, currentUser, taskNews } = useAppData();
  return useMemo(() => {
    const me = currentUser?.id ?? '';
    const isExec = currentUser?.accountType === 'executive';
    const byProject = new Map<string, number>();
    let inProjects = 0, loose = 0, priv = 0;
    for (const t of projectTasks) {
      // งานค้าง OR something new I haven't opened yet (จุดแดง 22 ธ.ค.) — counted once per task
      if (!me || !(isPendingTask(t, me, isExec) || hasNews(taskNews[t.id]))) continue;
      if (t.projectId) { inProjects++; byProject.set(t.projectId, (byProject.get(t.projectId) ?? 0) + 1); }
      else if (t.visibility === 'private') priv++;
      else if (!isHandedOverStandalone(t)) loose++; // งานมอบหมาย counts on its own menu
    }
    return { byProject, inProjects, loose, priv };
  }, [projectTasks, currentUser, taskNews]);
}
