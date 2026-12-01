import { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { fetchLoginActivity, LoginActivity } from '../lib/api';
import { ACCOUNT_TYPE_LABELS } from '../lib/permissions';
import { formatRelativeTimeTh, formatThaiDateShort, formatThaiDateTimeShort } from '../lib/datetime';
import EmployeeAvatar from './EmployeeAvatar';
import { CARD, CARD_H, CARD_TITLE, LINK } from './ui/wp';
import { AuditLog, Employee } from '../types';

import type { EmployeeSection as Tab } from './EmployeeManagement';

// จัดการพนักงาน → ภาพรวม (admin home, 2569-12-01): what needs the admin's attention at a glance — accounts
// that never signed in, who's on leave, ฝ่าย without a head, requests waiting, the latest activity.
// The number cards are display-only (CLAUDE.md §9.2); each list has its own "จัดการ ›" link.
export default function AdminOverview({ auditLogs, pendingCount, canHeads, onGo }: { auditLogs: AuditLog[]; pendingCount: number; canHeads: boolean; onGo: (t: Tab) => void }) {
  const { employees, orgDivisions } = useAppData();
  const [activity, setActivity] = useState<LoginActivity[] | null>(null);
  useEffect(() => {
    let live = true;
    fetchLoginActivity().then((a) => { if (live) setActivity(a); }).catch(() => { if (live) setActivity([]); });
    return () => { live = false; };
  }, [employees.length]);

  // Switched-off accounts (ปิดใช้งาน) are counted apart, never as people still to chase.
  const active = employees.filter((e) => e.isActive !== false);
  const offCount = employees.length - active.length;
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const lastLogin = useMemo(() => new Map((activity ?? []).map((a) => [a.employeeId, a.lastLoginAt])), [activity]);
  const neverIn = activity ? active.filter((e) => !lastLogin.get(e.id)) : [];
  const recent = (activity ?? []).filter((a) => a.lastLoginAt && byId.get(a.employeeId))
    .sort((a, b) => (b.lastLoginAt ?? '').localeCompare(a.lastLoginAt ?? '')).slice(0, 6);
  const noHead = orgDivisions.filter((d) => !d.headEmployeeId || !byId.get(d.headEmployeeId));
  const types = (['employee', 'admin', 'superadmin', 'executive'] as const).map((t) => [t, active.filter((e) => e.accountType === t).length] as const);

  const stat = (label: string, value: number | string, dot: string) => (
    <div className={`${CARD} px-[18px] py-4`}>
      <p className="flex items-center gap-1.5 text-[13px] text-ink-2"><i className="w-2 h-2 rounded-full" style={{ backgroundColor: dot }} />{label}</p>
      <p className="mt-1.5 text-[28px] font-bold text-ink tabular-nums leading-none">{value}</p>
    </div>
  );
  const person = (e: Employee, sub: string) => (
    <li key={e.id} className="flex items-center gap-3 px-[18px] py-2.5">
      {e.avatar ? <img src={e.avatar} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" /> : <EmployeeAvatar name={e.name} sizePx={32} />}
      <span className="min-w-0 flex-1">
        <b className="block text-[13.5px] font-semibold text-ink truncate">{e.nickname || e.name}{e.username && <span className="font-normal text-ink-3"> · {e.username}</span>}</b>
        <small className="block text-[12px] text-ink-3 truncate">{sub}</small>
      </span>
    </li>
  );
  const more = (t: Tab, label = 'จัดการ') => <button type="button" onClick={() => onGo(t)} className={LINK}>{label} <ChevronRight size={14} /></button>;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stat('บัญชีที่ใช้งาน', active.length, '#3D74E0')}
        {stat('ยังไม่เคยเข้าใช้', activity ? neverIn.length : '—', '#E59A1A')}
        {stat('ปิดใช้งานแล้ว', offCount, '#7C8BA5')}
        {stat('ฝ่ายที่ยังไม่มีหัวหน้า', noHead.length, '#E0566F')}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-4 items-start">
        <div className="space-y-4">
          <section className={`${CARD} overflow-hidden`}>
            <div className={CARD_H}><h2 className={CARD_TITLE}>ยังไม่เคยเข้าใช้</h2>{more('employees', 'รายชื่อพนักงาน')}</div>
            {!activity ? <p className="px-[18px] pb-4 text-[13px] text-ink-3">กำลังโหลด…</p>
              : neverIn.length === 0 ? <p className="px-[18px] pb-4 text-[13px] text-ink-3">ทุกบัญชีเข้าใช้แล้ว</p>
              : <ul className="divide-y divide-line border-t border-line">{neverIn.slice(0, 8).map((e) => person(e, [e.role, e.createdAt && `สร้างเมื่อ ${formatThaiDateShort(e.createdAt.slice(0, 10))}`].filter(Boolean).join(' · ')))}</ul>}
          </section>
          <section className={`${CARD} overflow-hidden`}>
            <div className={CARD_H}><h2 className={CARD_TITLE}>เข้าใช้ล่าสุด</h2></div>
            {recent.length === 0 ? <p className="px-[18px] pb-4 text-[13px] text-ink-3">ยังไม่มีข้อมูล</p>
              : <ul className="divide-y divide-line border-t border-line">{recent.map((a) => person(byId.get(a.employeeId)!, formatRelativeTimeTh(a.lastLoginAt!)))}</ul>}
          </section>
        </div>

        <div className="space-y-4">
          <section className={`${CARD} overflow-hidden`}>
            <div className={CARD_H}><h2 className={CARD_TITLE}>ต้องจัดการ</h2></div>
            <ul className="divide-y divide-line border-t border-line text-[13.5px]">
              <li className="flex items-center justify-between gap-3 px-[18px] py-3"><span className="text-ink">คำขอแก้ข้อมูลพนักงาน <b className="tabular-nums">{pendingCount}</b></span>{pendingCount > 0 && more('employees')}</li>
              <li className="flex items-center justify-between gap-3 px-[18px] py-3"><span className="min-w-0 text-ink">ฝ่ายที่ยังไม่มีหัวหน้า <b className="tabular-nums">{noHead.length}</b>{noHead.length > 0 && <small className="block text-[12px] text-ink-3 truncate">{noHead.map((d) => d.name).join(' · ')}</small>}</span>{canHeads && more('heads')}</li>
            </ul>
          </section>
          <section className={`${CARD} overflow-hidden`}>
            <div className={CARD_H}><h2 className={CARD_TITLE}>ประเภทบัญชี</h2></div>
            <ul className="px-[18px] pb-4 space-y-2 text-[13.5px]">
              {types.map(([t, n]) => (
                <li key={t} className="flex items-center gap-3">
                  <span className="w-28 text-ink-2">{ACCOUNT_TYPE_LABELS[t]}</span>
                  <span className="flex-1 h-[6px] rounded-full bg-soft-2 overflow-hidden"><span className="block h-full rounded-full bg-brand" style={{ width: `${active.length ? (n / active.length) * 100 : 0}%` }} /></span>
                  <b className="w-6 text-right tabular-nums text-ink">{n}</b>
                </li>
              ))}
            </ul>
          </section>
          <section className={`${CARD} overflow-hidden`}>
            <div className={CARD_H}><h2 className={CARD_TITLE}>กิจกรรมล่าสุด</h2>{more('logs', 'ทั้งหมด')}</div>
            {auditLogs.length === 0 ? <p className="px-[18px] pb-4 text-[13px] text-ink-3">ยังไม่มีกิจกรรม</p> : (
              <ul className="divide-y divide-line border-t border-line">
                {auditLogs.slice(0, 6).map((l) => (
                  <li key={l.id} className="px-[18px] py-2.5">
                    <p className="text-[13px] text-ink truncate"><b className="font-semibold">{l.user}</b> {l.details}</p>
                    <p className="text-[11.5px] text-ink-3 tabular-nums">{formatThaiDateTimeShort(l.timestamp)}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
