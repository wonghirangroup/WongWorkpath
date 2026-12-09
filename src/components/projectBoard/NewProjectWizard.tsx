import { useNavigate } from 'react-router-dom';
import { useAppData } from '../../context/AppDataContext';
import CreateProjectModal from './CreateProjectModal';

// "สร้างโครงการใหม่" from anywhere — ข้อมูลโครงการ → ตรวจสอบ (CreateProjectModal), then opens the new project.
// No แม่แบบการส่งงาน step any more (ผู้ใช้ 2569-12-09): รูปแบบการส่งงาน is picked per task in เพิ่มงาน (sql/070).

interface NewProjectWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated?: (message: string) => void; // for the caller's own success toast
}

export default function NewProjectWizard({ isOpen, onClose, onCreated }: NewProjectWizardProps) {
  const {
    projects, employees, currentUser, customProjectStatuses, customProjectTypes,
    handleAddProject, handleAddCustomProjectType, handleDeleteCustomProjectType, setTaskSelectedProjectId,
  } = useAppData();
  const navigate = useNavigate();
  const close = () => onClose();

  // Next project code preview: {abbr}-{BE yy}-{type}-{running number for the year}.
  const getNextCodePreview = (abbreviation: string, type: string | null) => {
    if (!abbreviation || !type) return 'จะสร้างอัตโนมัติ';
    const yy = String((new Date().getFullYear() + 543) % 100).padStart(2, '0');
    const yearCodePattern = new RegExp(`-${yy}-[A-Za-z]+-(\\d+)$`);
    const seq = projects.map((p) => Number(p.code.match(yearCodePattern)?.[1])).filter((n) => !Number.isNaN(n));
    return `${abbreviation}-${yy}-${type}-${String((seq.length ? Math.max(...seq) : 0) + 1).padStart(3, '0')}`;
  };

  return (
    <>
      <CreateProjectModal
        isOpen={isOpen}
        onClose={close}
        wizard={{
          division: currentUser?.division ?? '',
          accent: '#0041B8',
          onBack: close,
        }}
        getNextCodePreview={getNextCodePreview}
        onCreate={(payload) => handleAddProject({ ...payload, createdBy: currentUser?.id ?? '' })}
        onCreated={(title, folderCreated, id) => {
          onCreated?.(folderCreated ? `สร้างโครงการ "${title}" และโฟลเดอร์เอกสารสำเร็จแล้ว` : `สร้างโครงการ "${title}" สำเร็จแล้ว`);
          close();
          // Land straight in the new project, which now follows the picked template.
          if (id) { setTaskSelectedProjectId(id); navigate('/tasks'); }
        }}
        employees={employees}
        existingTitles={projects.map((p) => p.title)}
        customStatuses={customProjectStatuses}
        customTypes={customProjectTypes}
        onAddCustomType={handleAddCustomProjectType}
        onDeleteCustomType={handleDeleteCustomProjectType}
        projects={projects}
      />
    </>
  );
}
