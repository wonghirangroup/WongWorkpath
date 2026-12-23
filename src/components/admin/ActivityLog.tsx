// บันทึกกิจกรรม (req 2569-12-03 ข้อ 4, ตาม mockup v105): every add / edit / delete on every page — the server writes
// them (server/lib/auditTrail.ts) with each changed field before → after. Filters: หน้า · การกระทำ · คน · วันที่ · ค้นหา.
// งาน/นัดส่วนตัว never reach the log, so nothing here needs hiding.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import type { AuditLog, Employee } from '../../types';
import { useAppData } from '../../context/AppDataContext';
import { formatThaiDateTimeShort } from '../../lib/datetime';
import { fetchAuditLogs } from '../../lib/api';
import { displayName } from '../../lib/people';
import Dropdown from '../Dropdown';
import ThaiDatePicker from '../ThaiDatePicker';
import Pagination from '../Pagination';
import { TONE } from '../ui/wp';

const PAGE = 25;

// ช่วงเวลา + หัววันที่ (ผู้ใช้ 23 ธ.ค. 2569): quick ranges so nobody scrolls far · a date heading over each day's rows.
type Range = 'today' | '7d' | 'month' | 'all' | 'day';
const RANGES: { v: Exclude<Range, 'day'>; l: string }[] = [{ v: 'today', l: 'วันนี้' }, { v: '7d', l: '7 วัน' }, { v: 'month', l: 'เดือนนี้' }, { v: 'all', l: 'ทั้งหมด' }];
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
function rangeFrom(r: Range, date: string): string | undefined {
  if (r === 'today') return ymd(new Date());
  if (r === '7d') return daysAgo(6);
  if (r === 'month') return ymd(new Date()).slice(0, 8) + '01';
  if (r === 'day') return date || undefined;
  return undefined;
}
const WD = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const MO = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
function dayLabel(day: string): string {
  if (day === ymd(new Date())) return 'วันนี้';
  if (day === daysAgo(1)) return 'เมื่อวาน';
  const [y, m, d] = day.split('-').map(Number);
  return `${WD[new Date(y, m - 1, d).getDay()]} ${d} ${MO[m - 1]} ${y + 543}`;
}
type Kind = 'CREATE' | 'UPDATE' | 'DELETE' | 'SIGN';

export const AREA: Record<string, string> = {
  task: 'งาน', project: 'โครงการ', meeting: 'ปฏิทิน/ประชุม', document: 'เอกสาร Drive', vault: 'คลังรหัสผ่าน',
  employee: 'พนักงาน', org: 'โครงสร้างองค์กร', template: 'หมวดงาน', request: 'คำขออนุมัติ', auth: 'เข้า/ออกระบบ',
};
export const KIND: Record<Kind, { l: string; fg: string; bg: string }> = {
  CREATE: { l: 'เพิ่ม', fg: TONE.done.fg, bg: TONE.done.bg },
  UPDATE: { l: 'แก้ไข', fg: TONE.work.fg, bg: TONE.work.bg },
  DELETE: { l: 'ลบ', fg: TONE.late.fg, bg: TONE.late.bg },
  SIGN: { l: 'เข้า/ออก', fg: TONE.draft.fg, bg: TONE.draft.bg },
};

// Older rows (written by the page before migration 064) only have a code like "ADD_PROJECT".
export function kindOf(l: AuditLog): Kind {
  if (l.action === 'CREATE' || l.action === 'UPDATE' || l.action === 'DELETE') return l.action;
  if (/^(LOGIN|LOGOUT)/.test(l.action)) return 'SIGN';
  if (/^(ADD|CREATE)_/.test(l.action)) return 'CREATE';
  if (/^DELETE_/.test(l.action)) return 'DELETE';
  return 'UPDATE';
}
export function areaOf(l: AuditLog): string {
  if (l.area) return l.area;
  const a = l.action;
  if (/LOGIN|LOGOUT/.test(a)) return 'auth';
  if (/CHANGE_REQUEST|^REQUEST_/.test(a)) return 'request';
  if (/EMPLOYEE|PASSWORD/.test(a)) return 'employee';
  if (/PROJECT/.test(a)) return 'project';
  if (/DOCUMENT/.test(a)) return 'document';
  if (/MEETING/.test(a)) return 'meeting';
  if (/ORG_/.test(a)) return 'org';
  return 'other';
}

