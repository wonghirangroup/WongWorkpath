import { useMemo } from 'react';
import { useAppData } from '../../context/AppDataContext';
import { isOwner, resolveValidIds } from '../../lib/ownership';
import { displayName } from '../projectBoard/CreateProjectModal';
import PendingRequestCard from '../projectBoard/PendingRequestCard';
import { CARD, CARD_H, CARD_SUB, CARD_TITLE } from '../ui/wp';

/** Pending edit/delete requests on projects I own or tasks I'm assigned to (same rule as before). */
export function usePendingChangeRequests() {
  const { changeRequests, projects, projectTasks, employees, currentUser } = useAppData();
  const me = currentUser?.id ?? '';
  return useMemo(() => {
    const projectById = new Map(projects.map((p) => [p.id, p]));
    return changeRequests.filter((r) => {
      if (r.status !== 'pending') return false;
      if (r.entityType === 'project') {
        const project = projectById.get(r.entityId);
        if (!project) return false;
        const owners = resolveValidIds(project.ownerEmployeeIds, employees);
        return owners.length > 0 && isOwner(owners, me);
      }
      const task = projectTasks.find((t) => t.id === r.entityId);
      if (!task) return false;
      const assignees = resolveValidIds(task.assigneeEmployeeIds, employees);
      return assignees.length > 0 && isOwner(assignees, me);
    });
  }, [changeRequests, projects, projectTasks, employees, me]);
}

// "คำขอแก้ไข / ลบ ที่รอคุณ" — one place for these (redesign 2569-11-24): the รออนุมัติ page for
// executives, หน้าของฉัน for everyone else. Renders nothing when there are none.
export default function ChangeRequestQueue() {
  const { projects, projectTasks, employees, handleDecideChangeRequest } = useAppData();
  const requests = usePendingChangeRequests();
  if (requests.length === 0) return null;
  return (
    <section className={CARD}>
      <div className={CARD_H}><div><h2 className={CARD_TITLE}>คำขอแก้ไข / ลบ ที่รอคุณ</h2><p className={CARD_SUB}>{requests.length} รายการ · คนในทีมขอแก้หรือลบงาน/โครงการที่คุณรับผิดชอบ</p></div></div>
      <div className="px-[18px] pb-4 space-y-3">
        {requests.map((request) => {
          const project = request.entityType === 'project' ? projects.find((p) => p.id === request.entityId) : undefined;
          const task = request.entityType === 'project_task' ? projectTasks.find((t) => t.id === request.entityId) : undefined;
          const requester = request.requestedBy ? employees.find((e) => e.id === request.requestedBy) : undefined;
          return (
            <PendingRequestCard
              key={request.id}
              request={request}
              entityTitle={project?.title ?? task?.title ?? (request.entityType === 'project' ? 'โครงการ' : 'งาน')}
              requesterLabel={requester ? displayName(requester) : 'ไม่ทราบผู้ใช้งาน'}
              canDecide
              onDecide={(decision, note) => handleDecideChangeRequest(request.id, decision, note)}
            />
          );
        })}
      </div>
    </section>
  );
}
