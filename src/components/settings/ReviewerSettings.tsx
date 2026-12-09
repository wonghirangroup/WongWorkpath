import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Lock, X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { reloadReviewerSettings, updateMyReviewers, updateReviewerSettings, useReviewerSettings } from '../../lib/reviewerSettings';
import type { MyReviewers, ReviewerSettings as Settings } from '../../lib/api';
import { displayName } from '../../lib/people';
import PeoplePicker from '../ui/PeoplePicker';
import EmployeeAvatar from '../EmployeeAvatar';
import Dropdown from '../Dropdown';

// ตั้งค่า → ผู้ตรวจงาน (ผู้ใช้ 2569-12-09): who a new project task goes to for review — set once instead of every time.
// The add-task form pre-fills, first that applies: ของฉัน (this project → ทุกโครงการ) → the project's ผู้แทน →
// the executives below → every executive. ของฉัน = anyone but executives (they review their own), for themselves.
// ค่าตั้งต้นของบริษัท = executives edit, everyone sees; its ผู้แทน is the same person as ผู้แทนโครงการ in
// ตั้งค่าโครงการ (one per project).
const LIVE = (s: string) => s !== 'completed' && s !== 'cancelled';
const EMPTY_MINE: MyReviewers = { defaultIds: [], projects: [] };
const company = (v: Settings) => ({ executiveIds: v.executiveIds, delegates: v.delegates });

