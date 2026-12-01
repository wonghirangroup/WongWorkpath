import { useState, useEffect, useId, useLayoutEffect, useRef, FormEvent, KeyboardEvent, ReactNode } from 'react';
import { Globe, Lock } from 'lucide-react';
import { NOT_READY } from '../ui/wp';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X, Folder, Pencil, Plus, Search, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Circle, FolderOpen, Info, Layers, Rocket, Users } from 'lucide-react';
import { StepFlow, StepHeading, WIZARD_PANEL, WizardHeader } from './TemplatePickerModal';
import { Employee } from '../../types';
import { ProjectPriority, ProjectStatus, ProjectRow, CustomProjectStatus, CustomProjectType } from './types';
import { STATUS_LABEL, STATUS_PILL, PROJECT_TYPE_META, PROJECT_TYPE_OPTIONS } from './statusMeta';
import { ApiError, CreateProjectPayload } from '../../lib/api';
import { formatThaiDateShort } from '../../lib/datetime';
import { formatThousands } from '../../lib/numberFormat';
import { computePanelPlacement, PanelPlacement } from '../../lib/floatingPanel';
import Tooltip from '../Tooltip';
import EmployeeAvatar from '../EmployeeAvatar';
import ThaiDatePicker from '../ThaiDatePicker';
import Dropdown from '../Dropdown';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { useConfirm } from '../../context/ConfirmContext';
import { useAppData } from '../../context/AppDataContext';
import DeadlineReminderField from '../DeadlineReminderField';
import { DEFAULT_DEADLINE_REMINDER_DAYS, reminderLimit } from '../../lib/deadlineReminders';
import { selectableProjectStatuses } from '../../lib/projectApproval';
import { canSeeAllProjects } from '../../lib/permissions';
import PriorityPicker, { PriorityBadge } from './PriorityPicker';

// Re-exported for backward compatibility — every other file that formats a Thai date already
// imports this from here; the implementation itself now lives in lib/datetime.ts so ThaiDatePicker
// (and other lib/ code) can use it without importing back from this component.
export { formatThaiDateShort };

export const STATUS_OPTIONS: ProjectStatus[] = ['draft', 'pending_review', 'in_progress', 'on_hold', 'completed', 'cancelled', 'idea'];

// Numeric scale, 1 = most important — shared identically by a project's own priority and a
// task's priority (ProjectPriority in types.ts), so no translation is needed at any boundary
// (server, DB, or between this wizard and AddTaskModal/TaskDetailModal, which reuse this same
// array for task priority).
export type Priority = ProjectPriority;

export function displayName(emp: Employee): string {
  return emp.nickname || emp.name;
}

// Shared avatar + name + role row so both the single- and multi-select dropdowns show the same
// profile-picture-and-position detail, not just a bare name.
function EmployeeOptionRow({ emp }: { emp: Employee }) {
  return (
    <span className="flex items-center gap-2.5 min-w-0">
      {emp.avatar ? (
        <img src={emp.avatar} alt="" className="w-7 h-7 rounded-full object-cover shrink-0" />
      ) : (
        <EmployeeAvatar name={emp.name} sizePx={28} />
      )}
      <span className="min-w-0">
        <span className="block truncate text-slate-800">{displayName(emp)}</span>
        {/* ผู้บริหาร/หัวหน้าฝ่าย sit over a whole ฝ่าย and are exempt from needing a department (see
            employees.ts's isDepartmentExempt) — falls back to showing their division instead of a
            dangling "role · " with nothing after it. */}
        <span className="block truncate text-[11px] text-slate-500">
          {emp.role}{(emp.department || emp.division) ? ` · ${emp.department || emp.division}` : ''}
        </span>
      </span>
    </span>
  );
}

// The suggestion list's own max height before it scrolls (10rem — three avatar+role rows), same as
// the old absolute panel's `max-h-40`. The large variant shows a little more.
const MULTISELECT_PANEL_MAX_HEIGHT = 160;
const MULTISELECT_PANEL_MAX_HEIGHT_LARGE = 240;

// Matches name, nickname, position and แผนก/ฝ่าย — what people actually type when looking someone up.
function employeeMatches(emp: Employee, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [emp.name, emp.nickname, emp.role, emp.department, emp.division]
    .some((v) => (v ?? '').toLowerCase().includes(q));
}

