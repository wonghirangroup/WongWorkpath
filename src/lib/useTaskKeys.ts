import { useMemo } from 'react';
import { useAppData } from '../context/AppDataContext';
import { buildTaskKeys } from './taskKey';

/** Task id → "GS-3" style key for every loaded task (see taskKey.ts). */
export function useTaskKeys(): Map<string, string> {
  const { projectTasks, projects } = useAppData();
  return useMemo(() => buildTaskKeys(projectTasks, new Map(projects.map((p) => [p.id, p]))), [projectTasks, projects]);
}
