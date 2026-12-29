import { useState, useEffect, useMemo, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X, Users2, Globe, Lock } from 'lucide-react';
import { Employee, Meeting } from '../../types';
import { ProjectRow } from './types';
import { EmployeeMultiSelect, formatThaiDateShort } from './CreateProjectModal';
import { ApiError, MeetingUpdate } from '../../lib/api';
import { displayName } from '../../lib/people';
import { RepeatPicker, ReminderPicker, OnceOrRepeat, RepeatState, NO_REPEAT, repeatFromRule, ruleOf } from './MeetingRepeat';
import { occurrenceDates } from '../../data/meetingRecurrence';
import { describeRecurrence } from '../../data/meetingRecurrence';
import Dropdown from '../Dropdown';
import PeoplePicker from '../ui/PeoplePicker';
import { isMeetingOrganizer, meetingOrganizerIds } from '../../lib/meetingOrganizers';
import ThaiDatePicker from '../ThaiDatePicker';
import ThaiTimePicker, { addMinutesToTime, minutesBetween } from '../ThaiTimePicker';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { useConfirm } from '../../context/ConfirmContext';

interface ScheduleMeetingModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: ProjectRow[];
  employees: Employee[];
  currentUserId: string;
  onAddMeeting: (meeting: Omit<Meeting, 'id'>) => Promise<void>;
  // Edit mode — mirrors AddTaskModal's own create/edit duality via editingTask. Editing an
  // existing meeting requires a reason (see reasonForChange below), same as cancelling one does;
  // it's not persisted on the meeting row itself (only cancellationReason is), it's just logged
  // via the normal audit trail so there's still a record of why a scheduled meeting changed.
  meetingToEdit?: Meeting | null;
  onUpdateMeeting?: (id: string, updates: MeetingUpdate, reasonForChange: string) => Promise<void>;
  orgSections: string[];
  /** สร้างใหม่ → งานประจำ → ประชุมประจำ: a new meeting that starts as ประชุมประจำ. */
  startRepeating?: boolean;
}

