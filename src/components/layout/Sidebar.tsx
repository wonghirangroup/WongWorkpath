import { lazy, Suspense, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  X, Users, Settings, Home, BarChart3, Plus, FolderKanban, CalendarDays, FileText, CheckCircle2, Send, ListOrdered, Trash2, Building2,
  ChevronsLeft, ChevronRight, LogOut, LayoutDashboard, Network, ScrollText, type LucideIcon,
  UserCheck, Inbox,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
// Loaded when first opened, not with every page (2569-12-03).
const NewProjectWizard = lazy(() => import('../projectBoard/NewProjectWizard'));
import CreateChooser from './CreateChooser';
import { useAppData } from '../../context/AppDataContext';
import { canAccessNavItem, canManageEmployees } from '../../lib/permissions';
import { buildApprovalQueue } from '../../lib/approvalQueue';
import { isHandedOverStandalone, isPendingMeeting, isPendingReceived, isPendingTask } from '../../lib/pendingWork';
import { hasNews } from '../../lib/taskNews';
import { setNavBadges, setNavPendingTotal } from '../../lib/navPending';
import { fetchSupportTickets } from '../../lib/api';
import LogoutConfirmModal from './LogoutConfirmModal';
import InstallAppButton from './InstallAppButton';
import EmployeeAvatar from '../EmployeeAvatar';
import Tooltip from '../Tooltip';
import { BrandMark, Wordmark } from '../brand/Brand';

// Menu order follows the redesign mockup (2569-11-24). The three executive-only items (รออนุมัติ,
// มอบหมายงาน, รูปแบบการส่งงาน) are filtered out for everyone else by canAccessNavItem.
export const NAV_ITEMS: { id: string; label: string; icon: LucideIcon }[] = [
  { id: 'dashboard', label: 'หน้าของฉัน', icon: Home },
  { id: 'admin', label: 'ภาพรวมระบบ', icon: LayoutDashboard },
  // ข้อความจากพนักงาน (ติดต่อแอดมิน) — admin/superadmin, own page (ผู้ใช้ 2569-12-15)
  { id: 'inbox', label: 'ข้อความจากพนักงาน', icon: Inbox },
  { id: 'approvals', label: 'รออนุมัติ', icon: CheckCircle2 },
  { id: 'assign', label: 'งานมอบหมาย', icon: Send },
  { id: 'tasks', label: 'จัดการงานและโครงการ', icon: FolderKanban },
  { id: 'delegated', label: 'งานมอบหมาย', icon: UserCheck },
  { id: 'reports', label: 'ภาพรวม / รายงาน', icon: BarChart3 },
  { id: 'calendar', label: 'ปฏิทินและตารางเวลา', icon: CalendarDays },
  { id: 'docs', label: 'เอกสาร Drive', icon: FileText },
  { id: 'employees', label: 'จัดการพนักงาน', icon: Users },
  { id: 'org', label: 'โครงสร้างองค์กร', icon: Network },
  // บริษัทในเครือ + โครงการของแต่ละบริษัท — executives and admins (ผู้ใช้ 9 ธ.ค. 2569)
  { id: 'companies', label: 'บริษัท', icon: Building2 },
  { id: 'logs', label: 'บันทึกกิจกรรม', icon: ScrollText },
  { id: 'flows', label: 'หมวดงาน', icon: ListOrdered },
  // ถังขยะ — one place for every deleted task you can restore (ผู้ใช้ 2569-12-09, like Google Drive)
  { id: 'trash', label: 'ถังขยะ', icon: Trash2 },
  // Open to every account type and never restrictable per-account (see RESTRICTABLE_NAV_ITEMS in
  // EmployeeFormShared.tsx) — it's where everyone manages their own account.
  { id: 'settings', label: 'การตั้งค่า', icon: Settings },
];

interface SidebarProps {
  isMobileMenuOpen: boolean;
  onCloseMobileMenu: () => void;
}

const SIDEBAR_COLLAPSED_KEY = 'wongworkpath_sidebar_collapsed';
const EASE = 'ease-[cubic-bezier(.22,.61,.36,1)]';

// The selected pill glides between items (shared layout id). While it travels it is the same clear liquid-glass
// bubble as the phone tab bar (ผู้ใช้ 23 ธ.ค. 2569), then settles back into the blue pill — no bounce. It only turns
// to glass when the page really changed (not when the drawer opens or the app first loads).
const lastPillPath: Record<string, string | undefined> = {};
// Bumped when a drag picks an item: the new pill then appears where the lens let go instead of gliding over from
// the old item (a fresh layout id has nothing to animate from).
let pillEpoch = 0;
function NavPill({ mobile, path }: { mobile: boolean; path: string }) {
  const key = mobile ? 'm' : 'd';
  const [glass, setGlass] = useState(() => lastPillPath[key] !== undefined && lastPillPath[key] !== path);
  useEffect(() => {
    lastPillPath[key] = path;
    if (!glass) return;
    const id = window.setTimeout(() => setGlass(false), 180);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    // Two layers so the hand-over is animated, not a snap: the glass skin fades and settles down a touch while the
    // blue pill fades in underneath it.
    <motion.span
      layoutId={`${mobile ? 'nav-pill-m' : 'nav-pill'}-${pillEpoch}`}
      className="sz-nav-pill absolute z-0 inset-0 rounded-[12px]"
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
    >
      <span className={`liquid-pill sz-pill-base absolute inset-0 rounded-[12px] ${glass ? 'opacity-0' : 'opacity-100'}`} />
      <span className={`sz-glass-skin absolute inset-0 rounded-[12px] ${glass ? 'is-on' : ''}`} />
    </motion.span>
  );
}

// ลากเลือกเมนู (ผู้ใช้ 23 ธ.ค. 2569 — like the phone tab bar): press on the list and drag up/down — a clear
// liquid-glass lens follows the finger/mouse; let go and the item nearest to it opens. A plain tap/click is a normal
// link click. Works in the desktop sidebar and the phone drawer.
function DragNav({ mobile, onPicked, children }: { mobile: boolean; onPicked?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const press = useRef<{ y: number; dragging: boolean } | null>(null);
  const swallowClick = useRef(false);
  const [lens, setLens] = useState<{ top: number; h: number } | null>(null);
  const items = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-nav-id]') ?? []);
  // In-app browsers (LINE) treat a downward finger drag as "swipe down to close the page" — while a press is on
  // the list, the page keeps the gesture (a non-passive touchmove that calls preventDefault).
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const hold = (e: TouchEvent) => { if (press.current && e.cancelable) e.preventDefault(); };
    nav.addEventListener('touchmove', hold, { passive: false });
    return () => nav.removeEventListener('touchmove', hold);
  }, []);
  const itemAt = (y: number) => {
    let best: HTMLElement | null = null;
    let dist = Infinity;
    for (const el of items()) {
      const rc = el.getBoundingClientRect();
      const d = Math.abs(y - (rc.top + rc.bottom) / 2);
      if (d < dist) { dist = d; best = el; }
    }
    return best;
  };
  const place = (clientY: number) => {
    const nav = ref.current;
    const first = items()[0];
    if (!nav || !first) return;
    const rc = nav.getBoundingClientRect();
    const h = first.getBoundingClientRect().height;
    setLens({ top: Math.max(-3, Math.min(rc.height - h + 3, clientY - rc.top - h / 2)), h });
  };
  const onDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    press.current = { y: e.clientY, dragging: false };
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const p = press.current;
    if (!p) return;
    if (!p.dragging) {
      if (Math.abs(e.clientY - p.y) < 6) return;
      p.dragging = true;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* still works without capture */ }
    }
    place(e.clientY);
  };
  const onUp = (e: ReactPointerEvent<HTMLElement>) => {
    const p = press.current;
    press.current = null;
    if (!p?.dragging) return;
    swallowClick.current = true;
    window.setTimeout(() => { swallowClick.current = false; }, 0);
    const el = itemAt(e.clientY);
    setLens(null);
    const id = el?.dataset.navId;
    if (!id) return;
    if (`/${id}` !== window.location.pathname) { pillEpoch += 1; navigate(`/${id}`); }
    onPicked?.();
  };
  return (
    <nav
      ref={ref}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => { press.current = null; setLens(null); }}
      onClickCapture={(e) => { if (swallowClick.current) { e.preventDefault(); e.stopPropagation(); swallowClick.current = false; } }}
      onDragStart={(e) => e.preventDefault()}
      data-dragging={lens ? '' : undefined}
      data-no-ripple={lens ? '' : undefined}
      className={`relative flex flex-col gap-1 w-full select-none ${mobile ? 'touch-none' : ''} ${lens ? 'cursor-grabbing' : ''}`}
    >
      {children}
      {lens && (
        <span
          aria-hidden
          className="sz-glass-skin is-on sz-nav-lens absolute z-0 -left-1 -right-1 rounded-[14px] pointer-events-none"
          style={{ top: lens.top - 4, height: lens.h + 8 }}
        />
      )}
    </nav>
  );
}

