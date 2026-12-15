import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import UsageChart, { usageByDay } from './admin/UsageChart';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import AdminInbox from './admin/AdminInbox';
import AdminAnnouncements from './admin/AdminAnnouncements';
import { useAppData } from '../context/AppDataContext';
import { fetchAuditLogs, fetchLoginActivity, LoginActivity } from '../lib/api';
import { ACCOUNT_TYPE_LABELS } from '../lib/permissions';
import { formatRelativeTimeTh, formatThaiDateTimeShort } from '../lib/datetime';
import EmployeeAvatar from './EmployeeAvatar';
import Dropdown from './Dropdown';
import { actorOf, AREA, areaOf, KIND, kindOf } from './admin/ActivityLog';
import { CARD, CARD_H, CARD_TITLE, LINK } from './ui/wp';
import { AuditLog, Employee } from '../types';

import type { EmployeeSection as Tab } from './EmployeeManagement';

// ภาพรวมระบบ (admin/superadmin home). Redone 2569-12-08 (ผู้ใช้: งานแอดมินคือดูว่าใครทำอะไร — หน้าโล่งเกิน):
// left = กิจกรรมล่าสุด (กรองตามฝ่าย / คน, ดูทั้งหมด → /logs พร้อมตัวกรองเดียวกัน) · right = ต้องจัดการ, เข้าใช้ล่าสุด, ประเภทบัญชี.
// Number cards stay display-only (CLAUDE.md §9.2).
const ROWS = 10;
const ROW_H = 61; // one activity row (60px) + its divider — the desktop list shows as many as fit
const MIN_ROWS = 3; // keep lg:min-h-[184px] on the list = MIN_ROWS * ROW_H + 1

