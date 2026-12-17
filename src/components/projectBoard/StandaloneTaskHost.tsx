import { lazy, Suspense, useState, useSyncExternalStore } from 'react';
import { useAppData } from '../../context/AppDataContext';
// Loaded on first use, not with the first page (2569-12-03) — then kept mounted so closing still animates.
const AddTaskModal = lazy(() => import('./AddTaskModal'));
import { displayName } from '../../lib/people';

// งานเดี่ยว (2569-11-30): the add-task form for a task outside any project, opened from anywhere —
// "สร้างใหม่ → งาน", the "งานส่วนตัว" tab ("จดงานส่วนตัว"), or ✎ on a งานเดี่ยว's popup. Mounted once in AppLayout.

type Req = { private?: boolean; delegate?: boolean; editTaskId?: string } | null;
// Keep the listener set on globalThis so Vite HMR never splits openStandaloneTask() from the mounted host.
const STORE_KEY = '__wwp_standalone_task_store__';
interface Store { req: Req; listeners: Set<() => void> }
const store: Store = ((globalThis as Record<string, unknown>)[STORE_KEY] as Store | undefined)
  ?? (((globalThis as Record<string, unknown>)[STORE_KEY] = { req: null, listeners: new Set<() => void>() }) as Store);
const emit = () => store.listeners.forEach((l) => l());
export function openStandaloneTask(opts: { private?: boolean; delegate?: boolean; editTaskId?: string } = {}) { store.req = opts; emit(); }
const close = () => { store.req = null; emit(); };
const subscribe = (l: () => void) => { store.listeners.add(l); return () => { store.listeners.delete(l); }; };

export default function StandaloneTaskHost() {
  const open = useSyncExternalStore(subscribe, () => store.req);
  const [used, setUsed] = useState(false);
  if (open && !used) setUsed(true);
  const { currentUser, employees, projectTasks, documents, changeRequests, handleAddProjectTask, handleUpdateProjectTask, handleAddMeeting, handleAddDocument, handleRequestChange } = useAppData();
  if (!currentUser || !used) return null;
  const editing = open?.editTaskId ? projectTasks.find((t) => t.id === open.editTaskId) : undefined;
  return (
    <Suspense fallback={null}>
    <AddTaskModal
      standalone
      delegateMode={Boolean(open?.delegate)}
      defaultPrivate={Boolean(open?.private)}
      initialMode="task"
      isOpen={Boolean(open)}
      onClose={close}
      onSave={handleAddProjectTask}
      onUpdateTask={handleUpdateProjectTask}
      onAddMeeting={handleAddMeeting}
      onCreateFolder={async () => ''} // a งานเดี่ยว has no project folder (the form hides that option)
      documents={documents}
      onAddDocument={handleAddDocument}
      currentUserName={displayName(currentUser)}
      tasks={projectTasks}
      projectId=""
      employees={employees}
      currentUserId={currentUser.id}
      isExecutive={currentUser.accountType === 'executive'}
      editingTask={editing}
      changeRequests={changeRequests}
      onRequestChange={handleRequestChange}
    />
    </Suspense>
  );
}
