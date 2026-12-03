import { useAppData } from '../context/AppDataContext';
import { useReviewTemplates } from './reviewTemplates';

// Which แม่แบบการส่งงาน a project was created from. Since 2569-12-01 it's stored on the project
// (project.template_id, server sql/055) — everyone sees it; the old localStorage preview is gone.
// Templates only say who reviews (the old task route engine was removed 2569-12-03).

export interface ProjectTemplateInfo {
  templateId?: string;
  name: string;
  department?: string;
}

export function useProjectTemplate(projectId: string | undefined): ProjectTemplateInfo | undefined {
  const { projects } = useAppData();
  const { templates } = useReviewTemplates();
  const id = projectId ? projects.find((p) => p.id === projectId)?.templateId : undefined;
  if (!id) return undefined;
  const t = templates?.find((x) => x.id === id);
  return { templateId: id, name: t?.name ?? 'แม่แบบที่ถูกลบแล้ว', department: t?.department ?? undefined };
}
