import { useSyncExternalStore } from 'react';
import type { ProjectTaskItem } from '../components/projectBoard/types';

// ONE way to open a task, from anywhere (redesign 2569-11-24): the task popup (components/projectBoard/
// TaskPopup.tsx, mounted once in AppLayout). Replaces the full task page, the separate /tasks?work=
// route page, the send/review windows and the calendar's own task window.
//
// The project page registers what it can do with a task (edit / delete / add a subtask) while it is
// mounted; elsewhere those actions just aren't offered and the popup links to the project instead.

export interface TaskPopupActions {
  projectId: string;
  onEdit: (t: ProjectTaskItem) => void;
  onDelete: (t: ProjectTaskItem) => void;
  onAddSubtask: (t: ProjectTaskItem) => void;
}

let current: string | null = null;
let actions: TaskPopupActions | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openTaskPopup(taskId: string) { current = taskId; emit(); }
export function closeTaskPopup() { current = null; emit(); }
export function setTaskPopupActions(next: TaskPopupActions | null) { actions = next; emit(); }

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function useTaskPopupId(): string | null { return useSyncExternalStore(subscribe, () => current); }
export function useTaskPopupActions(): TaskPopupActions | null { return useSyncExternalStore(subscribe, () => actions); }

// Open a task scrolled to one part of it — the LINE card's รับทราบ button lands on the รับทราบ box (TaskAck.tsx).
// Consumed once by that part; forgotten after 20 s if the task never opens.
let focus: { taskId: string; part: 'ack' | 'delete'; until: number } | null = null;
export function requestTaskFocus(taskId: string, part: 'ack' | 'delete') { focus = { taskId, part, until: Date.now() + 20_000 }; }
export function takeTaskFocus(taskId: string, part: 'ack' | 'delete'): boolean {
  if (!focus || focus.taskId !== taskId || focus.part !== part || Date.now() > focus.until) return false;
  focus = null;
  return true;
}
