import EmployeeManagement, { EmployeeSection } from '../components/EmployeeManagement';
import EmployeeDirectory from '../components/EmployeeDirectory';
import { useAppData } from '../context/AppDataContext';
import { canManageEmployees } from '../lib/permissions';
import { useSearchParams } from 'react-router-dom';

// admin/superadmin reach each section from its own sidebar menu (2569-12-01); executives keep the tabs.
export default function EmployeesPage({ section }: { section?: EmployeeSection }) {
  const [params] = useSearchParams();
  const { employees, auditLogs, currentUser, orgDivisions, handleAddEmployee, handleUpdateEmployee, handleDeleteEmployee } = useAppData();

  if (!currentUser || !canManageEmployees(currentUser)) {
    return <EmployeeDirectory employees={employees.filter((e) => e.isActive !== false)} orgDivisions={orgDivisions} currentUserId={currentUser?.id} />;
  }

  return (
    <EmployeeManagement
      employees={employees}
      auditLogs={auditLogs}
      currentUserId={currentUser?.id}
      onAddEmployee={handleAddEmployee}
      onUpdateEmployee={handleUpdateEmployee}
      onDeleteEmployee={handleDeleteEmployee}
      section={currentUser.accountType === 'admin' || currentUser.accountType === 'superadmin' ? (section === 'org' && (params.get('view') === 'heads' || params.get('view') === 'companies') ? params.get('view') as 'heads' | 'companies' : section ?? 'employees') : undefined}
    />
  );
}
