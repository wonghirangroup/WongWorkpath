import type { WorkflowKind } from '../components/projectBoard/workTemplates';
import { useAppData } from '../context/AppDataContext';
import { useReviewTemplates } from './reviewTemplates';

// Which แม่แบบการส่งงาน a project was created from. Since 2569-12-01 it's stored on the project
// (project.template_id, server sql/055) — everyone sees it; the old localStorage preview is gone.
// New templates only say who reviews, so `workflow` stays empty and the old template-driven task route
// (single_submit / handoff in lib/taskWorkflow.ts) is not switched on for new projects.

export interface ProjectTemplateInfo {
  workflow?: WorkflowKind; // legacy route engine only — never set for templates from the database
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

// Task-level submission template that matches a project template (lib/taskWorkflow.ts).
export function taskTemplateFor(info: ProjectTemplateInfo | undefined): 'single_submit' | 'handoff' | '' {
  if (!info?.workflow) return '';
  return info.workflow === 'single' ? 'single_submit' : info.workflow === 'handoff' ? 'handoff' : '';
}