// Column → Thai field name (server rows store the column).
const FIELD: Record<string, string> = {
  title: 'ชื่อ', name: 'ชื่อ', label: 'ชื่อ', description: 'รายละเอียด', status: 'สถานะ', priority: 'ความเร่งด่วน', code: 'รหัส', abbreviation: 'ตัวย่อ',
  assignee_employee_ids: 'ผู้รับผิดชอบ', reviewer_employee_ids: 'ผู้ตรวจ', creator_employee_id: 'คนสร้าง', created_by: 'คนสร้าง',
  start_date: 'วันเริ่ม', due_date: 'กำหนดส่ง', due_time: 'เวลาส่ง', end_date: 'วันสิ้นสุด', progress: 'ความคืบหน้า (%)', checklist: 'เช็คลิสต์',
  submission_note: 'ข้อความตอนส่งงาน', submission_file_ids: 'ไฟล์ที่ส่ง', review_note: 'สิ่งที่ต้องแก้ไข', blocked_reason: 'ปัญหาที่ติด',
  parent_task_id: 'งานหลัก', is_important: 'งานสำคัญ', review_stage: 'ขั้นตรวจ', from_executive_id: 'ผู้บริหารที่มอบ', visibility: 'ใครเห็น',
  cancelled_reason: 'เหตุผลที่ลบ', cancelled_by: 'คนลบ', cancelled_at: 'ลบเมื่อ', relay_legs: 'เส้นทางส่งต่อแผนก', relay_leg: 'อยู่ที่แผนกลำดับ',
  accepted_at: 'รับงานเมื่อ', phase_no: 'Phase', ack_status: 'การรับทราบของหัวหน้า', ack_head_id: 'หัวหน้าที่รับทราบ', ack_reason: 'เหตุผลที่ไม่อนุมัติ',
  ack_by: 'ตอบโดย', ack_at: 'รับทราบ/ตอบเมื่อ', project_id: 'โครงการ', department: 'ฝ่าย', budget: 'งบประมาณ', member_employee_ids: 'สมาชิก',
  owner_employee_ids: 'ผู้รับผิดชอบหลัก', doc_folder_id: 'โฟลเดอร์เอกสาร', type: 'ประเภท', member_duties: 'หน้าที่ในทีม', template_id: 'แม่แบบการส่งงาน',
  parent_project_id: 'โครงการหลัก', date: 'วันที่', start_time: 'เวลาเริ่ม', end_time: 'เวลาจบ', attendee_ids: 'ผู้เข้าร่วม', location: 'สถานที่',
  meeting_link: 'ลิงก์ประชุม', location_link: 'ลิงก์แผนที่', cancellation_reason: 'เหตุผลที่ยกเลิก', notes: 'บันทึกการประชุม', notes_links: 'ลิงก์ในบันทึก',
  notes_file_ids: 'ไฟล์ในบันทึก', notes_sent_at: 'ส่งบันทึกเมื่อ', task_id: 'งาน', kind: 'ชนิด', parent_id: 'อยู่ในโฟลเดอร์', url: 'ลิงก์',
  file_mime_type: 'ชนิดไฟล์', file_size: 'ขนาดไฟล์', scope: 'ขอบเขต', version: 'เวอร์ชัน', updated_by: 'แก้โดย', email: 'อีเมล', role: 'ตำแหน่ง',
  division: 'ฝ่าย', account_type: 'ระดับบัญชี', restricted_menu_ids: 'เมนูที่ปิด', phone: 'โทรศัพท์', address: 'ที่อยู่', nickname: 'ชื่อเล่น',
  max_workload: 'งานสูงสุด', is_admin: 'แอดมิน', head_employee_id: 'หัวหน้าฝ่าย', deputy_employee_id: 'ผู้แทนฝ่าย', steps: 'ขั้นตอน', is_default: 'ค่าเริ่มต้น',
  sort_order: 'ลำดับ', team: 'ทีม', status_reason: 'เหตุผล',
};
const STATUS: Record<string, string> = {
  todo: 'ยังไม่เริ่ม', in_progress: 'กำลังทำ/ดำเนินการ', review: 'รอตรวจ', done: 'เสร็จแล้ว', cancelled: 'ลบ/ยกเลิกแล้ว', blocked: 'ติดปัญหา',
  draft: 'ร่าง', pending_review: 'รออนุมัติ', completed: 'ปิดแล้ว', on_hold: 'พักไว้', idea: 'ไอเดีย', scheduled: 'นัดไว้',
};
const ACK: Record<string, string> = { wait: 'รอรับทราบ', ok: 'รับทราบแล้ว', no: 'ไม่อนุมัติ' };
const PRIORITY: Record<string, string> = { '1': 'สูง', '2': 'สูง', '3': 'กลาง', '4': 'ต่ำ', '5': 'ต่ำ' };
const PEOPLE_FIELD = /(_employee_ids?|^created_by|^cancelled_by|^ack_by|^updated_by|_id$)$/;

