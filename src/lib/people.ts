import type { Employee } from '../types';

// How a person is named on screen: their nickname, else their name. (Avatar colours still go by emp.name — CLAUDE.md §9.7.)
// Lives here, not in CreateProjectModal, so screens that only need a name don't download that form (2569-12-03).
export function displayName(emp: Employee): string {
  return emp.nickname || emp.name;
}
