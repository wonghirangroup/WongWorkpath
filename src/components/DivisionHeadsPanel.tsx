import { useMemo, useState } from 'react';
import { useAppData } from '../context/AppDataContext';
import { ApiError } from '../lib/api';
import PeoplePicker from './ui/PeoplePicker';
import { CARD, CARD_H, CARD_TITLE } from './ui/wp';
import { Employee } from '../types';

// โครงสร้างองค์กร → หัวหน้าฝ่าย (superadmin/ผู้บริหาร, 2569-12-01). Each ฝ่าย gets a head and an optional
// deputy; when an executive sends work to a ฝ่าย (มอบให้หัวหน้าฝ่าย) they choose which of the two gets it.
// Saved on pick. (The leave box was cut the same day — the executive picks the deputy themselves.)
export default function DivisionHeadsPanel() {
  const { orgDivisions, employees, currentUser, handleSetDivisionHeads } = useAppData();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const staff = useMemo(() => employees.filter((e) => e.accountType !== 'executive'), [employees]);
  const divOf = (e: Employee) => e.division || e.department || '';

  const setHeads = async (division: string, head: string | null, deputy: string | null) => {
    setBusy(division); setError('');
    try { await handleSetDivisionHeads(division, head, deputy); }
    catch (err) { setError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'); }
    finally { setBusy(''); }
  };
  // People in the ฝ่าย first, then everyone else.
  const peopleFor = (division: string) => [...staff].sort((a, b) => Number(divOf(b) === division) - Number(divOf(a) === division));
  const tagsFor = (division: string) => Object.fromEntries(staff.filter((e) => divOf(e) !== division).map((e) => [e.id, divOf(e) ? 'ต่างฝ่าย' : '']));

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2.5">{error}</p>}

      <section className={CARD}>
        <div className={CARD_H}><h2 className={CARD_TITLE}>หัวหน้าฝ่าย</h2><span className="text-[12px] text-ink-3 tabular-nums">{orgDivisions.length} ฝ่าย</span></div>
        <div className="hidden md:grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)] gap-4 px-[18px] py-2 bg-soft border-y border-line text-[12.5px] font-semibold text-ink-3">
          <span>ฝ่าย</span><span>หัวหน้า</span><span>ผู้แทน</span>
        </div>
        <ul className="divide-y divide-line">
          {orgDivisions.map((d) => (
            <li key={d.name} className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)] gap-x-4 gap-y-2 items-end px-[18px] py-3.5">
              <div className="min-w-0 md:self-center">
                <b className="block text-[14px] font-semibold text-ink truncate">{d.name}</b>
                <small className="block text-[12px] text-ink-3 tabular-nums">{busy === d.name ? 'กำลังบันทึก…' : !d.headEmployeeId ? <span className="text-[#B42318]">ยังไม่ได้ตั้งหัวหน้า</span> : `${staff.filter((e) => divOf(e) === d.name).length} คน`}</small>
              </div>
              <PeoplePicker id={`head-${d.name}`} label={<span className="md:sr-only">หัวหน้า</span>} people={peopleFor(d.name)} value={d.headEmployeeId ? [d.headEmployeeId] : []}
                onChange={(ids) => setHeads(d.name, ids[0] ?? null, d.deputyEmployeeId && d.deputyEmployeeId !== ids[0] ? d.deputyEmployeeId : null)}
                placeholder="ยังไม่ได้ตั้ง" tags={tagsFor(d.name)} disabled={d.deputyEmployeeId ? { [d.deputyEmployeeId]: 'ผู้แทน' } : {}} meId={currentUser?.id} />
              <PeoplePicker id={`deputy-${d.name}`} label={<span className="md:sr-only">ผู้แทน</span>} people={peopleFor(d.name)} value={d.deputyEmployeeId ? [d.deputyEmployeeId] : []}
                onChange={(ids) => setHeads(d.name, d.headEmployeeId ?? null, ids[0] ?? null)}
                placeholder="ไม่มี" tags={tagsFor(d.name)} disabled={d.headEmployeeId ? { [d.headEmployeeId]: 'หัวหน้า' } : {}} meId={currentUser?.id} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
