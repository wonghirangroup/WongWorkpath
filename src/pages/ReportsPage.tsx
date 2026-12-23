import { useSearchParams } from 'react-router-dom';
import ReportsOverview from '../components/ReportsOverview';
import MyReport from '../components/reports/MyReport';
import ExecReportExtra from '../components/reports/ExecReportExtra';
import WorkTimingView from '../components/reports/WorkTimingView';
import { TabFade } from '../components/Motion';
import { useAppData } from '../context/AppDataContext';
import GlassSegment from '../components/ui/GlassSegment';

// Reports by role (mockup 2569-11-24): ผู้บริหาร = company-wide ภาพรวม / รายงาน + ผลงานรายฝ่าย /
// ภาระงานรายคน / การอนุมัติ · everyone else = รายงานของฉัน.
// Second tab "ระยะเวลาการทำงาน" (mockup v101, 2569-12-03) for every role — ?tab=time links straight to it.
export default function ReportsPage() {
  const { currentUser } = useAppData();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'time' ? 'time' : 'sum';
  const exec = currentUser?.accountType === 'executive';
  const tabs = [{ v: 'sum', l: exec ? 'ภาพรวม / รายงาน' : 'รายงานของฉัน' }, { v: 'time', l: 'ระยะเวลาการทำงาน' }];
  return (
    <div className="space-y-3.5">
      <GlassSegment role="tablist" aria-label="รายงาน" className="inline-flex gap-1 p-1 rounded-[11px] bg-soft border border-line">
        {tabs.map((o) => (
          <button key={o.v} type="button" role="tab" aria-selected={tab === o.v}
            onClick={() => setParams(o.v === 'time' ? { tab: 'time' } : {}, { replace: true })}
            className={`h-8 px-3 rounded-lg text-[13px] font-semibold transition-colors ${tab === o.v ? 'text-brand-ink' : 'text-ink-2 hover:text-ink cursor-pointer'}`}>{o.l}</button>
        ))}
      </GlassSegment>
      <TabFade swapKey={tab}>
        {tab === 'time' ? <WorkTimingView /> : exec ? (
          <div className="space-y-3.5">
            <ReportsOverview />
            <ExecReportExtra />
          </div>
        ) : <MyReport />}
      </TabFade>
    </div>
  );
}