export default function AdminOverview({ auditLogs: initial, pendingCount, canHeads, onGo }: { auditLogs: AuditLog[]; pendingCount: number; canHeads: boolean; onGo: (t: Tab) => void }) {
  const { employees, orgDivisions } = useAppData();
  const navigate = useNavigate();
  const [activity, setActivity] = useState<LoginActivity[] | null>(null);
  const [logs, setLogs] = useState(initial);
  const [div, setDiv] = useState('__all__');
  const [who, setWho] = useState('__all__');
  const [waiting, setWaiting] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    fetchLoginActivity().then((a) => { if (live) setActivity(a); }).catch(() => { if (live) setActivity([]); });
    return () => { live = false; };
  }, [employees.length]);
  // The server writes the log as things happen — fresh rows every time this page opens.
  useEffect(() => { fetchAuditLogs().then(setLogs).catch(() => undefined); }, []);

  // Switched-off accounts (ปิดใช้งาน) are counted apart, never as people still to chase.
  const active = employees.filter((e) => e.isActive !== false);
  const offCount = employees.length - active.length;
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const lastLogin = useMemo(() => new Map((activity ?? []).map((a) => [a.employeeId, a.lastLoginAt])), [activity]);
  const neverIn = activity ? active.filter((e) => !lastLogin.get(e.id)) : [];
  const recent = (activity ?? []).filter((a) => a.lastLoginAt && byId.get(a.employeeId))
    .sort((a, b) => (b.lastLoginAt ?? '').localeCompare(a.lastLoginAt ?? '')).slice(0, 5);
  const noHead = orgDivisions.filter((d) => !d.headEmployeeId || !byId.get(d.headEmployeeId));
  // ใช้งานวันนี้ / เดือนนี้ vs เดือนก่อน — from the activity log (the API returns the latest 5000 rows).
  const usage = useMemo(() => {
    const { people, actions } = usageByDay(logs, employees);
    const bkk = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
    const today = bkk(Date.now());
    const ym = today.slice(0, 7);
    const d = new Date(`${ym}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1);
    const prev = d.toISOString().slice(0, 7);
    const day = Number(today.slice(8, 10));
    let month = 0, lastMonth = 0;
    for (const [k, n] of actions) { if (k.startsWith(ym)) month += n; else if (k.startsWith(prev) && Number(k.slice(8, 10)) <= day) lastMonth += n; }
    return { today: people.get(today)?.size ?? 0, yesterday: people.get(bkk(Date.now() - 86400_000))?.size ?? 0, month, lastMonth };
  }, [logs, employees]);
  const types = (['employee', 'admin', 'superadmin', 'executive'] as const).map((t) => [t, active.filter((e) => e.accountType === t).length] as const);

  // คนในตัวเลือก "ทุกคน" = ชื่อที่มีในบันทึก (ตามฝ่ายที่เลือก)
  const people = useMemo(() => Array.from(new Set(logs.filter((l) => div === '__all__' || actorOf(l, employees)?.division === div).map((l) => l.user)))
    .sort((a, b) => a.localeCompare(b, 'th')), [logs, div, employees]);
  useEffect(() => { if (who !== '__all__' && !people.includes(who)) setWho('__all__'); }, [people, who]);
  // Desktop: กิจกรรมล่าสุด ends level with the right column — the list fills the space left and shows the
  // rows that fit whole (ResizeObserver). Phone/tablet: a plain list of ROWS.
  const listRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(ROWS);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const wide = window.matchMedia('(min-width: 1024px)');
    const measure = () => setFit(wide.matches ? Math.max(MIN_ROWS, Math.floor((el.clientHeight - 1) / ROW_H)) : ROWS);
    const ro = new ResizeObserver(measure);
    ro.observe(el); wide.addEventListener('change', measure); measure();
    return () => { ro.disconnect(); wide.removeEventListener('change', measure); };
  }, []);
  const shown = useMemo(() => logs.filter((l) => (div === '__all__' || actorOf(l, employees)?.division === div) && (who === '__all__' || l.user === who)),
    [logs, div, who, employees]);
  const seeAll = () => {
    const q = new URLSearchParams();
    if (div !== '__all__') q.set('div', div);
    if (who !== '__all__') q.set('who', who);
    navigate(`/logs${q.size ? `?${q}` : ''}`);
  };

  // Display-only number tiles (CLAUDE.md §9.2) with one line of context under the number.
  const stat = (label: string, value: number | string, dot: string, sub?: ReactNode) => (
    <div className={`${CARD} px-[18px] py-4`}>
      <p className="flex items-center gap-1.5 text-[13px] text-ink-2"><i className="w-2 h-2 rounded-full" style={{ backgroundColor: dot }} />{label}</p>
      <p className="mt-1.5 text-[28px] font-bold text-ink tabular-nums leading-none">{value}</p>
      {sub && <p className="mt-1.5 text-[12px] text-ink-3 truncate">{sub}</p>}
    </div>
  );
  const avatar = (e: Employee | undefined, name: string, px: number) =>
    e?.avatar ? <img src={e.avatar} alt="" className="rounded-full object-cover shrink-0" style={{ width: px, height: px }} /> : <EmployeeAvatar name={e?.name ?? name} sizePx={px} />;
  const more = (t: Tab, label = 'จัดการ') => <button type="button" onClick={() => onGo(t)} className={`${LINK} shrink-0`}>{label} <ChevronRight size={14} /></button>;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stat('บัญชีที่ใช้งาน', active.length, '#3D74E0', offCount ? `ปิดใช้งานแล้ว ${offCount}` : 'ไม่มีบัญชีที่ปิดใช้งาน')}
        {stat('ใช้งานวันนี้', `${usage.today} คน`, '#0E9F9A', `เมื่อวาน ${usage.yesterday} คน`)}
        {stat('กิจกรรมเดือนนี้', usage.month, '#7C5CDB', usage.lastMonth ? <>{usage.month >= usage.lastMonth ? '▲' : '▼'} {Math.abs(Math.round(((usage.month - usage.lastMonth) / usage.lastMonth) * 100))}% จากเดือนก่อน ({usage.lastMonth})</> : 'เดือนก่อนยังไม่มีข้อมูล')}
        {stat('ข้อความรอตอบ', waiting ?? '—', '#E0566F', waiting ? 'ตอบได้ที่ ข้อความจากพนักงาน' : 'ไม่มีข้อความค้าง')}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-4 items-start lg:items-stretch">
        <div className="flex flex-col gap-4">
        <section className={`${CARD} overflow-hidden`}>
          <div className={CARD_H}><h2 className={CARD_TITLE}>การใช้งานระบบ 30 วันล่าสุด</h2></div>
          <UsageChart logs={logs} employees={employees} />
        </section>
        <section className={`${CARD} overflow-hidden flex flex-col lg:flex-1`}>
          <div className={CARD_H}><h2 className={CARD_TITLE}>กิจกรรมล่าสุด</h2><button type="button" onClick={seeAll} className={`${LINK} shrink-0`}>ดูทั้งหมด <ChevronRight size={14} /></button></div>
          <div className="flex items-center gap-2 px-[18px] pb-3">
            <div className="flex-1 sm:flex-none sm:w-48 min-w-0"><Dropdown<string> value={div} onChange={setDiv} options={[{ value: '__all__', label: 'ทุกฝ่าย' }, ...orgDivisions.map((d) => ({ value: d.name, label: d.name }))]} /></div>
            <div className="flex-1 sm:flex-none sm:w-44 min-w-0"><Dropdown<string> value={who} onChange={setWho} options={[{ value: '__all__', label: 'ทุกคน' }, ...people.map((p) => ({ value: p, label: p }))]} /></div>
          </div>
          <div ref={listRef} className="lg:relative lg:flex-1 lg:min-h-[184px]">
          {shown.length === 0 ? <p className="px-[18px] py-6 border-t border-line text-[13px] text-ink-3 text-center">ยังไม่มีกิจกรรม</p> : (
            // A full list stretches its rows a little so the card ends flush with the right column — whole rows only
            // used to leave up to one empty row at the bottom (ผู้ใช้ 2569-12-15: ทำให้เท่ากันเหมือนก่อน).
            <ul className={`divide-y divide-line border-t border-line lg:absolute lg:inset-x-0 lg:top-0 ${shown.length >= fit ? 'lg:bottom-0 lg:flex lg:flex-col' : ''}`}>
              {shown.slice(0, fit).map((l) => {
                const k = KIND[kindOf(l)];
                const area = AREA[areaOf(l)];
                return (
                  <li key={l.id} className={`flex items-center gap-3 px-[18px] py-2.5 lg:py-0 ${shown.length >= fit ? 'lg:flex-1 lg:min-h-[60px]' : 'lg:h-[60px]'}`}>
                    {avatar(actorOf(l, employees), l.user, 30)}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <b className="text-[13px] font-semibold text-ink truncate">{l.user}</b>
                        <span className="shrink-0 rounded-md px-1.5 py-px text-[11px] font-medium" style={{ color: k.fg, backgroundColor: k.bg }}>{k.l}</span>
                        {area && <span className="shrink-0 text-[11.5px] text-ink-3 max-sm:hidden">{area}</span>}
                      </span>
                      <span className="block text-[12.5px] text-ink-2 truncate">{l.details}</span>
                    </span>
                    <span className="shrink-0 text-[11.5px] text-ink-3 tabular-nums text-right">{formatThaiDateTimeShort(l.timestamp)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          </div>
          {shown.length > fit && <button type="button" onClick={seeAll} className="w-full border-t border-line py-2.5 text-[12.5px] text-ink-3 hover:text-ink hover:bg-soft cursor-pointer">อีก {shown.length - fit} รายการ · ดูทั้งหมด</button>}
        </section>
        </div>

        <div className="space-y-4">
          <AdminInbox pendingEdits={pendingCount} onOpenEdits={() => onGo('employees')} onWaiting={setWaiting} />
          <AdminAnnouncements />

          {/* สถานะบัญชี: account types + the two things that point at a fix (never signed in, ฝ่าย without a head). */}
          <section className={`${CARD} overflow-hidden`}>
            <div className={CARD_H}><h2 className={CARD_TITLE}>สถานะบัญชี</h2>{more('employees', 'จัดการพนักงาน')}</div>
            <ul className="px-[18px] pb-3 space-y-2 text-[13.5px]">
              {types.map(([t, n]) => (
                <li key={t} className="flex items-center gap-3">
                  <span className="w-24 shrink-0 text-ink-2">{ACCOUNT_TYPE_LABELS[t]}</span>
                  <span className="flex-1 h-[6px] rounded-full bg-soft-2 overflow-hidden"><span className="block h-full rounded-full bg-brand" style={{ width: `${active.length ? (n / active.length) * 100 : 0}%` }} /></span>
                  <b className="w-6 text-right tabular-nums text-ink">{n}</b>
                </li>
              ))}
            </ul>
            <ul className="divide-y divide-line border-t border-line text-[13px]">
              <li className="flex items-center justify-between gap-3 px-[18px] py-2.5">
                <span className="min-w-0 text-ink">ยังไม่เคยเข้าใช้ <b className="tabular-nums">{activity ? neverIn.length : '—'}</b>{neverIn.length > 0 && <small className="block text-[12px] text-ink-3 truncate">{neverIn.map((e) => e.nickname || e.name).join(' · ')}</small>}</span>
              </li>
              <li className="flex items-center justify-between gap-3 px-[18px] py-2.5">
                <span className="min-w-0 text-ink">ฝ่ายที่ยังไม่มีหัวหน้า <b className="tabular-nums">{noHead.length}</b>{noHead.length > 0 && <small className="block text-[12px] text-ink-3 truncate">{noHead.map((d) => d.name).join(' · ')}</small>}</span>
                {canHeads && noHead.length > 0 && more('heads', 'ตั้งหัวหน้า')}
              </li>
            </ul>
          </section>

          <section className={`${CARD} overflow-hidden`}>
            <div className={CARD_H}><h2 className={CARD_TITLE}>เข้าใช้ล่าสุด</h2>{more('employees', 'รายชื่อพนักงาน')}</div>
            {recent.length === 0 ? <p className="px-[18px] pb-4 text-[13px] text-ink-3">{activity ? 'ยังไม่มีข้อมูล' : 'กำลังโหลด…'}</p> : (
              <ul className="divide-y divide-line border-t border-line">
                {recent.map((a) => {
                  const e = byId.get(a.employeeId)!;
                  return (
                    <li key={a.employeeId} className="flex items-center gap-3 px-[18px] py-2">
                      {avatar(e, e.name, 28)}
                      <span className="min-w-0 flex-1 text-[13px] text-ink truncate"><b className="font-semibold">{e.nickname || e.name}</b>{e.username && <span className="text-ink-3"> · {e.username}</span>}</span>
                      <span className="shrink-0 text-[11.5px] text-ink-3">{formatRelativeTimeTh(a.lastLoginAt!)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

        </div>
      </div>
    </div>
  );
}
