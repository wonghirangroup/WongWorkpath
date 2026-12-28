import { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import Header from './Header';
import Sidebar, { NAV_ITEMS } from './Sidebar';
import NotificationToast from './NotificationToast';
import AppErrorToast from './AppErrorToast';
import TaskPopup from '../projectBoard/TaskPopup';
import StandaloneTaskHost from '../projectBoard/StandaloneTaskHost';
import { RoutineHost } from '../projectBoard/Routines';
import Tooltip from '../Tooltip';
import ErrorBoundary from '../ErrorBoundary';
import { STATUS_LABEL, STATUS_PILL, STATUS_ICON } from '../projectBoard/statusMeta';
import { canAccessNavItem, canManageEmployees } from '../../lib/permissions';
import MobileTabBar, { TAB_BAR_IDS } from './MobileTabBar';
import { preloadPages } from '../../lib/preloadPages';
import { useHeaderBackOverride } from '../../lib/headerBack';
import { MotionConfig } from 'motion/react';
import { PageEnter, useClickRipple } from '../Motion';
import AnnouncementBar from './AnnouncementBar';

// Title/subtitle shown in the Header for each route — kept separate from NAV_ITEMS' short
// sidebar labels since some pages (e.g. docs) use different, longer wording for their page title.
const PAGE_META: Record<string, { title: string; subtitle?: string }> = {
  dashboard: { title: 'หน้าของฉัน', subtitle: 'ภาพรวมงานของคุณ สิ่งที่ต้องทำ และสถานะการตรวจงาน' },
  tasks: { title: 'จัดการงานและโครงการ', subtitle: 'วางแผนและติดตามความคืบหน้าของโครงการทั้งหมด' },
  reports: { title: 'ภาพรวม / รายงาน', subtitle: 'สรุปภาพรวมการดำเนินงานของทั้งองค์กร และรายงานสำคัญ' },
  approvals: { title: 'รออนุมัติ', subtitle: 'ทุกอย่างที่รอคุณตัดสินใจ รอนานสุดอยู่บนสุด' },
  assign: { title: 'งานมอบหมาย', subtitle: 'มอบงานให้คน ตามตำแหน่ง หรือให้ฝ่ายแล้วหัวหน้าฝ่ายกระจายต่อ' },
  delegated: { title: 'งานมอบหมาย' },
  trash: { title: 'ถังขยะ' },
  companies: { title: 'บริษัท' },
  flows: { title: 'หมวดงาน', subtitle: 'บอกว่างานเกี่ยวกับเรื่องอะไร เลือกตอนเพิ่มงาน' },
  calendar: { title: 'ปฏิทินและตารางเวลา', subtitle: 'ดูภาพรวมงานและการประชุมทั้งหมด' },
  docs: { title: 'เอกสาร Drive', subtitle: 'จัดการและจัดเก็บเอกสารสำหรับใช้งานในองค์กรอย่างปลอดภัย' },
  employees: { title: 'จัดการพนักงาน', subtitle: 'สร้างและจัดการบัญชีพนักงานในองค์กร' },
  admin: { title: 'ภาพรวมระบบ' },
  inbox: { title: 'ข้อความจากพนักงาน' },
  org: { title: 'โครงสร้างองค์กร' },
  logs: { title: 'บันทึกกิจกรรม' },
  settings: { title: 'การตั้งค่า', subtitle: 'จัดการบัญชีของคุณและการแจ้งเตือน' },
};


export default function AppLayout() {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const location = useLocation();
  useClickRipple();
  // Fetch the main pages ahead of time once the app is idle (lib/preloadPages).
  useEffect(() => { preloadPages(); }, []);
  const { pathname } = location;
  const navigate = useNavigate();
  // A page that opens a project (e.g. the calendar) can pass where its back arrow should return to;
  // without one, the arrow goes back to the project list as before.
  const backTo = (location.state as { backTo?: { path: string; label: string } } | null)?.backTo;
  const backOverride = useHeaderBackOverride();
  // Drive opened from a project's "เอกสารโครงการ" button: the title gets the same ← as a project page, back to it (ผู้ใช้ 2569-12-08).
  const fromProjectId = (location.state as { fromProjectId?: string } | null)?.fromProjectId;

  useEffect(() => {
    const activeItem = NAV_ITEMS.find((item) => pathname === `/${item.id}`);
    document.title = activeItem ? `${activeItem.label} - SYNCZAG` : 'SYNCZAG';
  }, [pathname]);

  const activeId = NAV_ITEMS.find((item) => pathname === `/${item.id}`)?.id;

  const {
    projects,
    docCurrentFolderId,
    taskSelectedProjectId,
    setTaskSelectedProjectId,
    currentUser
  } = useAppData();
  // แถบเมนูล่างจอ (มือถือ): everyone who works on tasks — not the admin menus (ภาพรวมระบบ ฯลฯ), which stay in the drawer.
  // แถบล่างจอมือถือ: the tabs this account may open (Drive can be switched off per account).
  const tabBarIds = currentUser ? TAB_BAR_IDS.filter((id) => canAccessNavItem(currentUser, id)) : [];
  const hasTabBar = tabBarIds.includes('dashboard') && tabBarIds.includes('tasks') && tabBarIds.includes('calendar');

  // "employees" gets a different subtitle for a plain employee — they only ever reach the
  // read-only directory there (see EmployeesPage.tsx), not the create/manage flow this text
  // otherwise describes.
  const pageMeta = activeId === 'employees' && currentUser && !canManageEmployees(currentUser)
    ? { title: 'พนักงาน', subtitle: 'ดูรายชื่อพนักงานและโครงสร้างองค์กร' }
    : activeId === 'reports' && currentUser?.accountType !== 'executive'
    ? { title: 'รายงานของฉัน', subtitle: 'ผลงานของคุณ และภาพรวมฝ่ายแบบไม่ระบุชื่อ' }
    : activeId ? PAGE_META[activeId] : pathname.startsWith('/notifications') ? { title: 'การแจ้งเตือน', subtitle: 'ทุกการแจ้งเตือนของคุณ อ่านและติดตามได้ที่นี่' } : undefined;

  // On the Tasks page, once a project's detail view is open, the Header swaps to the project's
  // own title (with status pill + code as its subtitle) plus a back arrow to return to the list —
  // this stays visible even once ProjectDetail's own toolbar/tabs become sticky and scroll
  // underneath it, unlike the in-body copy that used to live down there.
  const selectedProject = activeId === 'tasks'
    ? projects.find((p) => p.id === taskSelectedProjectId)
    : undefined;
  const SelectedProjectStatusIcon = selectedProject ? STATUS_ICON[selectedProject.status] : undefined;

  // Breadcrumb navigation for Drive lives inside DocVault's card header bar so it isn't duplicated here.
  const headerSubtitle = undefined;

  // Project name + status + code moved up here from ProjectDetail's own page body — that way
  // they stay visible in the Header even after ProjectDetail's own toolbar/tabs become sticky
  // and scroll underneath it, instead of disappearing along with the rest of the page content.
  const backLabel = backOverride ? backOverride.label : backTo ? `กลับไป${backTo.label}` : 'กลับไปหน้ารายการโครงการ';
  const headerTitle = selectedProject ? (
    <span className="inline-flex items-center gap-3 min-w-0">
      <Tooltip content={backLabel}>
        <button
          type="button"
          onClick={() => {
            // One level at a time: a page inside the project (task detail) goes back to the project first.
            if (backOverride) { backOverride.onBack(); return; }
            setTaskSelectedProjectId(null);
            if (backTo) navigate(backTo.path);
          }}
          aria-label={backLabel}
          className="text-[#515151] hover:text-[#0066FF] cursor-pointer shrink-0"
        >
          <ArrowLeft size={28} />
        </button>
      </Tooltip>
      <span className="truncate">{selectedProject.title}</span>
    </span>
  ) : pathname === '/docs' && fromProjectId && projects.some((p) => p.id === fromProjectId) ? (
    <span className="inline-flex items-center gap-3 min-w-0">
      <Tooltip content={`กลับไปโครงการ ${projects.find((p) => p.id === fromProjectId)?.title ?? ''}`}>
        <button type="button" onClick={() => { setTaskSelectedProjectId(fromProjectId); navigate('/tasks'); }}
          aria-label="กลับไปโครงการ" className="text-[#515151] hover:text-[#0066FF] cursor-pointer shrink-0">
          <ArrowLeft size={28} />
        </button>
      </Tooltip>
      <span className="truncate">{pageMeta?.title ?? 'เอกสาร Drive'}</span>
    </span>
  ) : (pageMeta?.title ?? '');

  // Phones: the Header hides its title row (logo instead), so a page opened INSIDE a main menu page had no
  // way back (ผู้ใช้ 2569-12-09). Only those get "← กลับไป…", one level up to the page they came from:
  // a project → its list · a settings section / a Drive sub-folder (they set backOverride) → their list ·
  // Drive opened from a project → that project. Pages reached from the side menu get no ←.
  const docsProject = pathname === '/docs' && fromProjectId ? projects.find((p) => p.id === fromProjectId) : undefined;
  const mobileBackAction: { label: string; onBack: () => void } | null = selectedProject
    ? { label: backLabel, onBack: () => { if (backOverride) { backOverride.onBack(); return; } setTaskSelectedProjectId(null); if (backTo) navigate(backTo.path); } }
    : backOverride && !(docsProject && (!docCurrentFolderId || docCurrentFolderId === docsProject.docFolderId)) ? backOverride
    : docsProject ? { label: `กลับไปโครงการ ${docsProject.title}`, onBack: () => { setTaskSelectedProjectId(docsProject.id); navigate('/tasks'); } }
    : null;
  const mobileBack = mobileBackAction && (
    <button type="button" onClick={mobileBackAction.onBack}
      className="lg:hidden mb-3 max-w-full inline-flex items-center gap-2 text-[14px] font-semibold text-ink-2 hover:text-ink cursor-pointer">
      <ArrowLeft size={20} className="shrink-0" /> <span className="truncate">{mobileBackAction.label}</span>
    </button>
  );

  return (
    // reducedMotion="user": anyone whose OS asks for less motion gets fades only, app-wide.
    <MotionConfig reducedMotion="user">
    <div className="relative h-dvh overflow-hidden bg-canvas flex font-sans text-ink antialiased" id="main-app-container">
      {/* Soft colour field behind everything so the Liquid Glass sidebar has something to bend. */}
      <div className="app-orbs print:hidden" aria-hidden="true"><i /><i /><i /></div>
      {/* contents, not a plain div — Sidebar's <aside> has no height of its own, it relies on
          being a direct flex child of this row (h-dvh + default align-items:stretch) to fill the
          viewport; a plain wrapper div here breaks out of that flex context and collapses it to
          its content's natural height instead. `contents` keeps the child a real flex participant
          while still letting print:hidden hide it (and everything inside it) when printing. */}
      <div className="contents print:hidden">
        <Sidebar
          isMobileMenuOpen={isMobileMenuOpen}
          onCloseMobileMenu={() => setIsMobileMenuOpen(false)}
        />
      </div>

      {/* Header + Scrollable Main Area column */}
      <div className="relative z-[1] flex flex-col flex-1 overflow-hidden">
        <div className="contents print:hidden">
          <Header
            title={headerTitle}
            subtitle={headerSubtitle}
            isMobileMenuOpen={isMobileMenuOpen}
            onToggleMobileMenu={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            hasTabBar={hasTabBar}
          />
        </div>

        <main className={`flex-1 overflow-y-auto bg-transparent print:overflow-visible print:p-0 p-4 sm:p-6 lg:px-8 lg:pt-3.75 lg:pb-4 ${hasTabBar ? 'max-md:pb-[calc(124px+env(safe-area-inset-bottom))]' : ''}`}>
          {/* Keyed by route so moving to another page clears a crash on the previous one; Suspense
              covers the lazily-loaded page chunks (see App.tsx). */}
          {/* The inbox and its reading page share one key, so moving between them doesn't re-run the
              page fade (it flashed); they slide sideways instead (NotificationsInbox.tsx). */}
          {mobileBack}
          <AnnouncementBar />
          <ErrorBoundary key={pathname.startsWith('/notifications') ? '/notifications' : pathname}>
            <Suspense fallback={<div role="status" aria-label="กำลังโหลด" className="flex items-center justify-center min-h-[40vh] text-sm text-[#6F6F6F]">กำลังโหลด…</div>}>
              {/* Each page fades in as it opens (keyed by route via the ErrorBoundary above). */}
              {(location.state as { dir?: string } | null)?.dir === 'back' ? <PageEnter direction="back"><Outlet /></PageEnter> : <div className="sz-page"><Outlet /></div>}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {hasTabBar && <MobileTabBar ids={tabBarIds} />}
      <TaskPopup />
      <StandaloneTaskHost />
      <RoutineHost />
      <NotificationToast />
      <AppErrorToast />
    </div>
    </MotionConfig>
  );
}
