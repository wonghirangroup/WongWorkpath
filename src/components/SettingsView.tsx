import { useEffect, useRef, useState, FormEvent, ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { NOT_READY } from './ui/wp';
import { TabFade } from './Motion';
import { AlertTriangle, BadgeCheck, MessageCircle, QrCode, Moon, Bell, Briefcase, CalendarDays, Camera, Check, CheckCircle2, ChevronLeft, ChevronRight, Circle, ClipboardCheck, Clock, Eye, EyeOff, IdCard, KeyRound, Layers, Lock, Mail, Phone, RotateCcw, Save, Search, ShieldCheck, Trash2, Upload, User, User as UserIcon, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Employee, NOTIFICATION_CATEGORY_IDS, NotificationCategory } from '../types';
import { NOTIFICATION_CATEGORY_META } from '../lib/notificationCategories';
import { ApiError, ChangeRequest } from '../lib/api';
import { getAvatarColor } from '../lib/avatarColor';
import { canManageEmployees } from '../lib/permissions';
import { useConfirm } from '../context/ConfirmContext';
import { MAX_AVATAR_BYTES, formatFileSize, readFileAsDataUrl } from './EmployeeFormShared';
import ToggleSwitch from './ToggleSwitch';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 6;

interface SettingsViewProps {
  currentUser: Employee;
  changeRequests: ChangeRequest[];
  onUpdateEmployee: (
    id: string,
    updates: Partial<Pick<Employee, 'name' | 'nickname' | 'email' | 'avatar' | 'phone' | 'mutedNotificationCategories'>>
  ) => Promise<void>;
  onRequestChange: (
    entityType: 'project' | 'project_task' | 'employee',
    entityId: string,
    requestType: 'edit' | 'delete',
    proposedChanges: Record<string, unknown> | undefined,
    reason: string
  ) => Promise<void>;
  onChangePassword: (password: string) => Promise<void>;
  onRefresh: () => Promise<void>;
}

const INPUT_CLASS =
  'w-full h-11 px-3 text-sm text-[#272220] border border-[#E5E5E5] rounded-xl bg-white placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF] disabled:bg-[#F9F9F9] disabled:text-[#6F6F6F] disabled:cursor-not-allowed';

const CARD_CLASS = 'bg-white rounded-2xl border border-[#EDEEEF] shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.1)]';

type SettingsSection = 'profile' | 'password' | 'notifications' | 'line';

const SECTION_ICON: Record<SettingsSection, LucideIcon> = { profile: User, password: Lock, notifications: Bell, line: MessageCircle };
const CATEGORY_ICON: Record<NotificationCategory, LucideIcon> = {
  assignment: ClipboardCheck,
  review: Search,
  blocked: AlertTriangle,
  deadline: CalendarDays,
  meeting: Users,
  approval: BadgeCheck,
};

// The two zones from the spec — บัญชีของฉัน (โปรไฟล์, เปลี่ยนรหัสผ่าน) and การแจ้งเตือน — as the
// left menu; each entry opens its own form in the workspace on the right.
const MENU_GROUPS: { label: string; items: { id: SettingsSection; label: string; icon: LucideIcon }[] }[] = [
  {
    label: 'บัญชีของฉัน',
    items: [
      { id: 'profile', label: 'โปรไฟล์', icon: User },
      { id: 'password', label: 'เปลี่ยนรหัสผ่าน', icon: KeyRound },
    ],
  },
  {
    label: 'การแจ้งเตือน',
    items: [{ id: 'notifications', label: 'เปิด/ปิดการแจ้งเตือน', icon: Bell }, { id: 'line', label: 'แจ้งเตือนทาง LINE', icon: MessageCircle }],
  },
];

const SECTION_META: Record<SettingsSection, { title: string; description: string }> = {
  profile: { title: 'โปรไฟล์', description: 'จัดการข้อมูลส่วนตัวและข้อมูลบัญชีที่ใช้ใน SYNCZAG' },
  password: { title: 'เปลี่ยนรหัสผ่าน', description: 'อัปเดตรหัสผ่านเพื่อความปลอดภัยของบัญชีคุณ' },
  line: { title: 'แจ้งเตือนทาง LINE', description: 'เชื่อม LINE ครั้งเดียว แล้วเลือกเรื่องที่อยากให้ส่งเข้า LINE · ใช้ LINE Official Account ของบริษัท (LINE Messaging API)' },
  notifications: { title: 'การแจ้งเตือน', description: 'เปิดหรือปิดการแจ้งเตือนแต่ละประเภทได้ตามต้องการ ประเภทที่ปิดจะไม่แสดงในระบบจนกว่าจะเปิดอีกครั้ง · ช่วงเตือนก่อนกำหนดตั้งได้ในหน้าต่างของงาน/โครงการนั้น' },
};

function Field({ label, htmlFor, error, children }: { label: string; htmlFor: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-[#272220] font-bold text-sm mb-1.5">{label}</label>
      {children}
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  );
}

function PasswordInput({ id, value, onChange, show, onToggleShow, autoComplete = 'new-password' }: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  show: boolean;
  onToggleShow: () => void;
  autoComplete?: string;
}) {
  return (
    <div className="relative">
      <input
        id={id}
        type={show ? 'text' : 'password'}
        autoComplete={autoComplete}
        placeholder="••••••••"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT_CLASS} pr-10`}
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={onToggleShow}
        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
        aria-label={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

// One row of the profile form: icon tile + label/hint on the left, the field on the right.
const ProfileRow = ({ icon: Icon, label, hint, htmlFor, error, children }: { icon: LucideIcon; label: string; hint: string; htmlFor: string; error?: string; children: ReactNode }) => (
  <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-x-6 gap-y-2 items-center py-4 border-t border-[#EDEEEF]">
    <div className="flex items-start gap-3 min-w-0">
      <span className="w-10 h-10 rounded-xl bg-[#E8F1FF] text-[#0041B8] flex items-center justify-center shrink-0">
        <Icon size={19} />
      </span>
      <div className="min-w-0">
        <label htmlFor={htmlFor} title={hint} className="block text-sm font-bold text-[#272220]">{label}</label>
      </div>
    </div>
    <div>
      {children}
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  </div>
);

// "การตั้งค่า" — open to every account type. Two zones: บัญชีของฉัน (profile + password) and
// การแจ้งเตือน (one global on/off switch). name/nickname changes need an admin's approval for a
// plain employee (a change request, decided from Employee Management); admin-like accounts save
// those directly, same "the approver bypasses their own gate" rule as the project edit flow.
export default function SettingsView({ currentUser, changeRequests, onUpdateEmployee, onRequestChange, onChangePassword, onRefresh }: SettingsViewProps) {
  const confirm = useConfirm();
  // The home page's "เชื่อมต่อ LINE" lands straight on the LINE section.
  const arrivedTab = (useLocation().state as { tab?: string } | null)?.tab;
  const [section, setSection] = useState<SettingsSection>(arrivedTab === 'line' ? 'line' : 'profile');
  // Phone/tablet only: false = the menu page, true = inside the chosen section.
  const [mobileOpen, setMobileOpen] = useState(arrivedTab === 'line');
  const [lineNote, setLineNote] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const currentNickname = currentUser.nickname || currentUser.name;
  const currentPhone = currentUser.phone ?? '';
  const currentAvatar = currentUser.avatar || '';
  const needsApprovalForNames = !canManageEmployees(currentUser);

  const pendingRequest = changeRequests.find(
    (r) => r.entityType === 'employee' && r.entityId === currentUser.id && r.status === 'pending'
  );
  const pendingChanges = (pendingRequest?.proposedChanges ?? {}) as { name?: string; nickname?: string };

  // ---- Profile draft ----
  const [name, setName] = useState(currentUser.name);
  const [nickname, setNickname] = useState(currentNickname);
  const [phone, setPhone] = useState(currentPhone);
  const [email, setEmail] = useState(currentUser.email ?? '');
  const [avatar, setAvatar] = useState(currentAvatar);
  const [reason, setReason] = useState('');
  const [avatarError, setAvatarError] = useState('');
  const [profileError, setProfileError] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState('');

  // Re-seed the draft whenever the saved values change underneath it (after a save, or once a
  // refresh brings in an admin-approved name) — keyed on the values themselves, not the object,
  // so unrelated context updates never wipe what someone is halfway through typing.
  const serverSnapshot = [currentUser.name, currentNickname, currentPhone, currentUser.email, currentAvatar].join('\u0000');
  useEffect(() => {
    setName(currentUser.name);
    setNickname(currentNickname);
    setPhone(currentPhone);
    setEmail(currentUser.email ?? '');
    setAvatar(currentAvatar);
    setReason('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverSnapshot]);

  // Approvals are decided on someone else's client — pull fresh data on open.
  useEffect(() => {
    onRefresh().catch((err) => console.warn('Could not refresh account data:', err));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(savedTimer.current), []);
  const flashSaved = (message: string) => {
    setProfileSaved(message);
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setProfileSaved(''), 4000);
  };

  const nameChanged = name.trim() !== currentUser.name;
  const nicknameChanged = nickname.trim() !== currentNickname;
  const namesChanged = !pendingRequest && (nameChanged || nicknameChanged);
  const needsApproval = needsApprovalForNames && namesChanged;
  const phoneChanged = phone !== currentPhone;
  const emailChanged = email.trim().toLowerCase() !== (currentUser.email ?? '').toLowerCase();
  const avatarChanged = avatar !== currentAvatar;
  const isDirty = namesChanged || phoneChanged || emailChanged || avatarChanged;

  const emailError = email.trim() && !EMAIL_PATTERN.test(email.trim()) ? 'รูปแบบอีเมลไม่ถูกต้อง' : '';
  const phoneError = phone && phone.length !== 10 ? 'กรอกเบอร์โทรให้ครบ 10 หลัก' : '';
  const namesValid = Boolean(name.trim()) && Boolean(nickname.trim());
  const canSaveProfile =
    isDirty && namesValid && !emailError && !phoneError && (!needsApproval || reason.trim() !== '') && !isSavingProfile;

  const handleAvatarPicked = async (file: globalThis.File | null) => {
    setAvatarError('');
    if (!file) return;
    if (file.size > MAX_AVATAR_BYTES) {
      setAvatarError(`ไฟล์ใหญ่เกินไป (${formatFileSize(file.size)}) — อัปโหลดได้ไม่เกิน ${formatFileSize(MAX_AVATAR_BYTES)}`);
      return;
    }
    setAvatar(await readFileAsDataUrl(file));
  };

  const handleCancelEditProfile = () => {
    setName(currentUser.name);
    setNickname(currentNickname);
    setPhone(currentPhone);
    setEmail(currentUser.email ?? '');
    setAvatar(currentAvatar);
    setReason('');
    setAvatarError('');
    setProfileError('');
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSaveProfile) return;

    const savedLabels = [
      avatarChanged && 'รูปโปรไฟล์',
      phoneChanged && 'เบอร์โทร',
      emailChanged && 'อีเมล',
      !needsApprovalForNames && nameChanged && 'ชื่อ-นามสกุล',
      !needsApprovalForNames && nicknameChanged && 'ชื่อเล่น',
    ].filter(Boolean) as string[];
    const requestedLabels = needsApproval ? [nameChanged && 'ชื่อ-นามสกุล', nicknameChanged && 'ชื่อเล่น'].filter(Boolean) as string[] : [];
    const confirmed = await confirm({
      title: savedLabels.length > 0 ? 'ยืนยันการบันทึกโปรไฟล์?' : 'ยืนยันการส่งคำขอเปลี่ยนชื่อ?',
      message: (
        <>
          {savedLabels.length > 0 && <>จะบันทึก: {savedLabels.join(', ')}</>}
          {savedLabels.length > 0 && requestedLabels.length > 0 && <br />}
          {requestedLabels.length > 0 && <>จะส่งคำขอให้แอดมินอนุมัติ: {requestedLabels.join(', ')}</>}
        </>
      ),
      confirmLabel: savedLabels.length > 0 ? 'บันทึก' : 'ส่งคำขอ',
    });
    if (!confirmed) return;

    setProfileError('');
    setProfileSaved('');
    setIsSavingProfile(true);

    const direct: Partial<Pick<Employee, 'name' | 'nickname' | 'email' | 'avatar' | 'phone'>> = {};
    if (avatarChanged) direct.avatar = avatar;
    if (phoneChanged) direct.phone = phone;
    if (emailChanged) direct.email = email.trim();
    if (!needsApprovalForNames) {
      if (nameChanged) direct.name = name.trim();
      if (nicknameChanged) direct.nickname = nickname.trim();
    }

    try {
      if (Object.keys(direct).length > 0) {
        await onUpdateEmployee(currentUser.id, direct);
      }
      if (needsApproval) {
        const proposed: Record<string, string> = {};
        if (nameChanged) proposed.name = name.trim();
        if (nicknameChanged) proposed.nickname = nickname.trim();
        await onRequestChange('employee', currentUser.id, 'edit', proposed, reason.trim());
        // The names on screen must stay the current ones until an admin approves.
        setName(currentUser.name);
        setNickname(currentNickname);
        setReason('');
        flashSaved('ส่งคำขอเปลี่ยนชื่อให้แอดมินแล้ว');
      } else {
        flashSaved('บันทึกแล้ว');
      }
    } catch (err) {
      setProfileError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSavingProfile(false);
    }
  };

  // ---- Password ----
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordDone, setPasswordDone] = useState(false);
  const [isSavingPassword, setIsSavingPassword] = useState(false);

  const passwordTooShort = newPassword !== '' && newPassword.length < MIN_PASSWORD_LENGTH;
  const passwordMismatch = confirmPassword !== '' && newPassword !== confirmPassword;
  const canSavePassword =
    newPassword.length >= MIN_PASSWORD_LENGTH && newPassword === confirmPassword && !isSavingPassword;

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSavePassword) return;
    const confirmed = await confirm({
      title: 'ยืนยันการเปลี่ยนรหัสผ่าน?',
      message: 'เปลี่ยนรหัสผ่านได้วันละ 1 ครั้ง หลังจากนี้จะเปลี่ยนอีกไม่ได้ภายใน 24 ชั่วโมง',
      confirmLabel: 'เปลี่ยนรหัสผ่าน',
    });
    if (!confirmed) return;
    setPasswordError('');
    setPasswordDone(false);
    setIsSavingPassword(true);
    try {
      await onChangePassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      setPasswordDone(true);
    } catch (err) {
      setPasswordError(err instanceof ApiError ? err.message : 'เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSavingPassword(false);
    }
  };

  // ---- Notifications ----
  // A switch moves the instant it's clicked (optimistic) and the save runs behind it — waiting for
  // the server before moving, and dimming every switch while it did, read as a flicker. Saves go out
  // one at a time in click order, and clicks made while one is in flight collapse into the latest
  // list, so a slow earlier request can never overwrite a newer choice.
  const serverMuted = currentUser.mutedNotificationCategories ?? [];
  const serverMutedKey = [...serverMuted].sort().join(',');
  const [optimisticMuted, setOptimisticMuted] = useState<NotificationCategory[] | null>(null);
  const [syncTick, setSyncTick] = useState(0);
  const [notificationsError, setNotificationsError] = useState('');
  const desiredMuted = useRef<NotificationCategory[] | null>(null);
  const isSyncingMuted = useRef(false);
  const onUpdateEmployeeRef = useRef(onUpdateEmployee);
  onUpdateEmployeeRef.current = onUpdateEmployee;
  const mutedCategories = optimisticMuted ?? serverMuted;

  // Drop the optimistic copy only once the saved (context) state has caught up with it — clearing it
  // any earlier would flash the old value back for a frame.
  useEffect(() => {
    if (optimisticMuted === null || isSyncingMuted.current || desiredMuted.current !== null) return;
    const optimisticKey = [...optimisticMuted].sort().join(',');
    if (optimisticKey === serverMutedKey) setOptimisticMuted(null);
  }, [serverMutedKey, optimisticMuted, syncTick]);

  const syncMutedCategories = async () => {
    if (isSyncingMuted.current) return;
    isSyncingMuted.current = true;
    try {
      while (desiredMuted.current) {
        const toSend = desiredMuted.current;
        desiredMuted.current = null;
        try {
          await onUpdateEmployeeRef.current(currentUser.id, { mutedNotificationCategories: toSend });
        } catch (err) {
          desiredMuted.current = null;
          setOptimisticMuted(null);
          setNotificationsError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
        }
      }
    } finally {
      isSyncingMuted.current = false;
      setSyncTick((t) => t + 1);
    }
  };

  const handleToggleCategory = (category: NotificationCategory, enabled: boolean) => {
    const next = enabled ? mutedCategories.filter((c) => c !== category) : [...new Set([...mutedCategories, category])];
    setNotificationsError('');
    setOptimisticMuted(next);
    desiredMuted.current = next;
    void syncMutedCategories();
  };

  const avatarInitial = currentUser.name.trim().charAt(0).toUpperCase();
  const meta = SECTION_META[section];
  const SectionIcon = SECTION_ICON[section];

  // Password guidance — the live checklist + strength bar from the design. Only the 6-character
  // minimum is enforced (that's what the server accepts); the rest is advice.
  const passwordChecks = [
    { label: 'มีความยาวอย่างน้อย 8 ตัวอักษร', ok: newPassword.length >= 8 },
    { label: 'มีอักษรพิมพ์ใหญ่ (A–Z) อย่างน้อย 1 ตัว', ok: /[A-Z]/.test(newPassword) },
    { label: 'มีอักษรพิมพ์เล็ก (a–z) อย่างน้อย 1 ตัว', ok: /[a-z]/.test(newPassword) },
    { label: 'มีตัวเลข (0–9) อย่างน้อย 1 ตัว', ok: /[0-9]/.test(newPassword) },
  ];
  const strength = newPassword ? passwordChecks.filter((c) => c.ok).length : 0;
  const STRENGTH_META = [
    { label: '', color: '#E5E7EB' },
    { label: 'อ่อน', color: '#DC2626' },
    { label: 'พอใช้', color: '#D97706' },
    { label: 'ดี', color: '#16A34A' },
    { label: 'แข็งแรงมาก', color: '#15803D' },
  ];


  return (
    <div className="flex flex-col lg:flex-row lg:items-stretch lg:h-full lg:min-h-0 gap-4 lg:gap-5 pb-8 lg:pb-0" id="settings-page">
      {/* Phone/tablet: a menu page first (profile card + grouped rows, like a phone's settings app);
          tapping a row opens that section, which has its own back row. Desktop is unchanged. */}
      {!mobileOpen && (
        <div className="lg:hidden space-y-4">
          <button type="button" onClick={() => { setSection('profile'); setMobileOpen(true); }} className={`${CARD_CLASS} w-full p-4 flex items-center gap-3.5 text-left cursor-pointer`}>
            {currentUser.avatar
              ? <img src={currentUser.avatar} alt="" className="w-16 h-16 rounded-full object-cover shrink-0" />
              : <span className="w-16 h-16 rounded-full flex items-center justify-center text-white text-2xl font-bold shrink-0" style={{ backgroundColor: getAvatarColor(currentUser.name) }}>{currentUser.name.trim().charAt(0).toUpperCase()}</span>}
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-bold text-[#272220] truncate">คุณ{currentUser.nickname || currentUser.name}</span>
              <span className="block text-[13px] text-[#515151] truncate">{currentUser.role || '—'}</span>
              {currentUser.department && <span className="inline-block mt-1.5 max-w-full truncate rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#334155]">{currentUser.department}</span>}
            </span>
            <ChevronRight size={18} className="shrink-0 text-slate-500" />
          </button>
          {MENU_GROUPS.map((group) => (
            <div key={group.label}>
              <p className="px-1 mb-1.5 text-[13px] font-semibold text-[#515151]">{group.label}</p>
              <div className={`${CARD_CLASS} divide-y divide-slate-100 overflow-hidden`}>
                {group.items.map(({ id, label, icon: Icon }) => (
                  <button key={id} type="button" onClick={() => { setSection(id); setMobileOpen(true); }} className="w-full flex items-center gap-3 px-4 py-3.5 text-left cursor-pointer active:bg-slate-50">
                    <span className="w-10 h-10 rounded-xl bg-slate-100 text-[#334155] flex items-center justify-center shrink-0"><Icon size={19} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-bold text-[#272220]">{label}</span>
                      <span className="block text-xs text-[#6F6F6F] truncate">
                        {id === 'profile' ? 'ชื่อ รูปโปรไฟล์ อีเมล เบอร์โทร' : id === 'password' ? 'ตั้งรหัสผ่านใหม่' : mutedCategories.length > 0 ? `ปิดอยู่ ${mutedCategories.length} ประเภท` : 'เปิดทุกประเภท'}
                      </span>
                    </span>
                    {id === 'profile' && pendingRequest && <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" role="img" aria-label="มีคำขอรออนุมัติ" />}
                    <ChevronRight size={18} className="shrink-0 text-slate-500" />
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {/* Menu Zone — grouped under บัญชีของฉัน / การแจ้งเตือน (desktop). */}
      <nav
        aria-label="เมนูการตั้งค่า"
        className="hidden lg:block lg:w-64 lg:shrink-0 lg:bg-white lg:rounded-2xl lg:border lg:border-[#EDEEEF] lg:shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.08)] lg:p-3"
      >
        <div className="flex lg:flex-col gap-1 lg:gap-0 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
          {MENU_GROUPS.map((group, gi) => (
            <div key={group.label} className={`contents lg:flex lg:flex-col lg:gap-1 ${gi > 0 ? 'lg:mt-3 lg:pt-3 lg:border-t lg:border-[#EDEEEF]' : ''}`}>
              <p className="hidden lg:block px-3 pt-1 pb-1 text-xs font-bold text-[#515151]">{group.label}</p>
              {group.items.map(({ id, label, icon: Icon }) => {
                const isActive = section === id;
                return (
                  <button
                    key={id}
                    type="button"
                    id={`settings-menu-${id}`}
                    onClick={() => setSection(id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex items-center gap-2.5 h-11 px-3 rounded-xl text-sm font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[#0066FF] text-white shadow-[0_4px_12px_-4px_rgba(0,102,255,0.6)]'
                        : 'text-[#272220] hover:bg-slate-50 max-lg:bg-white max-lg:border max-lg:border-slate-200'
                    }`}
                  >
                    <Icon size={18} className="shrink-0" />
                    <span className="flex-1 text-left">{label}</span>
                    {id === 'profile' && pendingRequest && (
                      <span className={`w-2 h-2 rounded-full shrink-0 ${isActive ? 'bg-white' : 'bg-amber-500'}`} role="img" aria-label="มีคำขอรออนุมัติ" />
                    )}
                    {id === 'notifications' && mutedCategories.length > 0 && (
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${isActive ? 'bg-white/25 text-white' : 'bg-[#F4F4F5] text-[#515151]'}`}>
                        ปิด {mutedCategories.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </nav>

      {/* Work Space — the selected entry. All drafts live in this component's state, so switching
          entries never loses what someone was halfway through typing. */}
      <section className={`${CARD_CLASS} w-full min-w-0 lg:flex-1 lg:min-h-0 lg:overflow-y-auto flex-col ${mobileOpen ? 'flex' : 'hidden lg:flex'}`} aria-labelledby="settings-section-title">
        <button type="button" onClick={() => setMobileOpen(false)} className="lg:hidden flex items-center gap-1 px-4 pt-4 text-[13px] font-semibold text-[#515151] cursor-pointer">
          <ChevronLeft size={17} /> การตั้งค่า
        </button>
        <div className="px-4 sm:px-6 pt-4 lg:pt-6 pb-4 flex max-sm:flex-col max-sm:items-center max-sm:text-center items-start gap-4 max-sm:gap-2">
          <span className="w-12 h-12 rounded-2xl bg-[#E8F1FF] text-[#0041B8] flex items-center justify-center shrink-0">
            <SectionIcon size={24} />
          </span>
          <div className="min-w-0">
            <h2 id="settings-section-title" className="text-xl font-bold text-[#272220]">{meta.title}</h2>
          </div>
        </div>

        {/* Switching sections: a short fade (Motion.tsx). */}
        <TabFade swapKey={section}>
        {section === 'profile' && (
          <form onSubmit={handleSaveProfile} className="px-4 sm:px-6 pb-6 flex-1 flex flex-col" noValidate>
            {/* Phone: the photo block is centred. */}
            <div className="max-sm:text-center grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-x-6 gap-y-3 items-center py-5 border-t border-[#EDEEEF]">
              <div>
                <p className="text-sm font-bold text-[#272220]">รูปโปรไฟล์</p>
                <p className="text-xs text-[#6F6F6F]">ใช้รูปที่เห็นหน้าชัดเจน เพื่อให้เพื่อนร่วมงานจำคุณได้ง่าย</p>
              </div>
              <div className="flex flex-wrap items-center gap-5 max-sm:flex-col max-sm:gap-3">
                <div className="relative shrink-0">
                  {avatar ? (
                    <img src={avatar} alt="" className="w-24 h-24 rounded-full object-cover bg-slate-50 border-4 border-white shadow-md" />
                  ) : (
                    <div className="w-24 h-24 rounded-full flex items-center justify-center text-white text-3xl font-bold border-4 border-white shadow-md" style={{ backgroundColor: getAvatarColor(currentUser.name) }}>
                      {avatarInitial}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="เปลี่ยนรูปโปรไฟล์"
                    className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-[#0066FF] text-white border-2 border-white flex items-center justify-center hover:bg-[#0052d6] cursor-pointer"
                  >
                    <Camera size={15} />
                  </button>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 max-sm:justify-center">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-semibold text-[#272220] border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <Upload size={15} /> อัปโหลดรูปใหม่
                    </button>
                    {avatar && (
                      <button
                        type="button"
                        onClick={() => { setAvatar(''); setAvatarError(''); }}
                        aria-label="ลบรูปโปรไฟล์"
                        className="w-9 h-9 rounded-xl border border-slate-200 flex items-center justify-center text-[#515151] hover:text-red-600 hover:bg-red-50 cursor-pointer transition-colors"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-[#6F6F6F] mt-1.5">รองรับไฟล์ JPG, PNG (ขนาดไม่เกิน {formatFileSize(MAX_AVATAR_BYTES)})</p>
                  {avatarError && <p className="text-xs text-red-600 mt-1">{avatarError}</p>}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => { handleAvatarPicked(e.target.files?.[0] || null); e.target.value = ''; }}
                  aria-label="เลือกรูปโปรไฟล์"
                />
              </div>
            </div>

            <ProfileRow icon={UserIcon} label="ชื่อที่แสดง" hint="ชื่อเล่นที่ใช้แสดงในระบบ เช่น ในรายชื่อพนักงาน และงานต่างๆ" htmlFor="settings-nickname">
              <input id="settings-nickname" type="text" value={nickname} onChange={(e) => setNickname(e.target.value)} disabled={Boolean(pendingRequest)} className={INPUT_CLASS} />
            </ProfileRow>
            <ProfileRow icon={IdCard} label="ชื่อ-นามสกุล" hint="ชื่อจริงตามข้อมูลพนักงาน" htmlFor="settings-name">
              <input id="settings-name" type="text" value={name} onChange={(e) => setName(e.target.value)} disabled={Boolean(pendingRequest)} className={INPUT_CLASS} />
            </ProfileRow>
            <ProfileRow icon={Mail} label="อีเมล" hint="ใช้รับการแจ้งเตือนและกู้รหัสผ่าน (ลืมรหัสผ่าน)" htmlFor="settings-email" error={emailError}>
              <input id="settings-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT_CLASS} />
            </ProfileRow>
            <ProfileRow icon={Phone} label="เบอร์โทรศัพท์" hint="เบอร์สำหรับการติดต่อภายในองค์กร (ไม่บังคับ)" htmlFor="settings-phone" error={phoneError}>
              <input
                id="settings-phone"
                type="tel"
                inputMode="numeric"
                placeholder="เช่น 0812345678"
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                className={INPUT_CLASS}
              />
            </ProfileRow>
            <ProfileRow icon={Briefcase} label="ตำแหน่งงาน" hint="ตำแหน่งหรือบทบาทของคุณในองค์กร — แก้ไขได้โดยแอดมิน" htmlFor="settings-role">
              <input id="settings-role" type="text" value={currentUser.role} disabled className={INPUT_CLASS} />
            </ProfileRow>
            <ProfileRow icon={Layers} label="ทีม/ฝ่าย (แผนก)" hint="แผนกที่คุณสังกัด ใช้กำหนดสิทธิ์และการเห็นข้อมูล — แก้ไขได้โดยแอดมิน" htmlFor="settings-department">
              <input id="settings-department" type="text" value={[currentUser.division, currentUser.department].filter(Boolean).join(' · ')} disabled className={INPUT_CLASS} />
            </ProfileRow>

            {needsApprovalForNames && !pendingRequest && (
              <p className="flex items-center gap-1.5 text-xs text-[#6F6F6F] pt-1">
                <ShieldCheck size={14} className="shrink-0" />
                การเปลี่ยนชื่อที่แสดงและชื่อ-นามสกุลต้องให้แอดมินอนุมัติก่อน
              </p>
            )}

            {pendingRequest ? (
              <div className="flex items-start gap-2.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-3 mt-3">
                <Clock size={15} className="shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-semibold">มีคำขอเปลี่ยนชื่อรอแอดมินอนุมัติ</p>
                  {pendingChanges.name && <p className="mt-0.5">ชื่อ-นามสกุลใหม่: {pendingChanges.name}</p>}
                  {pendingChanges.nickname && <p className="mt-0.5">ชื่อที่แสดงใหม่: {pendingChanges.nickname}</p>}
                  <p className="mt-0.5">เหตุผล: {pendingRequest.reason}</p>
                </div>
              </div>
            ) : needsApproval && (
              <div className="mt-3">
                <label htmlFor="settings-reason" className="block text-sm font-bold text-[#272220] mb-1">
                  เหตุผลที่ขอเปลี่ยนชื่อ <span className="text-[#0041B8]">*</span>
                </label>
                <textarea
                  id="settings-reason"
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="ระบุเหตุผลเพื่อให้แอดมินพิจารณา..."
                  className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-xl placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                />
              </div>
            )}

            {profileError && (
              <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 mt-3">{profileError}</p>
            )}

            <div className="mt-auto pt-5 border-t border-[#EDEEEF] flex flex-wrap items-center justify-end gap-3">
              {profileSaved && (
                <span role="status" className="inline-flex items-center gap-1 text-sm font-semibold text-[#197A4B] mr-auto">
                  <Check size={15} /> {profileSaved}
                </span>
              )}
              <button
                type="button"
                onClick={handleCancelEditProfile}
                disabled={isSavingProfile || !isDirty}
                className="h-11 px-5 text-sm font-semibold text-[#272220] bg-[#F4F4F5] hover:bg-slate-200 rounded-xl cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={!canSaveProfile}
                className={`h-11 px-5 inline-flex items-center gap-2 text-sm font-bold text-white rounded-xl transition-colors ${
                  canSaveProfile ? 'bg-[#0066FF] hover:bg-[#0052d6] cursor-pointer' : 'bg-[#5AA8FF] cursor-not-allowed'
                }`}
              >
                <Save size={16} />
                {isSavingProfile ? 'กำลังบันทึก...' : needsApproval ? 'บันทึกและส่งคำขอ' : 'บันทึกการเปลี่ยนแปลง'}
              </button>
            </div>
          </form>
        )}

        {section === 'password' && (
          <form onSubmit={handleChangePassword} className="px-6 pb-6 border-t border-[#EDEEEF] pt-5" noValidate>
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-6">
              <div className="space-y-5">
                <Field label="รหัสผ่านใหม่" htmlFor="settings-new-password" error={passwordTooShort ? `อย่างน้อย ${MIN_PASSWORD_LENGTH} ตัวอักษร` : ''}>
                  <PasswordInput id="settings-new-password" value={newPassword} onChange={setNewPassword} show={showNewPassword} onToggleShow={() => setShowNewPassword((v) => !v)} />
                  <div className="flex items-center gap-3 mt-2.5" aria-live="polite">
                    <div className="flex-1 grid grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((i) => (
                        <span key={i} className="h-1.5 rounded-full transition-colors" style={{ backgroundColor: i <= strength ? STRENGTH_META[strength].color : '#E5E7EB' }} />
                      ))}
                    </div>
                    {strength > 0 && (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full shrink-0" style={{ color: STRENGTH_META[strength].color, backgroundColor: `${STRENGTH_META[strength].color}14` }}>
                        ความแข็งแรง: {STRENGTH_META[strength].label}
                      </span>
                    )}
                  </div>
                </Field>
                <Field label="ยืนยันรหัสผ่านใหม่" htmlFor="settings-confirm-password" error={passwordMismatch ? 'รหัสผ่านไม่ตรงกัน' : ''}>
                  <PasswordInput id="settings-confirm-password" value={confirmPassword} onChange={setConfirmPassword} show={showConfirmPassword} onToggleShow={() => setShowConfirmPassword((v) => !v)} />
                </Field>

                {passwordError && (
                  <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{passwordError}</p>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={!canSavePassword}
                    className={`h-11 px-5 inline-flex items-center gap-2 text-sm font-bold text-white rounded-xl transition-colors ${
                      canSavePassword ? 'bg-[#0066FF] hover:bg-[#0052d6] cursor-pointer' : 'bg-[#5AA8FF] cursor-not-allowed'
                    }`}
                  >
                    <Check size={17} /> {isSavingPassword ? 'กำลังบันทึก...' : 'บันทึกรหัสผ่านใหม่'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setNewPassword(''); setConfirmPassword(''); setPasswordError(''); }}
                    disabled={!newPassword && !confirmPassword}
                    className="h-11 px-5 text-sm font-semibold text-[#272220] bg-[#F4F4F5] hover:bg-slate-200 rounded-xl cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    ยกเลิก
                  </button>
                  {passwordDone && (
                    <span role="status" className="inline-flex items-center gap-1 text-sm font-semibold text-[#197A4B]">
                      <Check size={15} /> เปลี่ยนรหัสผ่านเรียบร้อยแล้ว
                    </span>
                  )}
                </div>
              </div>

              <aside className="lg:border-l lg:border-[#EDEEEF] lg:pl-6 space-y-5">
                <div>
                  <h3 className="text-base font-bold text-[#272220]">ข้อแนะนำสำหรับรหัสผ่าน</h3>
                  <p className="text-xs text-[#6F6F6F] mt-0.5">เพื่อความปลอดภัย ควรตั้งรหัสผ่านตามข้อต่อไปนี้ (ขั้นต่ำ {MIN_PASSWORD_LENGTH} ตัวอักษร)</p>
                  <ul className="mt-3 space-y-2">
                    {passwordChecks.map((c) => (
                      <li key={c.label} className="flex items-center gap-2 text-sm text-[#272220]">
                        {c.ok ? <CheckCircle2 size={18} className="text-[#16A34A] shrink-0" /> : <Circle size={18} className="text-slate-300 shrink-0" />}
                        {c.label}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="flex items-start gap-3 rounded-2xl bg-[#E8F1FF] p-4">
                  <span className="w-10 h-10 rounded-xl bg-white text-[#0041B8] flex items-center justify-center shrink-0">
                    <ShieldCheck size={20} />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-[#272220]">เปลี่ยนได้วันละ 1 ครั้ง</p>
                    <p className="text-xs text-[#515151] mt-0.5">หลังเปลี่ยนแล้วจะเปลี่ยนอีกไม่ได้ภายใน 24 ชั่วโมง ควรจดจำหรือเก็บรหัสใหม่ไว้ในที่ปลอดภัย</p>
                  </div>
                </div>
              </aside>
            </div>
          </form>
        )}

        {section === 'line' && (
          <div className="flex-1 flex flex-col px-6 pb-6 gap-5">
            <div className="rounded-2xl border border-line p-5 flex flex-col sm:flex-row gap-5 items-start">
              <span className="w-36 h-36 rounded-xl border border-dashed border-line-2 bg-soft flex flex-col items-center justify-center gap-2 text-ink-3 shrink-0">
                <QrCode size={44} />
                <small className="text-[11.5px]">QR สำหรับเชื่อมบัญชี</small>
              </span>
              <div className="min-w-0 space-y-2">
                <p className="text-sm font-bold text-ink">เชื่อมบัญชี LINE ของคุณ</p>
                <ol className="list-decimal pl-5 text-[13px] text-ink-2 space-y-1">
                  <li>สแกน QR เพิ่มเพื่อน LINE ของบริษัท</li>
                  <li>กด “เชื่อมต่อ” ในแชท</li>
                </ol>
                <button type="button" onClick={() => setLineNote(`เชื่อมต่อ LINE: ${NOT_READY}`)} className="h-10 px-4 rounded-xl bg-[#06C755] hover:bg-[#05B34C] text-white text-sm font-semibold cursor-pointer">เชื่อมต่อ LINE</button>
                {lineNote && <p role="status" className="text-xs text-ink-2 bg-soft-2 rounded-lg px-3 py-2">{lineNote}</p>}
              </div>
            </div>
            {/* Fixed list (executives 2569-11-25): LINE OA has a message quota, so only these go to LINE;
                everything else stays in the bell on the web. Final list waits on the executives. */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {([['ส่งเข้า LINE', ['นัดประชุม / ใกล้เวลาประชุม', 'งานถูกส่งกลับให้แก้ไข', 'งานสำคัญใกล้ / เลยกำหนด', 'ได้รับงานสำคัญ'], '#06C755'], ['ดูในเว็บ (กระดิ่ง)', ['งานใหม่ทั่วไป', 'มีงานรอตรวจ', 'ผลการตรวจงาน', 'ความเคลื่อนไหวในโครงการ'], '#7C8BA5']] as const).map(([title, items, dot]) => (
                <div key={title} className="rounded-2xl border border-line p-4">
                  <p className="flex items-center gap-2 text-sm font-bold text-ink mb-2"><i className="w-2 h-2 rounded-full" style={{ backgroundColor: dot }} />{title}</p>
                  <ul className="space-y-1.5">{items.map((x) => <li key={x} className="flex items-center gap-2 text-[13px] text-ink-2"><Check size={14} className="text-ink-3 shrink-0" />{x}</li>)}</ul>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-4 rounded-2xl border border-line px-4 py-3 opacity-60" title={NOT_READY}>
              <span className="flex items-center gap-3 text-sm text-ink"><Moon size={17} className="text-ink-3" />ไม่รบกวนช่วงกลางคืน (22:00 – 07:00)</span>
              <ToggleSwitch checked onChange={() => setLineNote(`ตั้งค่า LINE: ${NOT_READY}`)} label="ไม่รบกวนช่วงกลางคืน" />
            </div>
          </div>
        )}

        {section === 'notifications' && (
          <div className="flex-1 flex flex-col">
            <ul className="divide-y divide-[#EDEEEF] border-t border-[#EDEEEF] mx-6">
              {NOTIFICATION_CATEGORY_IDS.map((categoryId) => {
                const { label } = NOTIFICATION_CATEGORY_META[categoryId];
                const CatIcon = CATEGORY_ICON[categoryId];
                return (
                  <li key={categoryId} className="flex items-center justify-between gap-4 py-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="w-10 h-10 rounded-xl bg-[#E8F1FF] text-[#0041B8] flex items-center justify-center shrink-0">
                        <CatIcon size={19} />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#272220]">{label}</p>
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={!mutedCategories.includes(categoryId)}
                      onChange={(enabled) => handleToggleCategory(categoryId, enabled)}
                      label={`รับการแจ้งเตือน${label}`}
                    />
                  </li>
                );
              })}
            </ul>
            {notificationsError && (
              <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 mx-6 mt-2">{notificationsError}</p>
            )}
            <div className="mt-auto mx-6 py-4 border-t border-[#EDEEEF] flex flex-wrap items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-sm text-[#515151]">
                <CheckCircle2 size={17} className="text-[#16A34A]" /> บันทึกอัตโนมัติทุกครั้งที่เปิด/ปิด
              </span>
              <button
                type="button"
                onClick={() => { setNotificationsError(''); setOptimisticMuted([]); desiredMuted.current = []; void syncMutedCategories(); }}
                disabled={mutedCategories.length === 0}
                className="h-10 px-4 inline-flex items-center gap-2 text-sm font-semibold text-[#272220] border border-slate-200 bg-white hover:bg-slate-50 rounded-xl cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RotateCcw size={16} /> รีเซ็ตค่าเริ่มต้น (เปิดทั้งหมด)
              </button>
            </div>
          </div>
        )}
        </TabFade>
      </section>
    </div>
  );
}
