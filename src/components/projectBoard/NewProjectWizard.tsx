import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppData } from '../../context/AppDataContext';
import CreateProjectModal from './CreateProjectModal';
import TemplatePickerModal, { TemplateSelection, selectionSteps, selectionTitle } from './TemplatePickerModal';

// "สร้างโครงการใหม่" from anywhere — one 4-step flow:
//   1 แผนก → 2 เลือก Template (TemplatePickerModal) → 3 ข้อมูลโครงการ → 4 ตรวจสอบ (CreateProjectModal)
// then opens the new project. The picked แม่แบบการส่งงาน is stored on the project (templateId, server sql/055).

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
  const [stage, setStage] = useState<'pick' | 'form'>('pick');
  const [picked, setPicked] = useState<TemplateSelection | null>(null);
  const [department, setDepartment] = useState('');
  // Bumped on every close so the next open starts again from step 1 with nothing left over.
  const [round, setRound] = useState(0);

  const close = () => { setStage('pick'); setPicked(null); setRound((r) => r + 1); onClose(); };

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
      <TemplatePickerModal
        key={round}
        isOpen={isOpen && stage === 'pick'}
        onClose={close}
        onPick={(selection, dept) => { setPicked(selection); setDepartment(dept); setStage('form'); }}
        userDivision={currentUser?.division}
      />
      <CreateProjectModal
        isOpen={isOpen && stage === 'form'}
        onClose={close}
        wizard={{
          division: department,
          templateName: picked ? selectionTitle(picked) : 'ทั่วไป (ไม่ใช้ Template)',
          templateSteps: picked ? selectionSteps(picked) : [],
          accent: '#0041B8',
          onBack: () => setStage('pick'),
        }}
        getNextCodePreview={getNextCodePreview}
        onCreate={(payload) => handleAddProject({ ...payload, createdBy: currentUser?.id ?? '', templateId: picked?.id })}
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
