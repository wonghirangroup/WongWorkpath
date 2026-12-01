import { FileText } from 'lucide-react';
import { useProjectTemplate } from '../../lib/projectTemplates';

// Which แม่แบบการส่งงาน a project was created from (project.template_id, 2569-12-01). "ทั่วไป" = created
// without one (or before templates were stored).
export default function TemplateBadge({ projectId }: { projectId: string; compact?: boolean }) {
  const info = useProjectTemplate(projectId);
  return (
    <span className="inline-flex items-center gap-1.5 max-w-full text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-[#515151] whitespace-nowrap">
      <FileText size={13} className="shrink-0" /> <span className="truncate">{info ? info.name : 'ทั่วไป'}</span>
    </span>
  );
}