export default function Sidebar({ isMobileMenuOpen, onCloseMobileMenu }: SidebarProps) {
  const { handleLogout, currentUser, projectTasks, projects, employees, projectRequests, meetings, taskNews } = useAppData();
  const { pathname } = useLocation();
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardUsed, setWizardUsed] = useState(false);
  if (wizardOpen && !wizardUsed) setWizardUsed(true);
  const [chooserOpen, setChooserOpen] = useState(false);
  const isExec = currentUser?.accountType === 'executive';
  // มือถือ (ผู้ใช้ 14 ธ.ค. 2569: "แท็บเมนูไม่เห็นเป็นอนิเมชั่น"): the drawer used to vanish the instant a menu was
  // tapped, so the pill never had time to glide. Navigate at once, let the pill slide, then close.
  const closeTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const closeSoon = () => { window.clearTimeout(closeTimer.current); closeTimer.current = window.setTimeout(onCloseMobileMenu, 260); };

  // Role defaults plus this account's own `restrictedMenuIds` blocklist. A plain employee only gets
  // the read-only directory under "employees", and their report is their own ("รายงานของฉัน").
  const visibleNavItems = currentUser
    ? NAV_ITEMS.filter((item) => canAccessNavItem(currentUser, item.id)).map((item) => {
        if (item.id === 'employees' && !canManageEmployees(currentUser)) return { ...item, label: 'พนักงาน' };
        if (item.id === 'reports' && !isExec) return { ...item, label: 'รายงานของฉัน' };
        return item;
      })
    : NAV_ITEMS;

  // ตัวเลขค้างข้างเมนู (ผู้ใช้ 2569-12-15, แบบวงแดง):
  //   จัดการงานฯ = งานของฉันที่ด่วน (ใกล้/เลยกำหนด, ต้องแก้ไข) + งานรอฉันตรวจ (ผู้บริหารนับรอตรวจใน รออนุมัติ แทน)
  //   งานมอบหมาย = งานที่คนอื่นมอบให้ฉัน ยังไม่เริ่ม/ยังไม่รับ · ปฏิทิน = ประชุมวันนี้ที่ยังไม่ถึงเวลา
  //   ข้อความจากพนักงาน (แอดมิน) = ข้อความรอตอบ
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setClock(Date.now()), 60000); return () => window.clearInterval(t); }, []);
  const [inboxWaiting, setInboxWaiting] = useState(0);
  const seesInbox = !!currentUser && canAccessNavItem(currentUser, 'inbox');
  useEffect(() => {
    if (!seesInbox) return;
    const load = () => { fetchSupportTickets().then((l) => setInboxWaiting(l.filter((t) => t.status === 'open').length)).catch(() => {}); };
    const onWaiting = (e: Event) => setInboxWaiting(Number((e as CustomEvent).detail) || 0);
    load();
    const t = window.setInterval(load, 60000);
    window.addEventListener('sz:inbox-waiting', onWaiting);
    return () => { window.clearInterval(t); window.removeEventListener('sz:inbox-waiting', onWaiting); };
  }, [seesInbox]);

  const badges = useMemo<Record<string, number>>(() => {
    if (!currentUser) return {};
    const me = currentUser.id;
    const now = new Date(clock);
    return {
      tasks: projectTasks.filter((t) => !isHandedOverStandalone(t) && (isPendingTask(t, me, isExec) || hasNews(taskNews[t.id]))).length,
      delegated: projectTasks.filter((t) => isPendingReceived(t, me)).length,
      ...(isExec ? { assign: projectTasks.filter((t) => isPendingReceived(t, me)).length } : {}),
      calendar: meetings.filter((m) => isPendingMeeting(m, me, now)).length,
      inbox: inboxWaiting,
      ...(isExec ? { approvals: buildApprovalQueue(projectTasks, projects, me, employees.filter((e) => e.accountType === 'executive').map((e) => e.id), projectRequests).length } : {}),
    };
  }, [currentUser, isExec, projectTasks, projects, employees, projectRequests, meetings, clock, inboxWaiting, taskNews]);

  const [isCollapsed, setIsCollapsed] = useState(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
      if (saved !== null) return saved === 'true';
    } catch {
      // localStorage unavailable — fall through to the default below
    }
    return false;
  });

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(isCollapsed));
    } catch {
      // localStorage unavailable — collapse state just won't persist across reloads
    }
  }, [isCollapsed]);

  // only menus this account can see count toward the phone ☰ dot
  const pendingTotal = visibleNavItems.reduce((sum, item) => sum + (badges[item.id] ?? 0), 0);
  useEffect(() => { setNavPendingTotal(pendingTotal); }, [pendingTotal]);
  useEffect(() => { setNavBadges(Object.fromEntries(visibleNavItems.map((item) => [item.id, badges[item.id] ?? 0]))); });

  const canCreate = currentUser && canAccessNavItem(currentUser, 'tasks');
  const isOn = (id: string) => pathname === `/${id}`;
  // Labels fade instead of wrapping while the panel narrows (user: the old collapse stuttered).
  const fade = `transition-opacity duration-200 ${isCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100 delay-100'}`;

  const navLink = (item: (typeof NAV_ITEMS)[number], mobile = false) => {
    const { id, label, icon: Icon } = item;
    const on = isOn(id);
    const badge = badges[id] ?? 0;
    const mini = isCollapsed && !mobile;
    return (
      <Tooltip key={id} content={mini ? label : undefined} placement="right">
        <Link
          to={`/${id}`}
          onClick={mobile ? closeSoon : undefined}
          id={mobile ? undefined : `menu-${id}`}
          data-nav-id={id}
          draggable={false}
          aria-current={on ? 'page' : undefined}
          className={`relative flex items-center h-10 rounded-[12px] text-[13.5px] font-medium whitespace-nowrap transition-[background-color,color,padding] duration-300 ${EASE} active:scale-[.985] ${
            mini ? 'px-[15px]' : 'px-3'
          } gap-[11px] ${on ? 'text-brand-ink font-semibold' : 'text-ink-2 hover:text-ink hover:bg-soft'}`}
        >
          {/* The selected pill glides between items (shared layout id). */}
          {on && <NavPill mobile={mobile} path={pathname} />}
          <Icon size={19} strokeWidth={1.75} className={`relative z-[1] shrink-0 ${on ? 'text-brand' : 'text-ink-3'}`} />
          {/* The drawer is always full width — the desktop collapse must not fade its labels (bug 25 ธ.ค.). */}
          <span className={`relative z-[1] truncate ${mini ? 'opacity-0' : mobile ? '' : fade}`}>{label}</span>
          {badge > 0 && (
            <span
              className={`z-[1] tabular-nums text-[11px] leading-[18px] bg-[#E5484D] text-white font-semibold rounded-full text-center ${
                mini ? 'absolute top-0.5 right-0.5 min-w-4 px-1 text-[10px] leading-4' : 'relative ml-auto min-w-5 px-1.5'
              }`}
            >
              {badge}
            </span>
          )}
        </Link>
      </Tooltip>
    );
  };

  return (
    <>
      {/* Desktop sidebar: a floating Liquid Glass sheet. Expanded → « beside the logo collapses it;
          collapsed → a small round handle on the edge brings it back. */}
      <div className={`hidden lg:block relative z-[2] shrink-0 py-3 pl-3 transition-[width] duration-300 ${EASE} motion-reduce:transition-none ${isCollapsed ? 'w-[84px]' : 'w-[256px]'}`}>
        <aside className="liquid-side h-full flex flex-col gap-1 px-3 pt-4 pb-3 overflow-y-auto overflow-x-hidden">
          <div className="relative flex items-center gap-2.5 px-[5px] pb-4">
            <BrandMark className="w-[38px] h-[38px] shrink-0 drop-shadow-[0_4px_10px_rgba(0,102,255,.22)]" alt="SYNCZAG" />
            <span className={`min-w-0 leading-[1.15] ${fade}`}>
              <Wordmark className="block text-[17px]" />
              <small className="block text-[10.5px] text-ink-3 whitespace-nowrap">ระบบติดตามงานองค์กร</small>
            </span>
            <Tooltip content="ย่อเมนู" placement="right">
              <button
                type="button"
                onClick={() => setIsCollapsed(true)}
                className={`ml-auto w-8 h-8 rounded-[10px] flex items-center justify-center text-ink-3 hover:text-ink hover:bg-soft cursor-pointer shrink-0 ${fade}`}
                aria-label="ย่อเมนู"
                aria-expanded={!isCollapsed}
                id="btn-sidebar-collapse"
                tabIndex={isCollapsed ? -1 : 0}
              >
                <ChevronsLeft size={18} />
              </button>
            </Tooltip>
          </div>

          <DragNav mobile={false}>{visibleNavItems.map((item) => navLink(item))}</DragNav>

          <div className="flex-1" />

          {canCreate && (
            <Tooltip content={isCollapsed ? 'สร้างใหม่' : undefined} placement="right">
              <button
                type="button"
                onClick={() => setChooserOpen(true)}
                aria-label={isCollapsed ? 'สร้างใหม่' : undefined}
                className="liquid-btn relative h-11 w-full rounded-[14px] text-white text-[13.5px] font-semibold flex items-center justify-center cursor-pointer overflow-hidden active:scale-[.98] transition-transform"
                id="btn-sidebar-create"
              >
                <Plus size={18} className="shrink-0" />
                <span className={`whitespace-nowrap overflow-hidden transition-[max-width,opacity,margin] duration-300 ${EASE} ${isCollapsed ? 'max-w-0 opacity-0 ml-0' : 'max-w-[150px] opacity-100 ml-2'}`}>สร้างใหม่</span>
              </button>
            </Tooltip>
          )}

          {currentUser && (
            <div className="relative flex items-center gap-2.5 mt-2 pt-2.5 px-[7px] border-t border-line w-full whitespace-nowrap">
              <Tooltip content={isCollapsed ? `${currentUser.name} · ออกจากระบบ` : undefined} placement="right">
                <button
                  type="button"
                  onClick={() => isCollapsed && setShowLogoutConfirm(true)}
                  className={`rounded-full shrink-0 ${isCollapsed ? 'cursor-pointer' : 'cursor-default'}`}
                  tabIndex={isCollapsed ? 0 : -1}
                  aria-label={isCollapsed ? 'ออกจากระบบ' : undefined}
                >
                  {currentUser.avatar ? <img src={currentUser.avatar} alt="" className="w-8.5 h-8.5 rounded-full object-cover ring-2 ring-white" /> : <EmployeeAvatar name={currentUser.name} sizePx={34} />}
                </button>
              </Tooltip>
              <div className={`min-w-0 flex-1 ${fade}`}>
                <b className="block text-[13px] text-ink truncate">{currentUser.name}</b>
                <small className="block text-[11.5px] text-ink-3 truncate">{currentUser.role}</small>
              </div>
              <Tooltip content="ออกจากระบบ" placement="right">
                <button
                  type="button"
                  onClick={() => setShowLogoutConfirm(true)}
                  className={`w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-3 hover:text-ink hover:bg-soft cursor-pointer shrink-0 ${fade}`}
                  aria-label="ออกจากระบบ"
                  id="btn-logout"
                  tabIndex={isCollapsed ? -1 : 0}
                >
                  <LogOut size={18} />
                </button>
              </Tooltip>
            </div>
          )}
        </aside>

        {/* Collapsed only: the edge handle that expands the menu again. */}
        {/* Below the handle, over the narrow sidebar — to the right it covered the page title (bug 25 ธ.ค.). */}
        <Tooltip content="ขยายเมนู" placement="bottom">
          <button
            type="button"
            onClick={() => setIsCollapsed(false)}
            aria-label="ขยายเมนู"
            aria-expanded={!isCollapsed}
            tabIndex={isCollapsed ? 0 : -1}
            className={`liquid-handle absolute top-[38px] right-[-11px] z-10 w-[22px] h-[22px] rounded-full flex items-center justify-center text-ink-2 cursor-pointer transition-[opacity,transform] duration-200 ${
              isCollapsed ? 'opacity-100 scale-100 delay-150' : 'opacity-0 scale-50 pointer-events-none'
            }`}
          >
            <ChevronRight size={12} strokeWidth={2.4} />
          </button>
        </Tooltip>
      </div>

      {/* Mobile drawer — z-[45] sits above every page's sticky toolbar (z-30) and the Header (z-40)
          but below modals (z-50). It has its own logo + close row. */}
      {/* Slides in from the left over a fading backdrop, and back out on close. */}
      <AnimatePresence>
      {isMobileMenuOpen && (
        <motion.div key="m-drawer" className="fixed inset-0 bg-[rgba(11,27,54,.35)] z-[45] lg:hidden flex" onClick={onCloseMobileMenu}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <motion.div className="liquid-side !rounded-none !rounded-r-[24px] w-72 max-w-[85vw] h-full p-4 flex flex-col gap-1 overflow-y-auto overscroll-contain" onClick={(e) => e.stopPropagation()}
            initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}>
            <div className="relative flex justify-between items-center pb-3 mb-2 border-b border-line">
              <div className="flex items-center gap-2">
                <BrandMark className="w-8 h-8 shrink-0" />
                <Wordmark className="text-[15px]" />
              </div>
              <button onClick={onCloseMobileMenu} className="text-ink-3 hover:text-ink cursor-pointer p-2 -mr-2" aria-label="ปิดเมนู"><X size={20} /></button>
            </div>
            <DragNav mobile onPicked={closeSoon}>{visibleNavItems.map((item) => navLink(item, true))}</DragNav>
            <div className="flex-1" />
            {canCreate && (
              <button
                type="button"
                onClick={() => { onCloseMobileMenu(); setChooserOpen(true); }}
                className="liquid-btn relative w-full h-11 rounded-[14px] text-white text-[13.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Plus size={18} /> สร้างใหม่
              </button>
            )}
            <button
              onClick={() => { onCloseMobileMenu(); setShowLogoutConfirm(true); }}
              className="relative w-full flex items-center gap-[11px] px-3 h-10 rounded-[12px] text-[13.5px] font-medium text-ink-2 hover:text-ink hover:bg-soft cursor-pointer mt-1"
            >
              <LogOut size={18} /> ออกจากระบบ
            </button>
            {/* Last, away from the work menus — you only ever need it once (ผู้ใช้ 21 ธ.ค. 2569). */}
            <InstallAppButton onDone={onCloseMobileMenu} />
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      <CreateChooser open={chooserOpen} onClose={() => setChooserOpen(false)} onProject={() => setWizardOpen(true)} />
      {wizardUsed && <Suspense fallback={null}><NewProjectWizard isOpen={wizardOpen} onClose={() => setWizardOpen(false)} /></Suspense>}
      <LogoutConfirmModal
        open={showLogoutConfirm}
        onCancel={() => setShowLogoutConfirm(false)}
        onConfirm={() => { setShowLogoutConfirm(false); handleLogout(); }}
      />
    </>
  );
}
