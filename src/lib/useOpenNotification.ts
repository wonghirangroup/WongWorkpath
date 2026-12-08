import { useNavigate } from 'react-router-dom';
import { useAppData } from '../context/AppDataContext';
import { Notification } from '../types';
import { buildDetail, notificationTarget } from './notificationDetail';

// กดแจ้งเตือน = ไปหน้านั้นเลย (ผู้ใช้ 2569-12-08): the task (popup), meeting or project the notification is about.
// Only when there's nothing to go to does it open the notification's own reading page (as before).
export function useOpenNotification() {
  const navigate = useNavigate();
  const { projects, projectTasks, employees, documents, meetings, handleMarkNotificationRead, setTaskSelectedProjectId } = useAppData();
  return (n: Notification) => {
    if (!n.read) handleMarkNotificationRead(n.id);
    const d = buildDetail(n, { projects, projectTasks, employees, documents });
    const to = notificationTarget(d, { projectTasks, meetings });
    if (to) {
      if (d.project && to.startsWith('/tasks')) setTaskSelectedProjectId(d.project.id);
      navigate(to);
      return;
    }
    navigate(`/notifications/${encodeURIComponent(n.id)}`, { state: { dir: 'forward' } });
  };
}
