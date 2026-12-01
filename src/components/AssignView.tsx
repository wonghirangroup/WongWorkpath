import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { STATUS_LABEL } from './projectBoard/statusMeta';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { openTaskPopup } from '../lib/taskPopup';
import { AnimatePresence, motion } from 'motion/react';
import { Building2, CheckCircle2, ChevronRight, FileText, Flag, Folder, Info, Send, Users, X } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { ApiError } from '../lib/api';
import { Employee } from '../types';
import { ProjectPriority } from './projectBoard/types';
import { displayName } from './projectBoard/CreateProjectModal';
import { isApprovalGated } from '../lib/projectApproval';
import PriorityPicker from './projectBoard/PriorityPicker';
import EmployeeAvatar from './EmployeeAvatar';
import { BTN, BTN_PRI, CARD, CARD_H, CARD_TITLE, PILL, TONE } from './ui/wp';
import PeoplePicker, { LoadMeta } from './ui/PeoplePicker';
import { divisionContacts } from '../lib/divisionHead';

// Small segmented switch (same look as "ใครเห็นงานนี้" in the mockup).
const SEG = 'grid grid-flow-col auto-cols-fr gap-1 p-1 rounded-[11px] bg-soft border border-line';
const SEG_BTN = 'inline-flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-semibold transition-colors';
const SEG_ON = 'bg-white text-brand-ink shadow-[0_1px_3px_rgba(11,27,54,.12)]';

// มอบหมายงาน (executive only, SYNCZAG mockup 2569-11-26). Two ways:
//  1. มอบให้คน — pick one or more people; each gets their own task. Creates real tasks now.
//  2. มอบให้หัวหน้าฝ่าย — a task for the (guessed) head, who does it or splits it into subtasks; the executive reviews.
// ("ให้ตามตำแหน่ง" was cut: the person cards already show each person's open work.)
type Mode = 'person' | 'division';
const MODES: { key: Mode; label: string; Icon: typeof Users }[] = [
  { key: 'person', label: 'มอบให้คน', Icon: Users },
  { key: 'division', label: 'มอบให้หัวหน้าฝ่าย', Icon: Building2 },
];

const field = 'w-full h-10 rounded-[10px] border border-line-2 bg-white px-3 text-[13.5px] text-ink placeholder:text-[#767676] focus:outline-none focus:border-brand';
const label = 'block text-[12.5px] font-semibold text-ink mb-1.5';

