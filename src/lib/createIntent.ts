// "สร้างใหม่ → งาน" picks a project, opens it, and the project page then opens its add-task form.
// The request is kept here (in memory, one shot) because the project page mounts after navigation.
let pendingAddTask: string | null = null;

export function requestAddTask(projectId: string) {
  pendingAddTask = projectId;
}

/** True once for the project that was asked for; clears the request. */
export function consumeAddTask(projectId: string): boolean {
  if (pendingAddTask !== projectId) return false;
  pendingAddTask = null;
  return true;
}