function useValueText() {
  const { employees, projects, projectTasks, documents } = useAppData();
  return (field: string, v: string | null): string => {
    if (v === null || v === '') return '—';
    const person = (id: string) => { const e = employees.find((x) => x.id === id); return e ? displayName(e) : id; };
    if (field === 'status') return STATUS[v] ?? v;
    if (field === 'ack_status') return ACK[v] ?? v;
    if (field === 'priority') return PRIORITY[v] ?? v;
    if (field === 'is_important' || field === 'is_default' || field === 'is_admin') return v === '1' || v === 'true' ? 'ใช่' : 'ไม่';
    if (field === 'visibility') return v === 'private' ? 'ส่วนตัว' : 'ทุกคน';
    if (field === 'project_id' || field === 'parent_project_id') return projects.find((p) => p.id === v)?.title ?? v;
    if (field === 'parent_task_id' || field === 'task_id') return projectTasks.find((t) => t.id === v)?.title ?? v;
    if (field === 'parent_id' || field === 'doc_folder_id') return documents.find((d) => d.id === v)?.name ?? v;
    if (PEOPLE_FIELD.test(field) && field !== 'template_id') {
      if (v.startsWith('[')) { try { const ids = JSON.parse(v) as string[]; return ids.length ? ids.map(person).join(', ') : '—'; } catch { return v; } }
      return person(v);
    }
    if (field === 'checklist' && v.startsWith('[')) { try { const c = JSON.parse(v) as { text?: string; done?: boolean }[]; return c.map((x) => `${x.done ? '☑' : '☐'} ${x.text ?? ''}`).join(' · '); } catch { return v; } }
    return v;
  };
}