// A standalone meeting scheduler for the Calendar page, where there's no project already open to
// borrow context from (unlike AddTaskModal's "การประชุม" tab, always launched from inside a
// specific project). โครงการ here is a real optional picker instead of an implicit prop — picking
// one still clamps the date to that project's own range, same rule AddTaskModal enforces.
export default function ScheduleMeetingModal({ isOpen, onClose, projects, employees, currentUserId, onAddMeeting, meetingToEdit, onUpdateMeeting, orgSections, startRepeating }: ScheduleMeetingModalProps) {
  const isEditMode = Boolean(meetingToEdit);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [projectId, setProjectId] = useState('');
  const [department, setDepartment] = useState('');
  const [meetingDate, setMeetingDate] = useState('');
  const [meetingStartTime, setMeetingStartTime] = useState('');
  const [meetingEndTime, setMeetingEndTime] = useState('');
  // Moving the start keeps the meeting the same length (1 hour when there is no valid end yet).
  const changeMeetingStart = (t: string) => {
    const length = meetingStartTime && meetingEndTime > meetingStartTime ? minutesBetween(meetingStartTime, meetingEndTime) : 60;
    setMeetingStartTime(t);
    if (t) setMeetingEndTime(addMinutesToTime(t, length));
  };
  const [attendeeIds, setAttendeeIds] = useState<string[]>([]);
  const [location, setLocation] = useState('');
  const [locationLink, setLocationLink] = useState('');
  const [meetingLink, setMeetingLink] = useState('');
  // ประชุมส่วนตัว (sql/061): only for a meeting not tied to a project — seen by you and the attendees alone.
  const [isPrivate, setIsPrivate] = useState(false);
  // นัดประชุมประจำ + แจ้งเตือนล่วงหน้า (sql/073)
  const [repeat, setRepeat] = useState<RepeatState>(NO_REPEAT);
  const [reminders, setReminders] = useState<number[]>([1440]);
  // Editing one meeting of a series: just this one, or this and every later one.
  const [scope, setScope] = useState<'this' | 'following'>('this');
  const [reasonForChange, setReasonForChange] = useState('');
  // ผู้นัดประชุม (ผู้ใช้ 29 ธ.ค.): one or more organizers, all with the same rights · [] = me (new) / as it was (edit).
  const [organizerIds, setOrganizerIds] = useState<string[] | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (meetingToEdit) {
      setTitle(meetingToEdit.title);
      setDescription(meetingToEdit.description ?? '');
      setProjectId(meetingToEdit.projectId ?? '');
      setDepartment(meetingToEdit.department ?? '');
      setMeetingDate(meetingToEdit.date);
      setMeetingStartTime(meetingToEdit.startTime);
      setMeetingEndTime(meetingToEdit.endTime ?? '');
      setAttendeeIds(meetingToEdit.attendeeIds);
      setLocation(meetingToEdit.location ?? '');
      setLocationLink(meetingToEdit.locationLink ?? '');
      setMeetingLink(meetingToEdit.meetingLink ?? '');
      setIsPrivate(meetingToEdit.visibility === 'private');
      setRepeat(repeatFromRule(meetingToEdit.recurrence, meetingToEdit.date));
      setReminders(meetingToEdit.reminders ?? []);
      setOrganizerIds(meetingOrganizerIds(meetingToEdit));
    } else {
      setOrganizerIds(null);
      setRepeat(startRepeating ? { freq: 'weekly', days: [], monthDay: 1, until: '' } : NO_REPEAT);
      setReminders([1440]);
      setIsPrivate(false);
      setTitle('');
      setDescription('');
      setProjectId('');
      setDepartment('');
      setMeetingDate('');
      setMeetingStartTime('09:00');
      setMeetingEndTime('10:00');
      setAttendeeIds([]);
      setLocation('');
      setLocationLink('');
      setMeetingLink('');
    }
    setScope('this');
    setReasonForChange('');
    setFormError('');
  }, [isOpen, meetingToEdit]);

  const inSeries = Boolean(meetingToEdit?.seriesId);
  // A series row can only change its repeat as "this and following"; a plain meeting may start repeating.
  const repeatEditable = !inSeries || scope === 'following';
  const rule = ruleOf(repeat, meetingDate);
  const repeatValid = repeat.freq === 'none' || (Boolean(rule) && occurrenceDates(meetingDate, rule!).length > 0);
  const repeating = repeatEditable && repeat.freq !== 'none';
  // Switching to ประจำ starts as "every week on this date's weekday" (none if no date yet), monthly on this date's day.
  const setRepeating = (on: boolean) => {
    if (!on) { setRepeat(NO_REPEAT); return; }
    const d = meetingDate ? new Date(`${meetingDate}T00:00:00`) : null;
    setRepeat({ freq: 'weekly', days: d ? [d.getDay()] : [], monthDay: d ? d.getDate() : 1, until: '' });
  };
  const originalRule = meetingToEdit?.recurrence ? ruleOf(repeatFromRule(meetingToEdit.recurrence, meetingToEdit.date), meetingToEdit.date) : null;
  const ruleChanged = JSON.stringify(rule) !== JSON.stringify(originalRule);

  const selectedProject = useMemo(() => projects.find((p) => p.id === projectId), [projects, projectId]);
  const projectStartDate = selectedProject?.startDateISO ?? null;
  const projectEndDate = selectedProject?.endDateISO ?? null;

  // Restricts the attendee picker to people already on the picked project (its owners + members)
  // instead of every employee in the company — left unrestricted while no project is picked
  // ("ไม่ผูกกับโครงการ") or when that project has no owners/members set yet, same "unowned = open"
  // convention used elsewhere.
  const projectMemberIdSet = useMemo(
    () => new Set([...(selectedProject?.ownerEmployeeIds ?? []), ...(selectedProject?.memberEmployeeIds ?? [])]),
    [selectedProject]
  );
  // Department works as a second, independent narrowing filter on top of the project one (e.g. a
  // project meeting that should only pull in that project's people from a specific department) —
  // an attendee already picked always stays selectable even if a later filter would exclude them.
  const selectableEmployees = useMemo(() => {
    let pool = employees;
    if (projectMemberIdSet.size > 0) {
      pool = pool.filter((e) => projectMemberIdSet.has(e.id) || attendeeIds.includes(e.id));
    }
    if (department) {
      pool = pool.filter((e) => e.department === department || attendeeIds.includes(e.id));
    }
    return pool;
  }, [employees, projectMemberIdSet, department, attendeeIds]);

  // ผู้นัดประชุม (ผู้ใช้ 29 ธ.ค.): pick who organizes it, also when creating — a friend may set it up for them.
  // Choices = the same people as the attendee list (project/department filter) + me + the current organizer, active accounts only.
  const originalOrganizers = meetingToEdit ? meetingOrganizerIds(meetingToEdit) : [];
  const baseOrganizers = isEditMode ? originalOrganizers : [currentUserId].filter(Boolean);
  // null = not touched → me (new) / as it was (edit) · unticking everyone isn't allowed (must have one).
  const effectiveOrganizers = organizerIds ?? baseOrganizers;
  const organizerPeople = useMemo(() => {
    const keep = new Set([...baseOrganizers, ...(organizerIds ?? [])]);
    // The project's people (everyone when not tied to a project) — never narrowed by ฝ่าย like attendees
    // (ผู้ใช้ 29 ธ.ค.: นัดที่เลือกฝ่ายไว้ ตองซึ่งอยู่ในโครงการแต่คนละฝ่ายไม่ขึ้น).
    return employees.filter((e) => keep.has(e.id) || (e.isActive !== false && (projectMemberIdSet.size === 0 || projectMemberIdSet.has(e.id))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employees, projectMemberIdSet, baseOrganizers.join(','), organizerIds]);
  // The main organizer stays who it was while still picked · co-organizers are the rest (they also go on the attendee list).
  const mainOrganizer = isEditMode && meetingToEdit?.createdBy && effectiveOrganizers.includes(meetingToEdit.createdBy) ? meetingToEdit.createdBy : effectiveOrganizers[0] ?? currentUserId;
  const coOrganizers = effectiveOrganizers.filter((x) => x !== mainOrganizer);
  const iOrganize = !isEditMode || (!!meetingToEdit && isMeetingOrganizer(meetingToEdit, currentUserId));

  const titleValid = title.trim() !== '';
  const meetingTimeOrderValid = !(meetingStartTime && meetingEndTime && meetingEndTime < meetingStartTime);
  const isWithinProjectRange = (dateStr: string) => {
    if (!dateStr) return true;
    if (projectStartDate && dateStr < projectStartDate) return false;
    if (projectEndDate && dateStr > projectEndDate) return false;
    return true;
  };
  const meetingDateInRange = isWithinProjectRange(meetingDate);
  const projectRangeLabel = projectStartDate && projectEndDate
    ? `ต้องอยู่ระหว่าง ${formatThaiDateShort(projectStartDate)} ถึง ${formatThaiDateShort(projectEndDate)} (ช่วงเวลาของโครงการ)`
    : projectStartDate
    ? `ต้องไม่ก่อน ${formatThaiDateShort(projectStartDate)} (วันที่เริ่มโครงการ)`
    : projectEndDate
    ? `ต้องไม่หลัง ${formatThaiDateShort(projectEndDate)} (วันที่สิ้นสุดโครงการ)`
    : '';

  const isFormValid = titleValid && meetingDate.trim() !== '' && meetingStartTime.trim() !== '' && meetingTimeOrderValid && meetingDateInRange
    && (!repeatEditable || repeatValid) && effectiveOrganizers.length > 0
    && (!isEditMode || reasonForChange.trim() !== '');

  const resetAndClose = () => {
    setFormError('');
    onClose();
  };

  useEscapeToClose(isOpen, resetAndClose);
  const confirm = useConfirm();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isFormValid || isSubmitting) return;
    // Only editing an existing meeting asks first — scheduling a new one isn't an edit or delete.
    if (isEditMode && meetingToEdit && onUpdateMeeting) {
      const confirmed = await confirm({
        title: 'ยืนยันการบันทึกการแก้ไขนัดประชุม?',
        message: inSeries && scope === 'following'
          ? `บันทึกการแก้ไข "${title.trim()}" ครั้งนี้และทุกครั้งถัดไป`
          : `บันทึกการแก้ไขนัดประชุม "${title.trim()}"`,
        confirmLabel: 'บันทึก',
      });
      if (!confirmed) return;
    }
    setFormError('');
    setIsSubmitting(true);
    try {
      const payload = {
        projectId: projectId || undefined,
        department: department || undefined,
        title: title.trim(),
        description: description.trim() || undefined,
        date: meetingDate,
        startTime: meetingStartTime,
        endTime: meetingEndTime || undefined,
        attendeeIds,
        location: location.trim() || undefined,
        locationLink: locationLink.trim() || undefined,
        meetingLink: meetingLink.trim() || undefined,
        // Only the creator may switch it (the server says so too) — anyone else editing leaves it as is.
        ...(iOrganize ? { visibility: !projectId && isPrivate ? 'private' as const : 'public' as const } : {}),
        reminders,
      };
      if (isEditMode && meetingToEdit && onUpdateMeeting) {
        const extra: MeetingUpdate = {};
        if (inSeries) extra.scope = scope;
        // An organizer taken off the list stays in the meeting as an attendee.
        const dropped = originalOrganizers.filter((x) => !effectiveOrganizers.includes(x));
        if (mainOrganizer !== meetingToEdit.createdBy) extra.createdBy = mainOrganizer;
        extra.coOrganizerIds = coOrganizers;
        extra.attendeeIds = [...new Set([...attendeeIds, ...coOrganizers, ...dropped])];
        if (repeatEditable && ruleChanged) extra.recurrence = rule;
        await onUpdateMeeting(meetingToEdit.id, { ...payload, ...extra }, reasonForChange.trim());
      } else {
        await onAddMeeting({ ...payload, attendeeIds: [...new Set([...attendeeIds, ...coOrganizers])], createdBy: mainOrganizer, coOrganizerIds: coOrganizers, status: 'scheduled', ...(rule ? { recurrence: rule } : {}) });
      }
      resetAndClose();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : isEditMode ? 'บันทึกการแก้ไขไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' : 'นัดประชุมไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div key="schedule-meeting-modal" className="fixed inset-0 z-50 flex items-center justify-center">
          <motion.div
            className="absolute inset-0 bg-black/15 backdrop-blur-sm"
            onClick={resetAndClose}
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
            role="dialog" aria-modal="true" aria-label="นัดประชุม" className="relative bg-white rounded-2xl shadow-[0px_12px_36px_-8px_rgba(0,0,0,0.12)] w-full max-w-xl mx-4 max-h-[85vh] overflow-hidden flex flex-col"
          >
            <div className="flex justify-between items-center px-5 pt-5 pb-2 shrink-0">
              <div>
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                  <Users2 size={15} className="text-[#0066FF]" /> {isEditMode ? 'แก้ไขการประชุม' : 'นัดประชุมใหม่'}
                </h3>
                <p className="text-[11px] text-[#6F6F6F] mt-0.5">{isEditMode ? 'ปรับข้อมูลการประชุมแล้วระบุเหตุผลที่แก้ไข' : 'กรอกรายละเอียดการประชุม'}</p>
              </div>
              <button onClick={resetAndClose} className="text-slate-500 hover:text-slate-800 cursor-pointer" type="button">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 min-h-0 overflow-y-auto px-5 pt-4 pb-1 space-y-3">
                {isEditMode && inSeries && (
                  <div>
                    <span className="block text-[#272220] font-bold text-[11px] mb-1">
                      นัดประจำ · {meetingToEdit?.recurrence ? `${describeRecurrence(meetingToEdit.recurrence, meetingToEdit.date)} ถึง ${formatThaiDateShort(meetingToEdit.recurrence.until)}` : ''}
                    </span>
                    <div role="radiogroup" aria-label="แก้ไขนัดไหน" className="grid grid-cols-2 gap-1 p-1 rounded-[11px] bg-soft border border-line">
                      {([['this', 'เฉพาะนัดนี้'], ['following', 'นัดนี้และครั้งถัดไปทั้งหมด']] as const).map(([v, l]) => (
                        <button key={v} type="button" role="radio" aria-checked={scope === v} onClick={() => setScope(v)}
                          className={`h-8 rounded-lg text-[13px] font-semibold transition-colors ${scope === v ? 'bg-white text-brand-ink shadow-[0_1px_3px_rgba(11,27,54,.12)]' : 'text-ink-2 hover:text-ink cursor-pointer'}`}>
                          {l}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <label className="block text-[#272220] font-bold text-[11px] mb-1">
                    ชื่อการประชุม <span className="text-[#0066FF]">*</span>
                  </label>
                  <input
                    type="text"
                    autoFocus
                    placeholder="เช่น ประชุมทบทวนความคืบหน้าโครงการ"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#272220] font-bold text-[11px] mb-1">โครงการ (ไม่บังคับ)</label>
                    <Dropdown
                      value={projectId}
                      onChange={(value) => { setProjectId(value); setMeetingDate(''); }}
                      placeholder="ไม่ผูกกับโครงการ"
                      options={[{ value: '', label: 'ไม่ผูกกับโครงการ' }, ...projects.map((p) => ({ value: p.id, label: p.title }))]}
                    />
                  </div>
                  <div>
                    <label className="block text-[#272220] font-bold text-[11px] mb-1">แผนก (ไม่บังคับ)</label>
                    <Dropdown
                      value={department}
                      onChange={setDepartment}
                      placeholder="ทุกแผนก"
                      options={[{ value: '', label: 'ทุกแผนก' }, ...orgSections.map((d) => ({ value: d, label: d }))]}
                    />
                  </div>
                </div>

                {!projectId && iOrganize && (
                  <div>
                    <span className="block text-[#272220] font-bold text-[11px] mb-1">ใครเห็นนัดนี้</span>
                    <div role="radiogroup" aria-label="ใครเห็นนัดนี้" className="grid grid-cols-2 gap-1 p-1 rounded-[11px] bg-soft border border-line">
                      {([[false, 'สาธารณะ', Globe], [true, 'ส่วนตัว', Lock]] as const).map(([v, l, Icon]) => (
                        <button key={l} type="button" role="radio" aria-checked={isPrivate === v} onClick={() => setIsPrivate(v)}
                          className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-semibold transition-colors ${isPrivate === v ? 'bg-white text-brand-ink shadow-[0_1px_3px_rgba(11,27,54,.12)]' : 'text-ink-2 hover:text-ink cursor-pointer'}`}>
                          <Icon size={14} /> {l}
                        </button>
                      ))}
                    </div>
                    {isPrivate && <p className="mt-1 text-[12px] text-ink-3">เห็นเฉพาะคุณกับผู้เข้าร่วม (ผู้บริหารก็ไม่เห็น)</p>}
                  </div>
                )}

                <div>
                  <label className="block text-[#272220] font-bold text-[11px] mb-1">รายละเอียด (ไม่บังคับ)</label>
                  <textarea
                    rows={2}
                    placeholder="อธิบายรายละเอียดของการประชุมนี้..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                  />
                </div>

                <div>
                  <label className="block text-[#272220] font-bold text-[11px] mb-1">
                    วัน-เวลานัดประชุม <span className="text-[#0066FF]">*</span>
                  </label>
                  {repeatEditable && <OnceOrRepeat repeating={repeating} onChange={setRepeating} />}
                  {repeating ? (
                    <RepeatPicker
                      value={repeat} onChange={setRepeat}
                      startISO={meetingDate} onStartChange={setMeetingDate}
                      startTime={meetingStartTime} endTime={meetingEndTime} onStartTime={changeMeetingStart} onEndTime={setMeetingEndTime}
                      timeError={!meetingTimeOrderValid} minISO={projectStartDate} maxISO={projectEndDate}
                    />
                  ) : (
                  <div className="grid grid-cols-3 gap-3">
                    <div className="col-span-1">
                      <label className="block text-[#6F6F6F] text-[11px] mb-1">วันที่</label>
                      <ThaiDatePicker
                        value={meetingDate}
                        onChange={setMeetingDate}
                        min={projectStartDate || undefined}
                        max={projectEndDate || undefined}
                        hasError={!meetingDateInRange}
                      />
                    </div>
                    <div>
                      <label className="block text-[#6F6F6F] text-[11px] mb-1">เวลาเริ่ม</label>
                      <ThaiTimePicker value={meetingStartTime} onChange={changeMeetingStart} ariaLabel="เวลาเริ่ม" />
                    </div>
                    <div>
                      <label className="block text-[#6F6F6F] text-[11px] mb-1">เวลาสิ้นสุด</label>
                      <ThaiTimePicker value={meetingEndTime} onChange={setMeetingEndTime} hasError={!meetingTimeOrderValid} ariaLabel="เวลาสิ้นสุด" />
                    </div>
                  </div>
                  )}
                  {!meetingTimeOrderValid && (
                    <p className="text-xs text-red-600 mt-1.5">เวลาสิ้นสุดต้องไม่อยู่ก่อนเวลาเริ่ม</p>
                  )}
                  {meetingTimeOrderValid && !meetingDateInRange && projectRangeLabel && (
                    <p className="text-xs text-red-600 mt-1.5">วันที่ประชุม{projectRangeLabel}</p>
                  )}
                </div>

                <ReminderPicker value={reminders} onChange={setReminders} />

                <div>
                  <label className="block text-[#272220] font-bold text-[11px] mb-1">ผู้เข้าร่วมประชุม (ไม่บังคับ)</label>
                  <EmployeeMultiSelect
                    employees={selectableEmployees}
                    valueIds={attendeeIds}
                    onChange={setAttendeeIds}
                    selectAll
                    placeholder="ค้นหาหรือเลือกพนักงาน..."
                  />
                </div>

                <div>
                  <label htmlFor="meeting-organizer" className="block text-[#272220] font-bold text-[11px] mb-1">ผู้นัดประชุม</label>
                  <PeoplePicker
                    id="meeting-organizer"
                    label=""
                    people={organizerPeople}
                    multiple
                    value={effectiveOrganizers}
                    onChange={setOrganizerIds}
                    invalid={effectiveOrganizers.length === 0}
                    placeholder="เลือกผู้นัดประชุม..."
                    meId={currentUserId}
                  />
                  {effectiveOrganizers.length === 0 && <p className="text-[11px] text-red-600 mt-1">เลือกผู้นัดประชุมอย่างน้อย 1 คน</p>}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#272220] font-bold text-[11px] mb-1">สถานที่ (ไม่บังคับ)</label>
                    <input
                      type="text"
                      placeholder="เช่น ห้องประชุมชั้น 3"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#272220] font-bold text-[11px] mb-1">ลิงก์แผนที่ (ไม่บังคับ)</label>
                    <input
                      type="text"
                      placeholder="เช่น https://maps.google.com/..."
                      value={locationLink}
                      onChange={(e) => setLocationLink(e.target.value)}
                      className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[#272220] font-bold text-[11px] mb-1">ลิงก์ประชุมออนไลน์ (ไม่บังคับ)</label>
                  <input
                    type="text"
                    placeholder="เช่น https://meet.google.com/..."
                    value={meetingLink}
                    onChange={(e) => setMeetingLink(e.target.value)}
                    className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                  />
                </div>

                {isEditMode && (
                  <div>
                    <label className="block text-[#272220] font-bold text-[11px] mb-1">
                      เหตุผลที่แก้ไข <span className="text-[#0066FF]">*</span>
                    </label>
                    <textarea
                      rows={2}
                      placeholder="เช่น เปลี่ยนสถานที่ประชุมตามคำขอของทีม..."
                      value={reasonForChange}
                      onChange={(e) => setReasonForChange(e.target.value)}
                      className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                    />
                  </div>
                )}

                {formError && (
                  <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{formError}</p>
                )}
              </div>

              {/* The reason box sits at the bottom of a long form — say why the button is greyed out (ผู้ใช้ 29 ธ.ค.: กดบันทึกไม่ได้). */}
              {isEditMode && !reasonForChange.trim() && (
                <p className="shrink-0 px-5 pt-3 -mb-1 text-[11px] text-[#6F6F6F]">กรอก "เหตุผลที่แก้ไข" (ท้ายฟอร์ม) ก่อนกดบันทึก</p>
              )}
              <div className="shrink-0 px-5 pt-4 pb-5 flex items-center gap-3">
                <button
                  type="button"
                  onClick={resetAndClose}
                  className="px-4 h-10 text-sm font-semibold text-[#6F6F6F] hover:bg-slate-50 rounded-lg border border-[#E5E5E5] cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={!isFormValid || isSubmitting}
                  className={`flex-1 h-10 text-white font-bold text-sm rounded-lg transition-colors ${
                    isFormValid && !isSubmitting ? 'bg-[#0066FF] hover:bg-[#0052d6] cursor-pointer' : 'bg-[#5AA8FF] cursor-not-allowed'
                  }`}
                >
                  {isSubmitting ? 'กำลังบันทึก...' : isEditMode ? 'บันทึกการแก้ไข' : 'นัดประชุม'}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
