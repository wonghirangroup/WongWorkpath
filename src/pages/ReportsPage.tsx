import ReportsOverview from '../components/ReportsOverview';
import MyReport from '../components/reports/MyReport';
import ExecReportExtra from '../components/reports/ExecReportExtra';
import { useAppData } from '../context/AppDataContext';

// Reports by role (mockup 2569-11-24): ผู้บริหาร = company-wide ภาพรวม / รายงาน + ผลงานรายฝ่าย /
// ภาระงานรายคน / การอนุมัติ · everyone else = รายงานของฉัน.
export default function ReportsPage() {
  const { currentUser } = useAppData();
  if (currentUser?.accountType !== 'executive') return <MyReport />;
  return (
    <div className="space-y-3.5">
      <ReportsOverview />
      <ExecReportExtra />
    </div>
  );
}