export default function AssignView() {
  const { currentUser, employees, projects, projectTasks, handleAddProjectTask, handleAddProject, setTaskSelectedProjectId, orgDivisions } = useAppData();
  const me = currentUser?.id ?? '';
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>('person');
  // ผู้บริหารมอบ "โปรเจกต์" (task-lifecycle-backend.md §10): an executive-made project starts right away (no approval).
  // The first person picked (or the ฝ่าย head) owns it, the rest are members.
  const [kind, setKind] = useState<'task' | 'project'>('task');
  const isProject = kind === 'project';
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [projectId, setProjectId] = useState('');
  const [personIds, setPersonIds] = useState<string[]>([]);
  const [division, setDivision] = useState('');
  const [due, setDue] = useState('');
  const [priority, setPriority] = useState<ProjectPriority | null>(3);
  // งานสำคัญ (executives, 2569-11-30): ไม่สำคัญ = หัวหน้าตรวจคนเดียว · สำคัญ = หัวหน้าตรวจ แล้วผู้บริหารตรวจต่อ.
  const [important, setImportant] = useState(true);
  const [reviewerId, setReviewerId] = useState('');
  const [revOpen, setRevOpen] = useState(false);
  const [revMissing, setRevMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  useEscapeToClose(formOpen, () => setFormOpen(false));

  const staff = useMemo(() => employees.filter((e) => e.accountType !== 'executive'), [employees]);
  const openCount = useMemo(() => {
    const m = new Map<string, number>();
    projectTasks.forEach((t) => t.status !== 'done' && t.assigneeEmployeeIds.forEach((id) => m.set(id, (m.get(id) ?? 0) + 1)));
    return m;
  }, [projectTasks]);
  const divOf = (e?: Employee) => e?.division || e?.department || '';
  const divisions = useMemo(() => Array.from(new Set(staff.map((e) => e.division || e.department).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'th')), [staff]);
  // Work can only be assigned into a running project — never one still waiting for approval.
  const openProjects = useMemo(() => projects.filter((p) => (p.status === 'in_progress' || p.status === 'on_hold') && !isApprovalGated(p.status)), [projects]);
  const byLoad = (list: Employee[]) => [...list].sort((a, b) => (openCount.get(a.id) ?? 0) - (openCount.get(b.id) ?? 0));

  // หัวหน้า / ผู้แทน of a ฝ่าย, set in โครงสร้างองค์กร (2569-12-01) — the executive picks which one gets the work.
  const contacts = (div: string, except?: string) => (div ? divisionContacts(div, orgDivisions, staff, except) : []);
  const headOf = (div: string, except?: string) => contacts(div, except)[0]?.person;
  // ผู้ตรวจ is never picked for you (2569-11-30). The heads of the picked people's ฝ่าย are listed first, tagged.
  const pickedDivs = new Set(personIds.map((id) => divOf(staff.find((e) => e.id === id))).filter(Boolean));
  const headTags: Record<string, string> = Object.fromEntries(
    [...pickedDivs].flatMap((d) => contacts(d)).map((h) => [h.person.id, h.via === 'deputy' ? 'ผู้แทนหัวหน้าฝ่าย' : 'หัวหน้าฝ่าย']),
  );
  const reviewerChoices = [...staff].sort((a, b) => Number(Boolean(headTags[b.id])) - Number(Boolean(headTags[a.id])) || Number(/หัวหน้า/.test(b.role || '')) - Number(/หัวหน้า/.test(a.role || '')));
  const reviewer = reviewerId && !personIds.includes(reviewerId) ? reviewerId : '';
  const divOptions = contacts(division);
  const [divPickId, setDivPickId] = useState('');
  const divHead = (divOptions.find((o) => o.person.id === divPickId) ?? divOptions[0])?.person;
  const ready = Boolean(title.trim() && (isProject || projectId) && (mode === 'person' ? personIds.length > 0 : divHead));

  const saveProject = async () => {
    const ownerId = mode === 'division' ? divHead?.id : personIds[0];
    if (!ownerId) return;
    const memberIds = mode === 'division' ? [] : personIds.slice(1);
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    setBusy(true);
    setError('');
    try {
      await handleAddProject({
        title: title.trim(), description: desc.trim() || undefined, priority: priority ?? undefined,
        ownerEmployeeIds: [ownerId], memberEmployeeIds: memberIds, startDate: today, endDate: due || null,
        status: 'in_progress', createdBy: me, ...(mode === 'division' && division ? { department: division } : {}),
      });
      const owner = staff.find((e) => e.id === ownerId);
      setDone(`มอบโปรเจกต์ “${title.trim()}” ให้ ${owner ? displayName(owner) : ''}${memberIds.length ? ` และทีมอีก ${memberIds.length} คน` : ''} แล้ว`);
      setTitle(''); setDesc(''); setDue(''); setPersonIds([]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!ready || busy) return;
    if (isProject) { await saveProject(); return; }
    if (mode === 'person' && !reviewer) { setRevMissing(true); setRevOpen(true); return; }
    setBusy(true);
    setError('');
    const names: string[] = [];
    const base = { projectId, creatorEmployeeId: me, title: title.trim(), description: desc.trim() || undefined, priority: priority ?? undefined,
      startDate: null, dueDate: due || null, status: 'todo' as const, progress: 0, checklist: [], parentTaskId: null };
    try {
      if (mode === 'division' && divHead) {
        // To the head: they do it or split it into subtasks for the team (and review those).
        // สำคัญ → the executive reviews the head's result · ทั่วไป → the head closes it themself.
        await handleAddProjectTask({ ...base, assigneeEmployeeIds: [divHead.id], reviewerEmployeeIds: [important ? me : divHead.id] });
        names.push(displayName(divHead));
      } else {
        // One task per person, so each person submits and is reviewed on their own.
        // ⚠️ The server can't run "head first, then executive" yet: an important task lists both as reviewers
        // (either can pass it) until the two-step review exists (docs/handoff/task-workflow-backend.md).
        for (const id of personIds) {
          const r = reviewer === id ? me : reviewer;
          await handleAddProjectTask({ ...base, assigneeEmployeeIds: [id], reviewerEmployeeIds: [r], isImportant: important && r !== me });
          const e = staff.find((x) => x.id === id);
          if (e) names.push(displayName(e));
        }
      }
      setDone(`มอบหมาย “${title.trim()}” ให้ ${names.join(', ')} แล้ว`);
      setTitle(''); setDesc(''); setDue(''); setPersonIds([]); setReviewerId('');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
      setError(names.length ? `มอบให้ ${names.join(', ')} แล้ว แต่คนที่เหลือไม่สำเร็จ: ${msg}` : msg);
    } finally {
      setBusy(false);
    }
  };

  const avatar = (e: Employee, size: number) => (e.avatar ? <img src={e.avatar} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} /> : <EmployeeAvatar name={e.name} sizePx={size} />);

  // Table rows: work I assigned to someone else, still open first.
  const assigned = projectTasks
    .filter((t) => t.creatorEmployeeId === me && !t.assigneeEmployeeIds.includes(me))
    .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999'));
  const holderOf = (t: (typeof assigned)[number]) => (t.status === 'review' ? (t.reviewerEmployeeIds ?? [])[0] : t.assigneeEmployeeIds[0]);
  const statusOf = (t: (typeof assigned)[number]) => t.status === 'done' ? { l: 'เสร็จแล้ว', ...TONE.done } : t.status === 'review' ? { l: 'รอตรวจ', ...TONE.review } : t.reviewNote && t.status === 'in_progress' ? { l: 'ต้องแก้ไข', ...TONE.revise } : t.status === 'todo' ? { l: t.acceptedAt ? 'รับงานแล้ว' : 'ยังไม่เริ่ม', ...TONE.draft } : { l: 'กำลังทำ', ...TONE.work };
  // ผู้บริหารเห็นหัวข้อเดียว + "งานย่อย x/y" (2569-11-25).
  const subtaskCount = (id: string) => {
    const subs = projectTasks.filter((s) => s.parentTaskId === id);
    return subs.length ? ` · งานย่อย ${subs.filter((s) => s.status === 'done').length}/${subs.length}` : '';
  };
  const urgency = (p?: number | null) => (p == null ? '' : p <= 2 ? 'สูง' : p >= 4 ? 'ต่ำ' : 'กลาง');
  // โปรเจกต์ที่ฉันมอบหมาย: made by me, owned by someone else.
  const assignedProjects = projects
    .filter((p) => p.createdByEmployeeId === me && !p.ownerEmployeeIds.includes(me))
    .sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed'));
  const projectTone = (s: string) => s === 'completed' ? { l: STATUS_LABEL[s], ...TONE.done } : s === 'pending_close' ? { l: STATUS_LABEL[s], ...TONE.review } : { l: STATUS_LABEL[s] ?? s, ...TONE.work };
  const goProject = (id: string) => { setTaskSelectedProjectId(id); navigate('/tasks'); };
  const projectProgress = (id: string) => {
    const list = projectTasks.filter((t) => t.projectId === id && !t.parentTaskId);
    return { done: list.filter((t) => t.status === 'done').length, all: list.length };
  };
  const openForm = (m: Mode) => { setKind('task'); setMode(m); setPersonIds([]); setReviewerId(''); setImportant(true); setDone(''); setError(''); setRevMissing(false); setRevOpen(false); setFormOpen(true); };

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {MODES.map(({ key, label: l, Icon }) => (
          <button key={key} type="button" onClick={() => openForm(key)}
            className={`${CARD} group flex items-center gap-3.5 px-[18px] py-4 text-left cursor-pointer hover:border-brand/40 hover:shadow-[0_10px_24px_-16px_rgba(0,82,214,.45)] transition-[border-color,box-shadow]`}>
            <span className="w-11 h-11 rounded-xl bg-brand-soft text-brand flex items-center justify-center shrink-0"><Icon size={20} /></span>
            <b className="flex-1 text-[15px] font-semibold text-ink">{l}</b>
            <ChevronRight size={18} className="text-ink-3 transition-transform group-hover:translate-x-0.5" />
          </button>
        ))}
      </div>

      {assignedProjects.length > 0 && (
        <section className={`${CARD} overflow-hidden`}>
          <div className={CARD_H}><h2 className={CARD_TITLE}>โปรเจกต์ที่ฉันมอบหมาย</h2><span className="text-[12px] text-ink-3 tabular-nums">{assignedProjects.length} โปรเจกต์</span></div>
          <div className="hidden md:block border-t border-line">
            <table className="w-full table-fixed text-left text-[13px]">
              <colgroup><col style={{ width: '34%' }} /><col style={{ width: '20%' }} /><col style={{ width: '18%' }} /><col style={{ width: '14%' }} /><col style={{ width: '14%' }} /></colgroup>
              <thead><tr className="text-[12.5px] font-semibold text-ink-3 bg-soft">
                <th className="px-[18px] py-2.5">โปรเจกต์</th><th className="px-3 py-2.5">เจ้าของ</th><th className="px-3 py-2.5">ความคืบหน้า</th><th className="px-3 py-2.5 text-center">สถานะ</th><th className="px-3 py-2.5 text-center">กำหนดเสร็จ</th>
              </tr></thead>
              <tbody>
                {assignedProjects.slice(0, 20).map((p) => {
                  const owner = employees.find((e) => e.id === p.ownerEmployeeIds[0]);
                  const prog = projectProgress(p.id);
                  const st = projectTone(p.status);
                  return (
                    <tr key={p.id} onClick={() => goProject(p.id)} className="border-t border-line hover:bg-soft cursor-pointer">
                      <td className="px-[18px] py-2.5"><b className="block font-semibold text-ink truncate">{p.title}</b><small className="block text-[12px] text-ink-3 truncate">{p.code}{p.memberEmployeeIds.length > 0 && ` · ทีม ${p.memberEmployeeIds.length} คน`}</small></td>
                      <td className="px-3 py-2.5">{owner ? <span className="flex items-center gap-2 min-w-0">{avatar(owner, 24)}<span className="truncate text-ink">{displayName(owner)}</span></span> : '—'}</td>
                      <td className="px-3 py-2.5 text-ink-3 tabular-nums">{prog.all ? `งานเสร็จ ${prog.done}/${prog.all}` : 'ยังไม่มีงาน'}</td>
                      <td className="px-3 py-2.5 text-center"><span className={PILL} style={{ backgroundColor: st.bg, color: st.fg }}><i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: st.dot }} />{st.l}</span></td>
                      <td className="px-3 py-2.5 text-center text-ink-3 whitespace-nowrap">{p.endDate || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="md:hidden border-t border-line divide-y divide-line">
            {assignedProjects.slice(0, 20).map((p) => {
              const owner = employees.find((e) => e.id === p.ownerEmployeeIds[0]);
              const st = projectTone(p.status);
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => goProject(p.id)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-soft cursor-pointer">
                    <span className="min-w-0 flex-1"><b className="block text-[13.5px] font-semibold text-ink truncate">{p.title}</b><small className="block text-[12px] text-ink-3 truncate">เจ้าของ {owner ? displayName(owner) : '—'} · {p.endDate || 'ไม่มีกำหนดเสร็จ'}</small></span>
                    <span className={PILL} style={{ backgroundColor: st.bg, color: st.fg }}>{st.l}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className={`${CARD} overflow-hidden`}>
        <div className={CARD_H}><h2 className={CARD_TITLE}>งานที่ฉันมอบหมาย</h2><span className="text-[12px] text-ink-3 tabular-nums">{assigned.length} งาน</span></div>
        {assigned.length === 0 ? <p className="px-[18px] pb-5 text-sm text-ink-3">ยังไม่มีงานที่คุณมอบหมาย</p> : (
          <>
            <div className="hidden md:block border-t border-line">
              <table className="w-full table-fixed text-left text-[13px]">
                <colgroup><col style={{ width: '34%' }} /><col style={{ width: '20%' }} /><col style={{ width: '18%' }} /><col style={{ width: '14%' }} /><col style={{ width: '14%' }} /></colgroup>
                <thead><tr className="text-[12.5px] font-semibold text-ink-3 bg-soft">
                  <th className="px-[18px] py-2.5">งาน</th><th className="px-3 py-2.5">มอบให้</th><th className="px-3 py-2.5">อยู่ที่ใครตอนนี้</th><th className="px-3 py-2.5 text-center">สถานะ</th><th className="px-3 py-2.5 text-center">กำหนดส่ง</th>
                </tr></thead>
                <tbody>
                  {assigned.slice(0, 20).map((t) => {
                    const to = employees.find((e) => e.id === t.assigneeEmployeeIds[0]);
                    const holder = employees.find((e) => e.id === holderOf(t));
                    const st = statusOf(t);
                    const proj = projects.find((p) => p.id === t.projectId)?.title ?? '';
                    return (
                      <tr key={t.id} onClick={() => openTaskPopup(t.id)} className="border-t border-line hover:bg-soft cursor-pointer">
                        <td className="px-[18px] py-2.5"><b className="block font-semibold text-ink truncate">{t.title}</b><small className="block text-[12px] text-ink-3 truncate">{proj}{subtaskCount(t.id)}{urgency(t.priority) && ` · เร่งด่วน${urgency(t.priority)}`}</small></td>
                        <td className="px-3 py-2.5"><span className="block text-ink truncate">{to ? displayName(to) : '—'}</span><small className="block text-[12px] text-ink-3 truncate">{to?.role ?? ''}</small></td>
                        <td className="px-3 py-2.5">{holder ? <span className="flex items-center gap-2 min-w-0">{avatar(holder, 24)}<span className="truncate text-ink">{displayName(holder)}</span></span> : '—'}</td>
                        <td className="px-3 py-2.5 text-center"><span className={PILL} style={{ backgroundColor: st.bg, color: st.fg }}><i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: st.dot }} />{st.l}</span></td>
                        <td className="px-3 py-2.5 text-center text-ink-3 whitespace-nowrap">{t.dueDate ?? '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* Phone: short rows — task, who has it now, status. */}
            <ul className="md:hidden border-t border-line divide-y divide-line">
              {assigned.slice(0, 20).map((t) => {
                const holder = employees.find((e) => e.id === holderOf(t));
                const st = statusOf(t);
                return (
                  <li key={t.id}>
                    <button type="button" onClick={() => openTaskPopup(t.id)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-soft cursor-pointer">
                      <span className="min-w-0 flex-1"><b className="block text-[13.5px] font-semibold text-ink truncate">{t.title}</b><small className="block text-[12px] text-ink-3 truncate">อยู่ที่{holder ? displayName(holder) : '—'} · {t.dueDate ?? 'ไม่มีกำหนดส่ง'}</small></span>
                      <span className={PILL} style={{ backgroundColor: st.bg, color: st.fg }}>{st.l}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      {createPortal(
        <AnimatePresence>
          {formOpen && (
            <motion.div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-0 sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <div className="absolute inset-0 bg-[rgba(15,19,26,.42)]" onClick={() => setFormOpen(false)} />
              <motion.div role="dialog" aria-modal="true" aria-label="มอบหมายงาน" initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 8, opacity: 0 }} transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="relative w-full max-w-[860px] h-dvh sm:h-auto sm:max-h-[92vh] flex flex-col bg-white sm:rounded-[18px] shadow-2xl overflow-hidden">
                <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-line">
                  <h2 className="text-[20px] font-bold text-ink">มอบหมายงาน</h2>
                  <button type="button" onClick={() => setFormOpen(false)} aria-label="ปิด" className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"><X size={19} /></button>
                </div>
                <div className="flex-1 overflow-y-auto px-6 py-5 flex flex-col gap-4">
                  {/* ประเภท + มอบให้: two small switches on one row (mockup 2569-11-30) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <span className={label}>ประเภท</span>
                      <div role="radiogroup" aria-label="ประเภท" className={SEG}>
                        {([['task', 'งาน', FileText], ['project', 'โปรเจกต์', Folder]] as const).map(([k, l, Icon]) => (
                          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => { setKind(k); setDone(''); setError(''); }}
                            className={`${SEG_BTN} ${kind === k ? SEG_ON : 'text-ink-2 hover:text-ink cursor-pointer'}`}><Icon size={14} /> {l}</button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <span className={label}>มอบให้</span>
                      <div role="radiogroup" aria-label="มอบให้" className={SEG}>
                        {MODES.map(({ key, Icon }) => (
                          <button key={key} type="button" role="radio" aria-checked={mode === key} onClick={() => setMode(key)}
                            className={`${SEG_BTN} ${mode === key ? SEG_ON : 'text-ink-2 hover:text-ink cursor-pointer'}`}><Icon size={14} /> {key === 'person' ? 'คน' : 'หัวหน้าฝ่าย'}</button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {mode === 'person' ? (
                    <div className={`grid grid-cols-1 gap-3 ${isProject ? '' : 'sm:grid-cols-2'}`}>
                      <PeoplePicker
                        id="as-people"
                        label={<>มอบให้ใคร{isProject
                          ? <span className="font-normal text-ink-3"> · คนแรก = เจ้าของโปรเจกต์{personIds.length > 1 ? ' ที่เหลือ = ทีม' : ''}</span>
                          : personIds.length > 1 && <span className="font-normal text-ink-3"> · คนละ 1 งาน</span>}</>}
                        tags={isProject && personIds[0] ? { [personIds[0]]: 'เจ้าของ' } : undefined}
                        people={byLoad(staff)}
                        value={personIds}
                        onChange={setPersonIds}
                        multiple
                        placeholder="เลือกคน"
                        sub={(e) => divOf(e)}
                        meta={(e) => <LoadMeta n={openCount.get(e.id) ?? 0} />}
                      />
                      {!isProject && <PeoplePicker
                        id="as-reviewer"
                        label="ผู้ตรวจ"
                        people={reviewerChoices}
                        value={reviewerId ? [reviewerId] : []}
                        onChange={(ids) => { setReviewerId(ids[0] ?? ''); if (ids.length) setRevMissing(false); }}
                        open={revOpen}
                        onOpenChange={setRevOpen}
                        invalid={revMissing}
                        placeholder="เลือกผู้ตรวจ"
                        tags={headTags}
                        disabled={Object.fromEntries(personIds.map((id) => [id, 'คนทำ']))}
                        headerExtra={
                          <button type="button" aria-pressed={important} onClick={() => setImportant((v) => !v)}
                            className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[12px] font-semibold cursor-pointer transition-colors ${important ? 'border-[#E0566F] bg-[#FBEFF1] text-[#9E3A4B]' : 'border-line-2 text-ink-2 hover:bg-soft'}`}>
                            <Flag size={12} className={important ? 'fill-current' : ''} /> งานสำคัญ · คุณตรวจต่อ
                          </button>
                        }
                      />}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div>
                        <label htmlFor="as-div" className={label}>ฝ่าย</label>
                        <select id="as-div" className={field} value={division} onChange={(e) => { setDivision(e.target.value); setDivPickId(''); }}>
                          <option value="">เลือกฝ่าย…</option>
                          {divisions.map((d) => <option key={d} value={d}>{d}</option>)}
                        </select>
                      </div>
                      {division && (divHead ? (
                        <div role="radiogroup" aria-label="ส่งให้" className={`grid gap-2 ${divOptions.length > 1 ? 'sm:grid-cols-2' : ''}`}>
                          {divOptions.map((o) => {
                            const on = o.person.id === divHead.id;
                            return (
                              <button key={o.person.id} type="button" role="radio" aria-checked={on} onClick={() => setDivPickId(o.person.id)}
                                className={`flex items-center gap-3 rounded-xl border px-3.5 py-3 text-left text-[13px] cursor-pointer transition-colors ${on ? 'border-brand bg-brand-soft' : 'border-line bg-white hover:border-line-2'}`}>
                                {avatar(o.person, 34)}
                                <span className="min-w-0"><b className="block text-ink truncate">{o.person.name}</b><small className="text-ink-3">{o.via === 'deputy' ? 'ผู้แทนหัวหน้าฝ่าย' : 'หัวหน้าฝ่าย'} · งานค้าง {openCount.get(o.person.id) ?? 0}</small></span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="flex items-center gap-2 rounded-xl bg-soft px-3.5 py-3 text-[13px] text-ink-2"><Info size={15} className="shrink-0 text-ink-3" /> ฝ่ายนี้ยังไม่ได้ตั้งหัวหน้า · ตั้งได้ที่ โครงสร้างองค์กร → หัวหน้าฝ่าย หรือเลือก "มอบให้คน"</p>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-4">
                    <div className="sm:col-span-2">
                      <label htmlFor="as-title" className={label}>{isProject ? 'ชื่อโปรเจกต์' : 'งาน'}</label>
                      <input id="as-title" className={field} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={isProject ? 'เช่น เปิดสาขาใหม่ เชียงใหม่' : 'เช่น สรุปยอดขายไตรมาส 4 พร้อมข้อเสนอ'} />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="as-desc" className={label}>รายละเอียด <span className="font-normal text-ink-3">· ไม่บังคับ</span></label>
                      <textarea id="as-desc" rows={2} className={`${field} h-auto py-2 resize-y min-h-[60px]`} value={desc} onChange={(e) => setDesc(e.target.value)} />
                    </div>
                    {!isProject && <div>
                      <label htmlFor="as-p" className={label}>โครงการ</label>
                      <select id="as-p" className={field} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                        <option value="">เลือกโครงการ…</option>
                        {openProjects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                      </select>
                    </div>}
                    <div>
                      <label htmlFor="as-due" className={label}>{isProject ? 'กำหนดเสร็จ' : 'กำหนดส่ง'}{isProject && <span className="font-normal text-ink-3"> · ไม่บังคับ</span>}</label>
                      <input id="as-due" type="date" className={field} value={due} onChange={(e) => setDue(e.target.value)} />
                    </div>
                    {mode === 'division' && !isProject && (
                    <div className="sm:col-span-2">
                      <span className={label}>ส่งตรวจ</span>
                        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2">
                          <span className="flex items-center gap-1" aria-hidden>
                            <i className="w-2 h-2 rounded-full bg-[#3D74E0]" /><em className="w-3 h-px bg-line-2" /><i className="w-2 h-2 rounded-full bg-[#7C8BA5]" />
                            {important && <><em className="w-3 h-px bg-line-2" /><i className="w-2 h-2 rounded-full bg-[#E59A1A]" /></>}
                          </span>
                          <b className="text-[13px] text-ink">{important ? 'หัวหน้า → คุณ (ผู้บริหาร)' : 'หัวหน้า'}</b>
                          <button type="button" aria-pressed={important} onClick={() => setImportant((v) => !v)}
                            className={`ml-auto inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-[12.5px] font-semibold cursor-pointer transition-colors ${important ? 'border-[#E0566F] bg-[#FBEFF1] text-[#9E3A4B]' : 'border-line-2 text-ink-2 hover:bg-soft'}`}>
                            <Flag size={13} className={important ? 'fill-current' : ''} /> งานสำคัญ
                          </button>
                        </div>
                    </div>
                    )}
                    <div className="sm:col-span-2"><PriorityPicker value={priority} onChange={setPriority} /></div>
                  </div>

                  <AnimatePresence>
                    {done && (
                      <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="status"
                        className="flex items-center gap-2 rounded-xl bg-[#E7F6EC] text-[#15803D] px-3.5 py-2.5 text-[13px] font-medium">
                        <CheckCircle2 size={16} /> <span className="flex-1">{done}</span>
                        <button type="button" onClick={() => setDone('')} className="text-xs font-semibold underline underline-offset-2 cursor-pointer">ปิด</button>
                      </motion.p>
                    )}
                  </AnimatePresence>
                  {error && <p className="text-xs font-medium text-[#B42318]">{error}</p>}
                </div>
                <div className="flex items-center justify-between gap-2 px-6 py-3.5 border-t border-line">
                  <span className="flex gap-2 ml-auto">
                    <button type="button" className={BTN} onClick={() => setFormOpen(false)}>ยกเลิก</button>
                    <button type="button" className={BTN_PRI} disabled={!ready || busy} onClick={save}>
                      <Send size={15} /> {busy ? 'กำลังมอบหมาย…' : isProject ? 'มอบโปรเจกต์' : mode === 'person' && personIds.length > 1 ? `มอบหมายให้ ${personIds.length} คน` : 'มอบหมายงาน'}
                    </button>
                  </span>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}