function Block({ title, tag, dirty, busy, note, onCancel, onSave, children }: {
  title: string; tag?: ReactNode; dirty: boolean; busy: boolean; note: string; onCancel: () => void; onSave?: () => void; children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-line">
      <div className="flex flex-wrap items-center gap-2 px-4 min-h-[52px] py-2 border-b border-line">
        <h3 className="text-[14px] font-semibold text-ink">{title}</h3>
        {tag}
        <span className="ml-auto flex items-center gap-2">
          {note && !dirty && <span role="status" className="text-[12.5px] text-[#12753F]">{note}</span>}
          {onSave && dirty && <>
            <button type="button" onClick={onCancel} className="h-8 px-3 rounded-lg border border-line-2 text-[12.5px] font-semibold text-ink hover:bg-soft cursor-pointer">ยกเลิก</button>
            <button type="button" onClick={onSave} disabled={busy} className="h-8 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50">{busy ? 'กำลังบันทึก…' : 'บันทึก'}</button>
          </>}
        </span>
      </div>
      <div className="divide-y divide-line">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: ReactNode; children?: ReactNode }) {
  return (
    <div className="grid sm:grid-cols-[200px_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 px-4 py-2.5">
      <div className="min-w-0 text-[13px] text-ink-2">{label}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const removeBtn = (label: string, onClick: () => void) => (
  <button type="button" onClick={onClick} aria-label={label} className="shrink-0 w-6 h-6 rounded-md grid place-items-center text-ink-3 hover:text-[#B42318] hover:bg-[#FDF2F3] cursor-pointer"><X size={13} /></button>
);

export default function ReviewerSettings() {
  const { employees, projects, currentUser, refreshShared } = useAppData();
  const saved = useReviewerSettings();
  const isExec = currentUser?.accountType === 'executive';
  const [draft, setDraft] = useState<Settings | null>(null);
  const [mine, setMine] = useState<MyReviewers | null>(null);
  const [busy, setBusy] = useState<'' | 'mine' | 'company'>('');
  const [note, setNote] = useState({ mine: '', company: '' });
  useEffect(() => { void reloadReviewerSettings(); }, []);
  useEffect(() => { if (saved) { setDraft(company(saved)); setMine(saved.mine ?? EMPTY_MINE); } }, [saved]);

  const active = useMemo(() => employees.filter((e) => e.isActive !== false), [employees]);
  const live = useMemo(() => (projects ?? []).filter((p) => LIVE(p.status)), [projects]);
  if (!saved || !draft || !mine) return <p className="px-4 sm:px-6 pb-6 text-[13px] text-ink-3">กำลังโหลด…</p>;

  const byId = new Map(employees.map((e) => [e.id, e]));
  const projectName = (id: string) => live.find((p) => p.id === id)?.title ?? 'โครงการที่ปิดแล้ว';
  const executives = active.filter((e) => e.accountType === 'executive');
  const others = active.filter((e) => e.id !== currentUser?.id);
  const savedMine = saved.mine ?? EMPTY_MINE;
  const myDirty = JSON.stringify(mine) !== JSON.stringify(savedMine);
  const dirty = JSON.stringify(draft) !== JSON.stringify(company(saved));
  const myFree = live.filter((p) => !mine.projects.some((x) => x.projectId === p.id));
  const taken = new Set(draft.delegates.flatMap((d) => d.projectIds));
  const free = live.filter((p) => !taken.has(p.id));
  const names = (ids: string[]) => ids.map((id) => { const e = byId.get(id); return e ? displayName(e) : ''; }).filter(Boolean).join(', ');
  const editMine = (m: MyReviewers) => { setMine(m); setNote((n) => ({ ...n, mine: '' })); };
  const edit = (d: Settings) => { setDraft(d); setNote((n) => ({ ...n, company: '' })); };
  const setDelegate = (employeeId: string, projectIds: string[]) => edit({ ...draft, delegates: draft.delegates.map((d) => (d.employeeId === employeeId ? { ...d, projectIds } : d)) });

  const run = async (which: 'mine' | 'company', fn: () => Promise<unknown>) => {
    setBusy(which);
    try { await fn(); setNote((n) => ({ ...n, [which]: 'บันทึกแล้ว' })); }
    catch (e) { setNote((n) => ({ ...n, [which]: e instanceof Error ? e.message : 'บันทึกไม่สำเร็จ' })); }
    finally { setBusy(''); }
  };
  const saveMine = () => run('mine', () => updateMyReviewers({ ...mine, projects: mine.projects.filter((p) => p.reviewerIds.length) }));
  const saveCompany = () => run('company', async () => { await updateReviewerSettings({ ...draft, delegates: draft.delegates.filter((d) => d.projectIds.length) }); refreshShared(); });

  return (
    <div className="px-4 sm:px-6 pb-6 flex-1">
      <div className="border-t border-line pt-5 space-y-4">
        {!isExec && (
          <Block title="ของฉัน" dirty={myDirty} busy={busy === 'mine'} note={note.mine} onCancel={() => editMine(savedMine)} onSave={saveMine}>
            <Row label="ทุกโครงการ">
              <PeoplePicker id="rv-my" label="" people={others} value={mine.defaultIds} multiple onChange={(ids) => editMine({ ...mine, defaultIds: ids })} placeholder="ตามค่าตั้งต้นของบริษัท" />
            </Row>
            {mine.projects.map((p) => (
              <Row key={p.projectId} label={<span className="flex items-center gap-1 text-ink"><span className="truncate">{projectName(p.projectId)}</span>{removeBtn(`เอา ${projectName(p.projectId)} ออก`, () => editMine({ ...mine, projects: mine.projects.filter((x) => x.projectId !== p.projectId) }))}</span>}>
                <PeoplePicker id={`rv-my-${p.projectId}`} label="" people={others} value={p.reviewerIds} multiple placeholder="เลือกผู้ตรวจ"
                  onChange={(ids) => editMine({ ...mine, projects: mine.projects.map((x) => (x.projectId === p.projectId ? { ...x, reviewerIds: ids } : x)) })} />
              </Row>
            ))}
            {myFree.length > 0 && (
              <Row label={<div className="max-w-[200px]"><Dropdown<string> value="" placeholder="+ เฉพาะโครงการ" onChange={(pid) => pid && editMine({ ...mine, projects: [...mine.projects, { projectId: pid, reviewerIds: [] }] })}
                options={myFree.map((p) => ({ value: p.id, label: p.title }))} /></div>} />
            )}
          </Block>
        )}

        <Block title={isExec ? 'ผู้ตรวจของแต่ละโครงการ' : 'ค่าตั้งต้นของบริษัท'} dirty={dirty} busy={busy === 'company'} note={note.company} onCancel={() => edit(company(saved))} onSave={isExec ? saveCompany : undefined}
          tag={!isExec && <span className="inline-flex items-center gap-1 rounded-md bg-soft-2 px-1.5 py-px text-[11.5px] text-ink-2"><Lock size={11} />ผู้บริหารตั้ง</span>}>
          {/* With one executive there's nothing to choose — the row just names them. */}
          <Row label="ไม่มีผู้แทน → ผู้บริหาร">
            {isExec && executives.length > 1
              ? <PeoplePicker id="rv-exec" label="" people={executives} value={draft.executiveIds} multiple onChange={(ids) => edit({ ...draft, executiveIds: ids })} placeholder="ผู้บริหารทุกคน" />
              : <span className="text-[13px] text-ink">{names(draft.executiveIds.length ? draft.executiveIds : executives.map((e) => e.id)) || '—'}</span>}
          </Row>
          {draft.delegates.map((d) => {
            const e = byId.get(d.employeeId);
            return (
              <Row key={d.employeeId} label={
                <span className="flex items-center gap-2 text-ink">
                  {e?.avatar ? <img src={e.avatar} alt="" className="w-6 h-6 rounded-full object-cover" /> : <EmployeeAvatar name={e?.name ?? d.employeeId} sizePx={24} />}
                  <span className="truncate">{e ? displayName(e) : d.employeeId}</span>
                  {isExec && removeBtn(`เอา ${e ? displayName(e) : ''} ออก`, () => edit({ ...draft, delegates: draft.delegates.filter((x) => x.employeeId !== d.employeeId) }))}
                </span>}>
                <div className="flex flex-wrap items-center gap-1.5">
                  {d.projectIds.map((pid) => (
                    <span key={pid} className="inline-flex items-center gap-0.5 rounded-lg bg-soft-2 pl-2.5 pr-1 h-8 text-[12.5px] text-ink">
                      {projectName(pid)}{isExec && removeBtn(`เอา ${projectName(pid)} ออก`, () => setDelegate(d.employeeId, d.projectIds.filter((x) => x !== pid)))}
                    </span>
                  ))}
                  {isExec && free.length > 0 && (
                    <div className="w-48"><Dropdown<string> value="" placeholder="+ โครงการ" onChange={(pid) => pid && setDelegate(d.employeeId, [...d.projectIds, pid])}
                      options={free.map((p) => ({ value: p.id, label: p.title }))} /></div>
                  )}
                </div>
              </Row>
            );
          })}
          {isExec ? (
            <Row label={<div className="max-w-[200px]"><PeoplePicker id="rv-add" label="" value={[]} placeholder="+ ผู้แทน"
              people={active.filter((e) => e.accountType !== 'executive' && !draft.delegates.some((d) => d.employeeId === e.id))}
              onChange={(ids) => { const id = ids[0]; if (id) edit({ ...draft, delegates: [...draft.delegates, { employeeId: id, projectIds: [] }] }); }} /></div>} />
          ) : draft.delegates.length === 0 && <Row label="ผู้แทน"><span className="text-[13px] text-ink-3">—</span></Row>}
        </Block>
      </div>
    </div>
  );
}