// Same search-to-add pattern, but keeps a running list of picked employees as removable chips
// below the input instead of collapsing to a single value. Keyboard: ↑/↓ to move, Enter to pick,
// Escape closes the list (without also closing the modal it sits in).
// `lockedNotes` lists people who can't be picked here, with why (e.g. "อยู่ในโครงการแล้ว") — they
// still show in the list, greyed out, so nobody wonders where they went. `size="lg"` is the taller
// field with a search icon and bigger chips (เพิ่มผู้รับผิดชอบ).
export function EmployeeMultiSelect({
  employees,
  valueIds,
  onChange,
  placeholder,
  lockedNotes,
  size = 'md',
  inputId,
}: {
  employees: Employee[];
  valueIds: string[];
  onChange: (ids: string[]) => void;
  placeholder: string;
  lockedNotes?: Record<string, string>;
  size?: 'md' | 'lg';
  inputId?: string;
}) {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [placement, setPlacement] = useState<PanelPlacement | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const large = size === 'lg';
  const listId = useId();

  // The suggestion list renders through a portal with fixed positioning (same as Dropdown) instead
  // of as an absolute child of the field: inside a modal, an in-flow absolute panel was clipped by
  // the form body's own overflow and hidden behind the footer buttons whenever the field sat near
  // the bottom. Placement (flip above / shrink to fit) is shared with Dropdown via floatingPanel.ts.
  const reposition = () => {
    if (inputRef.current) setPlacement(computePanelPlacement(inputRef.current.getBoundingClientRect(), large ? MULTISELECT_PANEL_MAX_HEIGHT_LARGE : MULTISELECT_PANEL_MAX_HEIGHT));
  };
  useLayoutEffect(() => {
    if (isOpen) reposition();
  }, [isOpen]);

  useEffect(() => {
    // The panel now lives outside `ref` (it's portaled to <body>), so a mousedown inside it must
    // count as "inside" too — otherwise picking an option would close the list before the click lands.
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || panelRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Re-anchor (rather than close) when the page/modal scrolls or the window resizes while open —
  // focusing a field near an edge can itself trigger a scroll, which must not slam the list shut.
  useEffect(() => {
    if (!isOpen) return;
    const onMove = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) return;
      reposition();
    };
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [isOpen]);

  const selectedEmployees = employees.filter((e) => valueIds.includes(e.id));
  const filtered = employees.filter((e) => !valueIds.includes(e.id) && employeeMatches(e, query));
  const pickable = filtered.filter((e) => !lockedNotes?.[e.id]);
  useEffect(() => { setActiveIndex(0); }, [query, isOpen]);

  const pick = (emp: Employee) => {
    onChange([...valueIds, emp.id]);
    setQuery('');
    setIsOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIsOpen(true); setActiveIndex((i) => Math.min(i + 1, Math.max(pickable.length - 1, 0))); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') {
      // Never let Enter submit/advance the surrounding form while the list is in use.
      if (isOpen) { e.preventDefault(); e.stopPropagation(); if (pickable[activeIndex]) pick(pickable[activeIndex]); }
    } else if (e.key === 'Escape' && isOpen) {
      // Close just the list — stopPropagation keeps the modal's own Escape-to-close from firing too.
      e.preventDefault(); e.nativeEvent.stopImmediatePropagation(); e.stopPropagation(); setIsOpen(false);
    }
  };

  const activeId = isOpen && pickable[activeIndex] ? `${listId}-${pickable[activeIndex].id}` : undefined;
  const emptyText = query.trim()
    ? 'ไม่พบพนักงานที่ค้นหา'
    : employees.length === 0 ? 'ยังไม่มีพนักงานให้เลือก' : 'เลือกครบทุกคนแล้ว';

  return (
    <div>
      <div className="relative" ref={ref}>
        {large && <Search size={20} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" aria-hidden />}
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          placeholder={placeholder}
          value={query}
          onFocus={() => setIsOpen(true)}
          onKeyDown={onKeyDown}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          className={large
            ? 'w-full h-12 pl-12 pr-4 text-base border border-slate-300 rounded-xl placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF] focus:ring-2 focus:ring-[#0066FF]/15'
            : 'w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]'}
        />
        {isOpen && placement && createPortal(
          <div
            ref={panelRef}
            id={listId}
            role="listbox"
            style={{
              position: 'fixed',
              top: placement.top,
              bottom: placement.bottom,
              left: placement.left,
              width: placement.width,
              maxHeight: placement.maxHeight,
            }}
            className="z-60 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg py-1"
          >
            {filtered.length === 0 ? (
              <p className="px-3 py-2.5 text-sm text-slate-500">{emptyText}</p>
            ) : (
              filtered.map((emp) => {
                const lockNote = lockedNotes?.[emp.id];
                const isActive = !lockNote && pickable[activeIndex]?.id === emp.id;
                return (
                  <button
                    key={emp.id}
                    id={`${listId}-${emp.id}`}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    aria-disabled={Boolean(lockNote)}
                    disabled={Boolean(lockNote)}
                    onMouseEnter={() => { if (!lockNote) setActiveIndex(pickable.findIndex((p) => p.id === emp.id)); }}
                    onClick={() => pick(emp)}
                    className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 ${lockNote ? 'cursor-not-allowed opacity-70' : `cursor-pointer ${isActive ? 'bg-[#E8F1FF]' : 'hover:bg-[#F7FAFF]'}`}`}
                  >
                    <EmployeeOptionRow emp={emp} />
                    {lockNote && <span className="shrink-0 text-[11px] font-semibold text-[#515151] bg-slate-100 rounded-full px-2 py-0.5">{lockNote}</span>}
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )}
      </div>
      {selectedEmployees.length > 0 && (
        <div className={`flex flex-wrap ${large ? 'gap-2 mt-3' : 'gap-1.5 mt-2'}`}>
          {selectedEmployees.map((emp) => (
            <Tooltip key={emp.id} content={emp.role}>
              <span
                className={large
                  ? 'inline-flex items-center gap-2 bg-[#E8F1FF] text-[#272220] text-sm font-bold pl-1 pr-2.5 py-1 rounded-full'
                  : 'inline-flex items-center gap-1.5 bg-[#E8F1FF] text-[#0066FF] text-xs font-medium pl-1 pr-2.5 py-1 rounded-full'}
              >
                {emp.avatar ? (
                  <img src={emp.avatar} alt="" className={`${large ? 'w-7 h-7' : 'w-5 h-5'} rounded-full object-cover`} />
                ) : (
                  <EmployeeAvatar name={emp.name} sizePx={large ? 28 : 20} />
                )}
                {displayName(emp)}
                <button
                  type="button"
                  aria-label={`เอา ${displayName(emp)} ออก`}
                  onClick={() => onChange(valueIds.filter((id) => id !== emp.id))}
                  className={`cursor-pointer ${large ? 'text-[#0066FF] hover:text-[#0041B8] p-0.5' : 'hover:text-[#0052d6]'}`}
                >
                  <X size={large ? 16 : 11} />
                </button>
              </span>
            </Tooltip>
          ))}
        </div>
      )}
    </div>
  );
}

// Step 4 (ตรวจสอบ) building blocks — read-only cards; editing goes through ONE "แก้ไขข้อมูล" button.
function ReviewCard({ icon: Icon, title, children }: { icon: typeof Users; title: string; children: ReactNode }) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl px-4 py-3.5 flex gap-3.5">
      <span className="w-10 h-10 rounded-xl bg-slate-100 text-[#272220] flex items-center justify-center shrink-0"><Icon size={20} /></span>
      <div className="min-w-0 flex-1">
        <h4 className="text-base font-bold text-[#272220] mb-1.5">{title}</h4>
        <dl className="space-y-1.5">{children}</dl>
      </div>
    </section>
  );
}
function ReviewRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_10px_minmax(0,1fr)] sm:grid-cols-[130px_12px_minmax(0,1fr)] items-start text-sm">
      <dt className="text-[#515151]">{label}</dt>
      <span className="text-[#515151]" aria-hidden>:</span>
      <dd className="text-[#272220] min-w-0 wrap-break-word">{children}</dd>
    </div>
  );
}
function PersonChip({ emp, note }: { emp: Employee; note?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 pl-0.5 pr-2.5 py-0.5 text-xs font-semibold text-[#272220]">
      {emp.avatar ? <img src={emp.avatar} alt="" className="w-5 h-5 rounded-full object-cover" /> : <EmployeeAvatar name={emp.name} sizePx={20} />}
      {displayName(emp)}{note ? <span className="font-normal text-[#515151]">· {note}</span> : null}
    </span>
  );
}

interface CreateProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  // Resolves with the created project — its id is needed to save this person's own "เตือนก่อนวันสิ้นสุด"
  // choice — and whether its Drive folder really came back with it (the server creates the folder in the
  // same transaction as the project, so it's both or neither).
  onCreate: (payload: Omit<CreateProjectPayload, 'createdBy'>) => Promise<{ id: string; folderCreated?: boolean }>;
  onCreated: (title: string, folderCreated: boolean, id?: string) => void;
  // Best-effort preview only — the real code (and its sequence number) is always generated
  // server-side at submit time; this just reflects it back live as the user picks a type/types
  // in an abbreviation, since the exact code can't be known until then.
  getNextCodePreview: (abbreviation: string, type: string | null) => string;
  employees: Employee[];
  existingTitles: string[];
  customStatuses: CustomProjectStatus[];
  customTypes: CustomProjectType[];
  onAddCustomType: (label: string, abbreviation: string) => Promise<CustomProjectType>;
  onDeleteCustomType: (id: string) => Promise<void>;
  // For the "โครงการหลัก" picker, offered only when type === 'SP' — filtered down to just the
  // top-level "โครงการ (P)" ones right where it's used below, not here, so the full list stays
  // available if this modal ever needs it for something else later.
  projects: ProjectRow[];
  // Steps 1–2 of the wizard (NewProjectWizard / TemplatePickerModal): what was picked there, shown
  // on the form and in the review, and how to go back to it.
  wizard: { division: string; templateName: string; templateSteps: string[]; accent: string; onBack: () => void };
}

// Sentinel dropdown value for "อื่นๆ ระบุ..." — picking it reveals free-entry name/abbreviation
// inputs; the real custom type is only actually created (via onAddCustomType) at final submit, so
// backing out of the wizard without submitting never pollutes the shared custom-type list.
const CUSTOM_TYPE_VALUE = '__custom__';

// Same silent auto-rename convention as CredentialVault's getUniqueLabel — a collision never
// blocks submission, it just gets a numeric suffix appended and the user is told so.
export function getUniqueTitle(desiredTitle: string, existingTitles: string[]): string {
  const trimmed = desiredTitle.trim();
  if (!trimmed) return trimmed;
  const lowerExisting = existingTitles.map((t) => t.trim().toLowerCase());
  if (!lowerExisting.includes(trimmed.toLowerCase())) return trimmed;
  let suffix = 2;
  while (lowerExisting.includes(`${trimmed}${suffix}`.toLowerCase())) suffix++;
  return `${trimmed}${suffix}`;
}

// "ตัวย่อชื่อโครงการ" suggestion — initials of the title's Latin words ("Grow store" → "GS"), or the
// capitals of a single CamelCase word ("WongWorkpath" → "WW"), else that word's first 2 letters.
// Thai has no word spacing or capital letters to key initials off, so a Thai-only title suggests
// nothing and the user types the abbreviation in themselves.
function deriveAbbreviation(title: string): string {
  const words = title.split(/\s+/).map((w) => w.replace(/[^A-Za-z]/g, '')).filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) {
    const capitals = words[0].replace(/[^A-Z]/g, '');
    return (capitals.length >= 2 ? capitals : words[0].slice(0, 2)).slice(0, 4).toUpperCase();
  }
  return words.slice(0, 4).map((w) => w[0]).join('').toUpperCase();
}

// Persists a real project row via onCreate (see AppDataContext's handleAddProject / the
// server/routes/projects.ts API) before firing onCreated for the success toast — if the API call
// fails, the form stays open and shows the error instead of closing, same pattern as
// EmployeeManagement's add-employee form. "ผู้รับผิดชอบงาน"/assigneeIds (shown as "ผู้รับผิดชอบร่วม"
// in the step 3 summary) is sent through as memberEmployeeIds and shows up in the project detail
// page's "ทีม" tab. The optional "create a folder" choice is sent along as createFolderName and the
// server creates the folder in the same transaction as the project, so a failed save leaves no
// stray folder behind in Drive.
export default function CreateProjectModal({ isOpen, onClose, onCreate, onCreated, getNextCodePreview, employees, existingTitles, customStatuses, customTypes, onAddCustomType, onDeleteCustomType, projects, wizard }: CreateProjectModalProps) {
  // Wizard steps 3 (ข้อมูลโครงการ — one page) and 4 (ตรวจสอบ).
  const [step, setStep] = useState<'form' | 'review'>('form');
  const [title, setTitle] = useState('');
  const [renameNotice, setRenameNotice] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<string | null>(null);
  const [customTypeName, setCustomTypeName] = useState('');
  const [customTypeAbbrev, setCustomTypeAbbrev] = useState('');
  const [parentProjectId, setParentProjectId] = useState<string | null>(null);
  const [abbreviation, setAbbreviation] = useState('');
  // Once the user types their own abbreviation, retyping the title stops overwriting it.
  const [abbreviationTouched, setAbbreviationTouched] = useState(false);
  const [ownerIds, setOwnerIds] = useState<string[]>([]);
  const [priority, setPriority] = useState<Priority | null>(null);
  const [status, setStatus] = useState<string>('draft');
  const [budget, setBudget] = useState('');
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [memberDuties, setMemberDuties] = useState<Record<string, string>>({});
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  // My own "เตือนก่อนวันสิ้นสุด" choice — held here (null = the default) until the project exists.
  const [pendingReminder, setPendingReminder] = useState<number[] | null>(null);
  const { handleSetDeadlineReminder, currentUser } = useAppData();
  // อนุมัติโครงการ: only ผู้บริหาร may create a project straight into a working status.
  const isExecutive = currentUser ? canSeeAllProjects(currentUser) : false;
  const [createFolder, setCreateFolder] = useState(true);
  const [folderName, setFolderName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const confirm = useConfirm();
  // Only surfaced by the type dropdown's delete (X) button below — kept separate from formError
  // since it's not part of the project-creation flow and shouldn't block/clear alongside it.
  const [deleteTypeError, setDeleteTypeError] = useState('');

  // "ลบประเภทที่สร้างผิด" — a custom type is only ever created a step earlier in this same wizard
  // (there's no separate management screen for it), so undoing a mistake belongs right here next
  // to where it was added. Server refuses (409) if any project already uses it.
  const handleDeleteCustomType = async (customType: CustomProjectType) => {
    const confirmed = await confirm({
      title: 'ยืนยันการลบประเภทโครงการ?',
      message: `ลบประเภท "${customType.label} (${customType.id})" ออกจากระบบ`,
      tone: 'danger',
      confirmLabel: 'ลบ',
    });
    if (!confirmed) return;
    setDeleteTypeError('');
    try {
      await onDeleteCustomType(customType.id);
      if (type === customType.id) setType(null); // was selected — clear it, it no longer exists
    } catch (err) {
      setDeleteTypeError(err instanceof ApiError ? err.message : 'ลบประเภทโครงการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
  };

  // Step 3 is a read-only summary with no input fields — without this, reaching it (by button
  // click or by Enter) leaves nothing focused at all, so a further Enter press has no element to
  // bubble a keydown from and silently does nothing. Focusing the submit button gives Enter
  // somewhere to land, finishing the "Enter advances all the way to the end" behavior for real.
  useEffect(() => {
    if (step === 'review') submitButtonRef.current?.focus();
  }, [step]);

  // "สร้างโฟลเดอร์เอกสาร" defaults to checked (see createFolder's initial state) — this seeds the
  // folder name from the title the first time step 2 is actually reached, the same "only if not
  // already set" rule the checkbox's own onChange used before it defaulted to checked at all.
  useEffect(() => {
    if (step === 'review' && createFolder && !folderName.trim()) setFolderName(title.trim());
  }, [step]);

  const resetAndClose = () => {
    setStep('form');
    setTitle('');
    setRenameNotice('');
    setDescription('');
    setType(null);
    setCustomTypeName('');
    setCustomTypeAbbrev('');
    setParentProjectId(null);
    setAbbreviation('');
    setAbbreviationTouched(false);
    setOwnerIds([]);
    setPriority(null);
    setStatus('draft');
    setBudget('');
    setAssigneeIds([]);
    setMemberDuties({});
    setStartDate('');
    setEndDate('');
    setPendingReminder(null);
    setCreateFolder(true);
    setFolderName('');
    setFormError('');
    onClose();
  };

  useEscapeToClose(isOpen, resetAndClose);

  // ตัวย่อโครงการ is required (not just auto-derived) because deriveAbbreviation only works on
  // Latin letters — a Thai-only title (the overwhelming majority here) derives nothing, and
  // without this check that silently produced a generic "PRJ-NNN" code instead of the intended
  // "{ตัวย่อ}-{ปี}-{ประเภท}-{ลำดับ}" format (see generateProjectCode server-side).
  const isCustomTypeSelected = type === CUSTOM_TYPE_VALUE;
  const isSubProject = type === 'SP';
  const topLevelProjects = projects.filter((p) => p.type === 'P');
  const step1Valid = title.trim() !== '' && type !== null && abbreviation.trim() !== ''
    && (!isCustomTypeSelected || (customTypeName.trim() !== '' && customTypeAbbrev.trim() !== ''))
    && (!isSubProject || parentProjectId !== null);
  // Only meaningful once both dates are set — an open-ended start or end date has nothing to
  // compare against yet.
  const dateOrderValid = !(startDate && endDate && endDate < startDate);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!step1Valid || !dateOrderValid || isSubmitting) return;
    setFormError('');
    setIsSubmitting(true);
    // Safety net alongside the title field's own onBlur — Enter-driven step advances don't
    // reliably fire a native blur first, so a duplicate could otherwise slip through un-renamed.
    const finalTitle = getUniqueTitle(title, existingTitles);
    try {
      // A brand-new "อื่นๆ ระบุ..." type is only actually registered here, right before the
      // project itself is created — never earlier in the wizard — so backing out without
      // submitting never leaves an orphaned custom type in the shared list. Its real (server-
      // validated, uppercased) abbreviation becomes this project's own `type` value below.
      let finalType = type;
      if (isCustomTypeSelected) {
        const createdType = await onAddCustomType(customTypeName.trim(), customTypeAbbrev.trim());
        finalType = createdType.id;
      }
      // The folder is not created here any more: the server makes it together with the project (same
      // transaction, tagged scope='โครงการ' + the project's id and saved as its docFolderId, so a task's
      // own "create folder" checkbox later nests inside it). Creating it up front from this modal is what
      // used to leave an orphan folder in Drive whenever saving the project then failed.
      const finalFolderName = folderName.trim() || finalTitle;
      const willCreateFolder = createFolder && finalFolderName !== '';
      const createdProject = await onCreate({
        title: finalTitle,
        description: description.trim() || undefined,
        type: finalType ?? undefined,
        abbreviation: abbreviation.trim() || undefined,
        parentProjectId: isSubProject ? parentProjectId ?? undefined : undefined,
        priority: priority ?? undefined,
        ownerEmployeeIds: ownerIds,
        memberEmployeeIds: assigneeIds,
        memberDuties: Object.fromEntries(
          Object.entries(memberDuties).filter(([id, duty]) => assigneeIds.includes(id) && duty.trim() !== '')
        ),
        createFolderName: willCreateFolder ? finalFolderName : undefined,
        status,
        budget: budget.trim() !== '' && !isNaN(Number(budget)) ? Number(budget) : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      });
      // Only a choice the person actually made is saved — untouched means "use the default" — and
      // only what fits the project's own time frame (the dates may have changed since it was picked).
      const savedLimit = reminderLimit(startDate, endDate);
      if (pendingReminder !== null && savedLimit) {
        handleSetDeadlineReminder('project', createdProject.id, pendingReminder.filter((d) => d <= savedLimit.maxDays));
      }
      // What the toast says comes from what really happened, not from what was asked for.
      onCreated(finalTitle, Boolean(createdProject.folderCreated), createdProject.id);
      resetAndClose();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'สร้างโครงการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  const ownerEmps = employees.filter((e) => ownerIds.includes(e.id));
  const assigneeEmps = employees.filter((e) => assigneeIds.includes(e.id));

  // Someone can't be both ผู้รับผิดชอบหลัก and ผู้รับผิดชอบร่วม at once — matches
  // AddResponsibleModal/EditProjectModal's own handleOwnersChange. The pickers below also each
  // exclude the other list's current people so it can't happen from the UI in the first place;
  // this is just the reactive cleanup half of that same rule.
  const handleOwnersChange = (ids: string[]) => {
    setOwnerIds(ids);
    setAssigneeIds((prev) => prev.filter((id) => !ids.includes(id)));
  };

  // Enter anywhere in the wizard advances to the next step, all the way through to actually
  // submitting on the final step — without this, hitting Enter in the title field on step 1 (the
  // form's only single-line text input at that point) triggers the browser's native implicit form
  // submission, which would call handleSubmit while still on step 1. Shift+Enter in the
  // "รายละเอียด" textarea still inserts a newline as usual. Step 3 has no focusable text fields, so
  // requestSubmit() is what actually lets Enter finish the wizard there (native implicit
  // submission only fires when a text field is focused, which step 3 never has).
  const handleWizardKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter') return;
    if (e.shiftKey && (e.target as HTMLElement).tagName === 'TEXTAREA') return;
    e.preventDefault();
    if (step === 'form' && step1Valid && dateOrderValid) setStep('review');
    else if (step === 'review') e.currentTarget.requestSubmit();
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div key="create-project-modal" className="fixed inset-0 z-50 flex items-center justify-center">
          {/* Clicking the backdrop no longer closes the wizard — accidental clicks outside used to
              discard whatever had been filled in already, so closing is now only possible via the
              explicit X button below. */}
          <motion.div
            className="absolute inset-0 bg-black/15 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 300, damping: 24, mass: 0.9 }}
            role="dialog" aria-modal="true" aria-label="สร้างโครงการใหม่" className={WIZARD_PANEL}
          >
            <WizardHeader
              step={step === 'form' ? 3 : 4}
              title={step === 'form' ? 'เริ่มต้นใช้งาน Template' : 'ตรวจสอบข้อมูล'}
              subtitle={step === 'form' ? 'เลือกแผนก และ Template ที่ต้องการใช้งาน พร้อมกรอกข้อมูลโครงการ' : 'ตรวจสอบรายละเอียดก่อนเริ่มโครงการ'}
              onClose={resetAndClose}
            />

            <form onSubmit={handleSubmit} onKeyDown={handleWizardKeyDown} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 min-h-0 overflow-y-auto px-6 sm:px-8 py-5 space-y-4">
                {step === 'form' && (
                  <>
                    <p className="text-[13px] text-ink-3">
                      แผนก <b className="font-semibold text-ink">{wizard.division}</b> · รูปแบบ <b className="font-semibold text-ink">{wizard.templateName}</b> · รหัส <span className="tabular-nums text-ink-2">{getNextCodePreview(abbreviation.trim().toUpperCase(), isCustomTypeSelected ? (customTypeAbbrev.trim().toUpperCase() || null) : type)}</span>
                    </p>
                    {/* ใครเห็นโครงการนี้ (mockup 2569-11-25): public is today's behaviour; private needs server-side
                        filtering (requirement 1ก) — shown but not open yet. */}
                    <div>
                      <span className="block text-[#272220] font-bold text-[11px] mb-1">ใครเห็นโครงการนี้</span>
                      <div role="radiogroup" aria-label="ใครเห็นโครงการนี้" className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <span role="radio" aria-checked="true" className="flex items-center gap-3 rounded-xl border border-brand bg-brand-soft shadow-[inset_0_0_0_1px_var(--color-brand)] px-3.5 py-2.5">
                          <Globe size={18} className="text-brand shrink-0" />
                          <span className="min-w-0"><b className="block text-[13.5px] font-semibold text-ink">สาธารณะ</b><small className="block text-[12px] text-ink-3">ทุกคนในบริษัทเห็น</small></span>
                        </span>
                        <span role="radio" aria-checked="false" aria-disabled="true" title={NOT_READY} className="flex items-center gap-3 rounded-xl border border-line px-3.5 py-2.5 opacity-60 cursor-not-allowed">
                          <Lock size={18} className="text-ink-3 shrink-0" />
                          <span className="min-w-0"><b className="block text-[13.5px] font-semibold text-ink">ส่วนตัว</b><small className="block text-[12px] text-ink-3">{NOT_READY}</small></span>
                        </span>
                      </div>
                    </div>
                  </>
                )}
                {step === 'form' && (
                  // Two columns from lg up (what it is / how it's coded), one column below — see the
                  // matching comment on AddTaskModal: this wizard is meant to fit without a scrollbar.
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-3 items-stretch">
                    <div className="space-y-3 min-w-0">
                    <div>
                      <label className="block text-[#272220] font-bold text-[11px] mb-1">
                        ชื่อโครงการ <span className="text-[#0066FF]">*</span>
                      </label>
                      <input
                        type="text"
                        autoFocus
                        placeholder="เช่น Grow store"
                        value={title}
                        onChange={(e) => {
                          setTitle(e.target.value);
                          if (!abbreviationTouched) setAbbreviation(deriveAbbreviation(e.target.value));
                        }}
                        onBlur={() => {
                          const unique = getUniqueTitle(title, existingTitles);
                          if (unique && unique !== title.trim()) {
                            setTitle(unique);
                            setRenameNotice(`ชื่อนี้ถูกใช้แล้ว เปลี่ยนเป็น "${unique}" ให้อัตโนมัติ`);
                            setTimeout(() => setRenameNotice(''), 4000);
                          }
                        }}
                        className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                      />
                      {renameNotice && (
                        <p className="text-xs font-semibold text-[#0066FF] mt-1.5">ℹ️ {renameNotice}</p>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[#272220] font-bold text-[11px] mb-1">
                          ประเภทโครงการ <span className="text-[#0066FF]">*</span>
                        </label>
                        <Dropdown<string>
                          value={type ?? ''}
                          onChange={(v) => setType(v || null)}
                          placeholder="เลือกประเภทโครงการ"
                          options={[
                            ...PROJECT_TYPE_OPTIONS.map((t) => ({ value: t as string, label: `${PROJECT_TYPE_META[t].label} (${t})` })),
                            // A custom type gets its own delete (X) — created a step earlier in this
                            // same wizard via "อื่นๆ ระบุ..." below, so undoing a wrong one belongs
                            // right here. Not a nested <button> (options are already <button>s in
                            // Dropdown.tsx) — a plain clickable span with stopPropagation instead, so
                            // clicking it deletes without also selecting the option underneath it.
                            ...customTypes.map((t) => ({
                              value: t.id,
                              label: (
                                <span className="flex items-center justify-between gap-2 w-full">
                                  <span className="truncate">{t.label} ({t.id})</span>
                                  <span
                                    role="button"
                                    tabIndex={-1}
                                    aria-label={`ลบประเภท ${t.label}`}
                                    onClick={(e) => { e.stopPropagation(); handleDeleteCustomType(t); }}
                                    className="text-slate-500 hover:text-red-600 cursor-pointer shrink-0 p-0.5"
                                  >
                                    <X size={12} />
                                  </span>
                                </span>
                              ),
                            })),
                            { value: CUSTOM_TYPE_VALUE, label: <span className="flex items-center gap-1.5"><Plus size={12} /> อื่นๆ ระบุ...</span> },
                          ]}
                        />
                        {deleteTypeError && (
                          <p className="text-[11px] text-red-600 mt-1">{deleteTypeError}</p>
                        )}
                      </div>
                      <div>
                        <label className="block text-[#272220] font-bold text-[11px] mb-1">
                          ตัวย่อประเภทโครงการ <span className="text-[#0066FF]">*</span>
                        </label>
                        {isCustomTypeSelected ? (
                          <input
                            type="text"
                            placeholder="เช่น MKT"
                            maxLength={10}
                            value={customTypeAbbrev}
                            onChange={(e) => setCustomTypeAbbrev(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                            className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                          />
                        ) : (
                          <input
                            type="text"
                            readOnly
                            tabIndex={-1}
                            value={type ?? ''}
                            placeholder="เลือกประเภทก่อน"
                            className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg bg-slate-50 text-[#6F6F6F] placeholder:text-[#767676] cursor-default focus:outline-none"
                          />
                        )}
                      </div>
                    </div>
                    {isCustomTypeSelected && (
                      <div>
                        <label className="block text-[#272220] font-bold text-[11px] mb-1">
                          ชื่อประเภทโครงการ <span className="text-[#0066FF]">*</span>
                        </label>
                        <input
                          type="text"
                          placeholder="เช่น การตลาดพิเศษ"
                          value={customTypeName}
                          onChange={(e) => setCustomTypeName(e.target.value)}
                          className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                        />
                        <p className="text-[11px] text-[#6F6F6F] mt-1">
                          ประเภทและตัวย่อนี้จะถูกบันทึกไว้ให้เลือกใช้กับโครงการอื่นได้ในครั้งถัดไป
                        </p>
                      </div>
                    )}
                    {isSubProject && (
                      <div>
                        <label className="block text-[#272220] font-bold text-[11px] mb-1">
                          โครงการหลัก <span className="text-[#0066FF]">*</span>
                        </label>
                        {topLevelProjects.length === 0 ? (
                          <p className="text-xs text-[#6F6F6F] bg-slate-50 border border-[#E5E5E5] rounded-lg px-3 py-2.5">
                            ยังไม่มีโครงการประเภท "โครงการ (P)" ในระบบให้เลือกเป็นโครงการหลัก
                          </p>
                        ) : (
                          <Dropdown<string>
                            value={parentProjectId ?? ''}
                            onChange={(v) => setParentProjectId(v || null)}
                            placeholder="เลือกโครงการหลัก"
                            options={topLevelProjects.map((p) => ({ value: p.id, label: `${p.title} (${p.code})` }))}
                          />
                        )}
                        <p className="text-[11px] text-[#6F6F6F] mt-1">โครงการย่อยต้องผูกกับโครงการหลักที่เป็นประเภท "โครงการ (P)" เท่านั้น</p>
                      </div>
                    )}
                    <div>
                      <div className="flex items-baseline justify-between mb-1">
                        <label className="block text-[#272220] font-bold text-[11px]">
                          ตัวย่อชื่อโครงการ <span className="text-[#0066FF]">*</span>
                        </label>
                      </div>
                      <input
                        type="text"
                        placeholder="เช่น GS"
                        maxLength={10}
                        value={abbreviation}
                        onChange={(e) => {
                          const next = e.target.value.toUpperCase();
                          setAbbreviation(next);
                          // Clearing it hands control back to the title-derived suggestion.
                          setAbbreviationTouched(next.trim() !== '');
                        }}
                        className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                      />
                    </div>
                    </div>
                    {/* Right column is just the description, stretched to the same height as the
                        three stacked fields beside it — so the two columns always end together
                        however many optional fields (custom type, parent project) the left shows. */}
                    <div className="flex flex-col min-w-0">
                      <label className="block text-[#272220] font-bold text-[11px] mb-1">รายละเอียด</label>
                      <textarea
                        rows={3}
                        placeholder="อธิบายเป้าหมายหรือขอบเขตของโครงการ..."
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        className="w-full flex-1 min-h-24 resize-none p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                      />
                    </div>
                  </div>
                )}

                {step === 'form' && <h4 className="text-sm font-bold text-[#272220] pt-3 border-t border-slate-100">ทีมและกำหนดการ</h4>}
                {step === 'form' && (
                  // Two independent columns, with the fields ordered so each left/right pair is the same
                  // height when empty (people / priority + status + budget / dates + folder). A shared
                  // row grid lined them up too, but left a big hole under one side whenever the other
                  // grew (e.g. assignee duty rows) — independent columns just let the taller one grow down.
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-3 items-start">
                    <div className="space-y-3 min-w-0">
                      <div>
                        <div className="flex items-baseline justify-between mb-1">
                          <label className="block text-[#272220] font-bold text-[11px]">ผู้รับผิดชอบหลัก</label>
                        </div>
                        <EmployeeMultiSelect
                          employees={employees.filter((emp) => !assigneeIds.includes(emp.id))}
                          valueIds={ownerIds}
                          onChange={handleOwnersChange}
                          placeholder="ค้นหาแล้วเลือกเพิ่มได้หลายคน..."
                        />
                      </div>

                      <PriorityPicker value={priority} onChange={setPriority} hint="กำหนดความเร่งด่วนของโครงการ" />

                      <div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[#272220] font-bold text-[11px] mb-1">วันที่เริ่ม</label>
                            <ThaiDatePicker value={startDate} onChange={setStartDate} />
                          </div>
                          <div>
                            <label className="block text-[#272220] font-bold text-[11px] mb-1">วันที่สิ้นสุด</label>
                            <ThaiDatePicker value={endDate} onChange={setEndDate} min={startDate || undefined} hasError={!dateOrderValid} />
                          </div>
                        </div>
                        {!dateOrderValid && (
                          <p className="text-xs text-red-600 mt-1.5">วันที่สิ้นสุดต้องไม่อยู่ก่อนวันที่เริ่ม</p>
                        )}
                      </div>

                      <div>
                        <label className="block text-[#272220] font-bold text-[11px] mb-1">เตือนฉันก่อนวันสิ้นสุดโครงการ</label>
                        <DeadlineReminderField
                          days={pendingReminder ?? DEFAULT_DEADLINE_REMINDER_DAYS}
                          isDefault={pendingReminder === null}
                          onChange={setPendingReminder}
                          limit={reminderLimit(startDate, endDate)}
                          deadlineWord="วันสิ้นสุดโครงการ"
                          note="จะบันทึกพร้อมกับโครงการนี้"
                          warning={
                            currentUser && (ownerIds.includes(currentUser.id) || assigneeIds.includes(currentUser.id))
                              ? undefined
                              : 'เตือนเฉพาะผู้รับผิดชอบโครงการ — คุณยังไม่ได้อยู่ในรายชื่อ'
                          }
                        />
                      </div>
                    </div>
                    <div className="space-y-3 min-w-0">
                      <div>
                        <label className="block text-[#272220] font-bold text-[11px] mb-1">ผู้รับผิดชอบงาน</label>
                        <EmployeeMultiSelect
                          employees={employees.filter((emp) => !ownerIds.includes(emp.id))}
                          valueIds={assigneeIds}
                          onChange={setAssigneeIds}
                          placeholder="ค้นหาแล้วเลือกเพิ่มได้หลายคน..."
                        />
                        {assigneeEmps.length > 0 && (
                          <div className="mt-2 space-y-1.5">
                            {assigneeEmps.map((emp) => (
                              <div key={emp.id} className="flex items-center gap-2">
                                <Tooltip content={displayName(emp)}>
                                  <span className="text-[11px] text-[#6F6F6F] w-20 truncate shrink-0">
                                    {displayName(emp)}
                                  </span>
                                </Tooltip>
                                <input
                                  type="text"
                                  placeholder="หน้าที่ในโครงการนี้..."
                                  value={memberDuties[emp.id] ?? ''}
                                  onChange={(e) => setMemberDuties((prev) => ({ ...prev, [emp.id]: e.target.value }))}
                                  className="flex-1 p-1.5 text-xs border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[#272220] font-bold text-[11px] mb-1">สถานะ</label>
                          <Dropdown<string>
                            value={status}
                            onChange={setStatus}
                            options={selectableProjectStatuses(
                              [...STATUS_OPTIONS, ...customStatuses.map((s) => s.id)],
                              null,
                              isExecutive
                            ).filter((s) => isExecutive || s !== 'cancelled').map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
                          />
                        </div>

                        <div>
                          <label className="block text-[#272220] font-bold text-[11px] mb-1">งบประมาณ (บาท)</label>
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-[#6F6F6F]">฿</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              placeholder="เช่น 500,000"
                              value={formatThousands(budget)}
                              onChange={(e) => setBudget(e.target.value.replace(/[^\d]/g, ''))}
                              className="w-full p-2.5 pl-6 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                            />
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="flex items-center gap-2 cursor-pointer mb-1">
                          <input
                            type="checkbox"
                            checked={createFolder}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setCreateFolder(checked);
                              if (checked && !folderName.trim()) setFolderName(title.trim());
                            }}
                            className="rounded border-[#E5E5E5] text-[#0066FF] focus:ring-[#0066FF] cursor-pointer"
                          />
                          <Folder size={14} className="text-[#6F6F6F]" />
                          <span className="text-[#272220] font-bold text-[11px]">สร้างโฟลเดอร์เอกสารใน "เอกสาร Drive"</span>
                        </label>
                        {createFolder && (
                          <input
                            type="text"
                            placeholder={title.trim() || 'ชื่อโฟลเดอร์ (ใช้ชื่อโครงการถ้าไม่กรอก)'}
                            value={folderName}
                            onChange={(e) => setFolderName(e.target.value)}
                            className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {step === 'review' && (() => {
                  const checks = [
                    { label: 'เลือกแผนกและ Template แล้ว', ok: true },
                    { label: 'กรอกข้อมูลโครงการแล้ว', ok: step1Valid },
                    { label: 'ระบุผู้รับผิดชอบและทีมแล้ว', ok: ownerIds.length > 0 },
                    { label: 'กำหนดช่วงเวลาเรียบร้อย', ok: Boolean(startDate && endDate) },
                  ];
                  const okCount = checks.filter((c) => c.ok).length;
                  const allOk = okCount === checks.length;
                  const typeText = isCustomTypeSelected
                    ? (customTypeName.trim() ? `${customTypeName.trim()} (${customTypeAbbrev.trim() || '?'})` : 'ไม่ระบุ')
                    : type ? `${PROJECT_TYPE_META[type].label} (${type})` : 'ไม่ระบุ';
                  return (
                    <div className="space-y-4">
                      <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200 px-4 py-2.5 flex flex-wrap items-center gap-3">
                        <Layers size={20} className="text-[#334155] shrink-0" />
                        <span className="text-sm font-semibold text-[#272220]">กำลังสร้างโครงการจาก Template ที่มีอยู่ในระบบ</span>
                        <span className="px-2.5 py-0.5 rounded-full bg-white border border-slate-200 text-xs font-bold text-[#334155]">ไม่ใช่การเพิ่ม Template ใหม่</span>
                      </div>
                      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-4 items-start">
                        <div className="space-y-3 min-w-0">
                          <ReviewCard icon={Users} title="ข้อมูลพื้นฐาน">
                            <ReviewRow label="แผนก">{wizard.division}</ReviewRow>
                            <ReviewRow label="Template">{wizard.templateName}</ReviewRow>
                            <ReviewRow label="ขั้นตอนส่งงาน"><StepFlow steps={wizard.templateSteps} accent={wizard.accent} /></ReviewRow>
                          </ReviewCard>
                          <ReviewCard icon={FolderOpen} title="ข้อมูลโครงการ">
                            <ReviewRow label="ชื่อโครงการ"><b>{title}</b></ReviewRow>
                            <ReviewRow label="รหัสโครงการ">{getNextCodePreview(abbreviation.trim().toUpperCase(), isCustomTypeSelected ? (customTypeAbbrev.trim().toUpperCase() || null) : type)}</ReviewRow>
                            <ReviewRow label="ประเภท">{typeText}</ReviewRow>
                            {isSubProject && <ReviewRow label="โครงการหลัก">{topLevelProjects.find((p) => p.id === parentProjectId)?.title ?? 'ไม่ระบุ'}</ReviewRow>}
                            <ReviewRow label="รายละเอียด"><span className="whitespace-pre-wrap">{description.trim() || 'ไม่ระบุ'}</span></ReviewRow>
                          </ReviewCard>
                          <ReviewCard icon={Users} title="ผู้รับผิดชอบและทีม">
                            <ReviewRow label="ผู้รับผิดชอบหลัก">
                              {ownerEmps.length ? <span className="flex flex-wrap gap-1.5">{ownerEmps.map((e) => <PersonChip key={e.id} emp={e} note={e.role} />)}</span> : 'ไม่ระบุ'}
                            </ReviewRow>
                            <ReviewRow label="ทีมที่เกี่ยวข้อง">
                              {assigneeEmps.length ? <span className="flex flex-wrap gap-1.5">{assigneeEmps.map((e) => <PersonChip key={e.id} emp={e} note={memberDuties[e.id]?.trim() || e.role} />)}</span> : 'ไม่ระบุ'}
                            </ReviewRow>
                          </ReviewCard>
                          <ReviewCard icon={CalendarDays} title="กำหนดการ">
                            <ReviewRow label="วันที่เริ่มต้น">{startDate ? formatThaiDateShort(startDate) : 'ไม่ระบุ'}</ReviewRow>
                            <ReviewRow label="กำหนดส่ง">{endDate ? formatThaiDateShort(endDate) : 'ไม่ระบุ'}</ReviewRow>
                            <ReviewRow label="ความสำคัญ"><PriorityBadge value={priority} emptyText="ไม่ระบุ" /></ReviewRow>
                            <ReviewRow label="สถานะ">
                              <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold" style={{ backgroundColor: STATUS_PILL[status].bg, color: STATUS_PILL[status].text }}>{STATUS_LABEL[status]}</span>
                            </ReviewRow>
                            <ReviewRow label="งบประมาณ">{budget.trim() !== '' && !isNaN(Number(budget)) ? `฿${Number(budget).toLocaleString('th-TH')}` : 'ไม่ระบุ'}</ReviewRow>
                            <ReviewRow label="โฟลเดอร์เอกสาร">{createFolder ? <span className="inline-flex items-center gap-1.5"><Folder size={14} className="text-[#334155]" />{folderName.trim() || title.trim()}</span> : 'ไม่สร้าง'}</ReviewRow>
                          </ReviewCard>
                        </div>

                        <aside className={`rounded-2xl border px-5 py-5 lg:sticky lg:top-0 ${allOk ? 'border-[#BBF7D0] bg-[#F3FCF6]' : 'border-[#FDE68A] bg-[#FFFBEB]'}`}>
                          <div className="text-center">
                            {allOk ? <CheckCircle2 size={48} className="mx-auto text-[#16A34A]" /> : <Info size={48} className="mx-auto text-[#D97706]" />}
                            <p className="mt-2 text-xl font-bold text-[#272220]">{allOk ? 'พร้อมเริ่มโครงการ' : 'เกือบพร้อมแล้ว'}</p>
                            <p className="mt-1 text-sm text-[#515151]">ข้อมูลครบถ้วน <b className={allOk ? 'text-[#15803D]' : 'text-[#B45309]'}>{okCount}/{checks.length}</b></p>
                            <div className="mt-2 h-2 rounded-full bg-white overflow-hidden" role="progressbar" aria-valuenow={okCount} aria-valuemin={0} aria-valuemax={checks.length}>
                              <div className={`h-full rounded-full ${allOk ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'}`} style={{ width: `${(okCount / checks.length) * 100}%` }} />
                            </div>
                          </div>
                          <ul className="mt-4 pt-4 border-t border-black/5 space-y-2.5">
                            {checks.map((c) => (
                              <li key={c.label} className="flex items-center gap-2.5 text-sm text-[#272220]">
                                {c.ok ? <CheckCircle2 size={20} className="text-[#16A34A] shrink-0" /> : <Circle size={20} className="text-[#B45309] shrink-0" />}
                                <span className={c.ok ? '' : 'text-[#515151]'}>{c.label}{c.ok ? '' : ' (ยังไม่ระบุ)'}</span>
                              </li>
                            ))}
                          </ul>
                          {!allOk && <p className="mt-3 text-xs text-[#515151]">ข้อที่ยังไม่ครบไม่บังคับ เริ่มโครงการได้เลย แล้วค่อยเติมทีหลังในหน้าโครงการ</p>}
                          <button type="button" onClick={() => setStep('form')} className="mt-4 w-full h-10 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-[#515151] hover:text-[#272220] hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 cursor-pointer">
                            <Pencil size={15} /> แก้ไขข้อมูล
                          </button>
                        </aside>
                      </div>
                      {formError && (
                        <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{formError}</p>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="shrink-0 px-6 sm:px-8 py-4 border-t border-slate-100 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => (step === 'form' ? wizard.onBack() : setStep('form'))}
                  className="h-11 px-5 rounded-xl border border-slate-200 text-sm font-bold text-[#272220] hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ChevronLeft size={18} /> ย้อนกลับ
                </button>
                {step === 'form' ? (
                  <div className="flex items-center gap-3">
                    {!(step1Valid && dateOrderValid) && <span className="hidden sm:inline text-xs text-[#515151]">กรอกช่องที่มี * ให้ครบก่อน</span>}
                    <button
                      type="button"
                      disabled={!(step1Valid && dateOrderValid)}
                      onClick={() => setStep('review')}
                      className="h-11 px-8 rounded-xl bg-[#0066FF] hover:bg-[#0052d6] text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      ถัดไป <ChevronRight size={18} />
                    </button>
                  </div>
                ) : (
                  <button
                    ref={submitButtonRef}
                    type="submit"
                    disabled={isSubmitting}
                    className="h-11 px-8 rounded-xl bg-[#0066FF] hover:bg-[#0052d6] text-white text-base font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {!isSubmitting && <Rocket size={18} />}
                    {isSubmitting ? 'กำลังสร้าง...' : 'เริ่มโครงการ'}
                  </button>
                )}
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