function Changes({ log }: { log: AuditLog }) {
  const valueText = useValueText();
  const list = (log.changes ?? []).filter((c) => FIELD[c.f] !== undefined || !/_at$/.test(c.f));
  if (!list.length) return <p className="text-[12.5px] text-ink-3">ไม่มีรายละเอียดช่องที่เปลี่ยน</p>;
  const kind = kindOf(log);
  return (
    <dl className="grid grid-cols-[minmax(110px,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12.5px]">
      {list.map((c) => (
        <Fragment key={c.f}>
          <dt className="text-ink-3">{FIELD[c.f] ?? c.f}</dt>
          <dd className="min-w-0 break-words text-ink">
            {kind === 'CREATE' ? valueText(c.f, c.a) : kind === 'DELETE' && c.a === null ? valueText(c.f, c.b) : (
              <><span className="text-ink-3 line-through decoration-[#A3B0C4]">{valueText(c.f, c.b)}</span><span className="mx-1.5 text-ink-3" aria-label="เปลี่ยนเป็น">→</span><span className="font-semibold">{valueText(c.f, c.a)}</span></>
            )}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

// Who did it: new rows carry the account id, older ones only the display name.
export const actorOf = (l: AuditLog, employees: Employee[]) => employees.find((e) => (l.actorId ? e.id === l.actorId : (e.nickname || e.name) === l.user));

export default function ActivityLog({ auditLogs: initial, employees }: { auditLogs: AuditLog[]; employees: Employee[] }) {
  // The server writes entries as things happen — fetch fresh ones whenever this page opens.
  const [auditLogs, setAuditLogs] = useState(initial);
  const [q, setQ] = useState('');
  const [date, setDate] = useState('');
  const [range, setRange] = useState<Range>('7d');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchAuditLogs(rangeFrom(range, date)).then((l) => { if (alive) setAuditLogs(l); }).catch(() => undefined).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [range, date]);
  const from = rangeFrom(range, date);
  const [area, setArea] = useState('__all__');
  const [kind, setKind] = useState('__all__');
  // ภาพรวมระบบ → ดูทั้งหมด carries its filter along (?who=…&div=…).
  const [params] = useSearchParams();
  const [who, setWho] = useState(params.get('who') || '__all__');
  const [div, setDiv] = useState(params.get('div') || '__all__');
  const { orgDivisions } = useAppData();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { setPage(1); setOpen(null); }, [q, date, range, area, kind, who, div]);

  const people = useMemo(() => Array.from(new Set(auditLogs.map((l) => l.user))).sort((a, b) => a.localeCompare(b, 'th')), [auditLogs]);
  const areas = useMemo(() => Array.from(new Set(auditLogs.map(areaOf))).filter((a) => a !== 'other'), [auditLogs]);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return auditLogs.filter((l) => (!s || `${l.user} ${l.details} ${l.entityName ?? ''}`.toLowerCase().includes(s))
      && (!from || l.timestamp.slice(0, 10) >= from) && (range !== 'day' || !date || l.timestamp.slice(0, 10) === date) && (area === '__all__' || areaOf(l) === area)
      && (kind === '__all__' || kindOf(l) === kind) && (who === '__all__' || l.user === who)
      && (div === '__all__' || actorOf(l, employees)?.division === div));
  }, [auditLogs, q, from, range, date, area, kind, who, div, employees]);
  const perDay = useMemo(() => { const m = new Map<string, number>(); for (const l of filtered) { const d = l.timestamp.slice(0, 10); m.set(d, (m.get(d) ?? 0) + 1); } return m; }, [filtered]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const cur = Math.min(page, pages);
  const rows = filtered.slice((cur - 1) * PAGE, cur * PAGE);
  const filtering = area !== '__all__' || kind !== '__all__' || who !== '__all__' || div !== '__all__';
  const avatarOf = (l: AuditLog) => actorOf(l, employees);

  return (
    <div className="space-y-3">
      <div className="flex flex-col lg:flex-row gap-2.5 lg:items-center">
        <div className="relative w-full lg:w-80 lg:flex-none">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหา (คน / รายการ)" aria-label="ค้นหาบันทึกกิจกรรม"
            className="w-full h-10 pl-9 pr-9 bg-white border border-line-2 rounded-xl text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
          {q && <button type="button" onClick={() => setQ('')} aria-label="ล้างคำค้นหา" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-ink cursor-pointer"><X size={15} /></button>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-36 h-10"><Dropdown<string> value={area} onChange={setArea} options={[{ value: '__all__', label: 'ทุกหน้า' }, ...areas.map((a) => ({ value: a, label: AREA[a] ?? a }))]} /></div>
          <div className="w-32 h-10"><Dropdown<string> value={kind} onChange={setKind} options={[{ value: '__all__', label: 'ทุกการกระทำ' }, ...(['CREATE', 'UPDATE', 'DELETE', 'SIGN'] as Kind[]).map((k) => ({ value: k, label: KIND[k].l }))]} /></div>
          <div className="w-40 h-10"><Dropdown<string> value={div} onChange={setDiv} options={[{ value: '__all__', label: 'ทุกฝ่าย' }, ...orgDivisions.map((d) => ({ value: d.name, label: d.name }))]} /></div>
          <div className="w-40 h-10"><Dropdown<string> value={who} onChange={setWho} options={[{ value: '__all__', label: 'ทุกคน' }, ...people.map((p) => ({ value: p, label: p }))]} /></div>
          {filtering && <button type="button" onClick={() => { setArea('__all__'); setKind('__all__'); setWho('__all__'); setDiv('__all__'); }} className="text-[12.5px] text-ink-3 hover:text-ink underline cursor-pointer">ล้างตัวกรอง</button>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="ช่วงเวลา" className="inline-flex items-center gap-1 h-10 p-1 bg-white border border-line-2 rounded-xl">
          {RANGES.map((r) => (
            <button key={r.v} type="button" role="tab" aria-selected={range === r.v} onClick={() => { setRange(r.v); setDate(''); }}
              className={`h-full px-3 rounded-lg text-[13px] cursor-pointer transition-colors ${range === r.v ? 'bg-brand text-white font-semibold' : 'text-ink-2 hover:bg-soft hover:text-ink'}`}>{r.l}</button>
          ))}
        </div>
        <div className="w-40"><ThaiDatePicker value={date} onChange={(v) => { setDate(v); setRange(v ? 'day' : '7d'); }} compact placeholder="เลือกวัน" /></div>
        {loading && <span className="text-[12px] text-ink-3">กำลังโหลด…</span>}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-line rounded-2xl p-10 text-center text-ink-3 text-[13px]">{loading ? 'กำลังโหลด…' : auditLogs.length === 0 ? 'ไม่มีบันทึกกิจกรรมในช่วงนี้' : 'ไม่พบรายการที่ตรงกับตัวกรอง'}</div>
      ) : (
        <div className="bg-white rounded-2xl border border-line shadow-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full table-fixed text-left border-collapse min-w-[760px]">
              <colgroup><col className="w-[80px]" /><col className="w-[170px]" /><col className="w-[120px]" /><col className="w-[90px]" /><col /><col className="w-10" /></colgroup>
              <thead>
                <tr className="bg-soft text-[12px] font-semibold text-ink-2 border-b border-line">
                  <th className="px-4 py-2.5">เวลา</th><th className="px-3 py-2.5">ใคร</th><th className="px-3 py-2.5">หน้า</th><th className="px-3 py-2.5">การกระทำ</th><th className="px-3 py-2.5">รายการ</th><th><span className="sr-only">รายละเอียด</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((l, i) => {
                  const day = l.timestamp.slice(0, 10);
                  const newDay = i === 0 || rows[i - 1].timestamp.slice(0, 10) !== day;
                  const k = KIND[kindOf(l)];
                  const has = (l.changes?.length ?? 0) > 0;
                  const isOpen = open === l.id;
                  const emp = avatarOf(l);
                  return (
                    <Fragment key={l.id}>
                      {newDay && (
                        <tr className="bg-canvas border-b border-line">
                          <td colSpan={6} className="px-4 py-2 text-[12.5px]"><b className="font-semibold text-ink">{dayLabel(day)}</b><span className="ml-2 text-ink-3 tabular-nums">{perDay.get(day) ?? 0} รายการ</span></td>
                        </tr>
                      )}
                      <tr className={`border-b border-line text-[13px] ${has ? 'cursor-pointer hover:bg-soft/60' : ''} ${isOpen ? 'bg-soft/60' : ''}`}
                        onClick={() => has && setOpen(isOpen ? null : l.id)}>
                        <td className="px-4 py-2.5 text-[12px] text-ink-3 tabular-nums whitespace-nowrap" title={formatThaiDateTimeShort(l.timestamp)}>{l.timestamp.slice(11, 16)}</td>
                        <td className="px-3 py-2.5 truncate"><b className="font-semibold text-ink">{emp ? displayName(emp) : l.user}</b></td>
                        <td className="px-3 py-2.5 text-ink-2 truncate">{AREA[areaOf(l)] ?? '—'}</td>
                        <td className="px-3 py-2.5"><span className="inline-block px-2 rounded-full text-[11.5px] font-semibold leading-5 whitespace-nowrap" style={{ color: k.fg, backgroundColor: k.bg }}>{k.l}</span></td>
                        <td className="px-3 py-2.5 text-ink truncate" title={l.details}>{l.details}</td>
                        <td className="pr-3 text-ink-3">
                          {has && <button type="button" aria-expanded={isOpen} aria-label={isOpen ? 'ซ่อนรายละเอียด' : 'ดูก่อน → หลัง'} onClick={(e) => { e.stopPropagation(); setOpen(isOpen ? null : l.id); }} className="cursor-pointer hover:text-ink">
                            {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                          </button>}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="border-b border-line bg-soft/40"><td colSpan={6} className="px-4 py-3"><Changes log={l} /></td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2 px-4 py-2.5 border-t border-line">
            <p className="text-[12px] text-ink-3 tabular-nums">แสดง {(cur - 1) * PAGE + 1}–{(cur - 1) * PAGE + rows.length} จาก {filtered.length} รายการ</p>
            {pages > 1 && <Pagination currentPage={cur} totalPages={pages} onPage={setPage} />}
          </div>
        </div>
      )}
    </div>
  );
}
