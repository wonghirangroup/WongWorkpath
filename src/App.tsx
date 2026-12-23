import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppDataProvider, useAppData } from './context/AppDataContext';
import { ConfirmProvider } from './context/ConfirmContext';
import VersionWatcher from './components/layout/VersionWatcher';
import { ImageViewerHost } from './components/ui/ImageViewer';
import { canAccessNavItem } from './lib/permissions';
import { Employee } from './types';
import AppLayout from './components/layout/AppLayout';

// Where an account lands after login, and where every guard/catch-all route below falls back to.
// Normally "/dashboard" (see its own route's comment), but admin/superadmin can't reach it at all
// (2569-10-01: back-office-only roles, see isNavAllowedByRole) — their home is "/employees" instead,
// the one page they can always reach, so routing them to "/dashboard" would just bounce them again.
function homeRouteFor(currentUser: Pick<Employee, 'accountType'> | null): string {
  if (currentUser?.accountType === 'admin' || currentUser?.accountType === 'superadmin') return '/admin';
  return '/dashboard';
}

// Each page is its own chunk, fetched the first time it's opened — the login screen and the first
// page after it no longer have to download the Gantt, Drive, vault and every other module up front.
// (AppLayout wraps the routed page in a Suspense boundary for the brief loading state.)
// The login page only downloads for someone who isn't signed in yet (2569-12-03).
const LoginPage = lazy(() => import('./pages/LoginPage'));
// Opened from the LINE OA rich menu (LIFF) — signs in with LINE, then goes to ?to=.
const LiffPage = lazy(() => import('./pages/LiffPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const TasksPage = lazy(() => import('./pages/TasksPage'));
const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const DocsPage = lazy(() => import('./pages/DocsPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const EmployeesPage = lazy(() => import('./pages/EmployeesPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const NotificationsPage = lazy(() => import('./components/NotificationsInbox'));
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage'));
const AssignPage = lazy(() => import('./pages/AssignPage'));
const FlowsPage = lazy(() => import('./pages/FlowsPage'));
const TrashPage = lazy(() => import('./pages/TrashPage'));
const DelegatedPage = lazy(() => import('./pages/DelegatedPage'));
const CompaniesPage = lazy(() => import('./pages/CompaniesPage'));
const InboxPage = lazy(() => import('./pages/InboxPage'));

function ProtectedLayoutRoute() {
  const { currentUser } = useAppData();
  if (!currentUser) return <Navigate to="/login" replace />;
  return <AppLayout />;
}

// Blocks direct URL navigation to a page this account's role/menu-restrictions don't allow — the
// Sidebar already hides the nav link, but that alone wouldn't stop someone typing the URL in by
// hand. Shares the exact same `canAccessNavItem` check the Sidebar uses, so a page is reachable
// if and only if its nav link is actually visible.
function NavGuardRoute({ navId, children }: { navId: string; children: React.ReactNode }) {
  const { currentUser } = useAppData();
  if (!currentUser || !canAccessNavItem(currentUser, navId)) return <Navigate to={homeRouteFor(currentUser)} replace />;
  return <>{children}</>;
}

function AppRoutes() {
  const { isRestoringSession, currentUser } = useAppData();

  if (isRestoringSession) {
    return <div className="min-h-dvh bg-[#FCFAF8]" />;
  }

  return (
    <Routes>
      <Route path="/liff" element={<Suspense fallback={null}><LiffPage /></Suspense>} />
      <Route path="/login" element={currentUser ? <Navigate to={homeRouteFor(currentUser)} replace /> : <Suspense fallback={null}><LoginPage /></Suspense>} />

      <Route element={<ProtectedLayoutRoute />}>
        {/* dashboard is everyone's fallback EXCEPT admin/superadmin (see homeRouteFor) — guarded
            like every other module now so a direct URL visit can't bypass the sidebar hiding it. */}
        <Route path="/dashboard" element={<NavGuardRoute navId="dashboard"><DashboardPage /></NavGuardRoute>} />
        <Route path="/tasks" element={<NavGuardRoute navId="tasks"><TasksPage /></NavGuardRoute>} />
        {/* "งานของฉัน" moved into จัดการงานและโครงการ as a tab — old links (bookmarks, notifications) land there. */}
        <Route path="/gantt" element={<Navigate to="/tasks?tab=my_tasks" replace />} />
        <Route path="/calendar" element={<NavGuardRoute navId="calendar"><CalendarPage /></NavGuardRoute>} />
        <Route path="/docs" element={<NavGuardRoute navId="docs"><DocsPage /></NavGuardRoute>} />
        <Route path="/reports" element={<NavGuardRoute navId="reports"><ReportsPage /></NavGuardRoute>} />
        {/* Executive-only (redesign 2569-11-24) — isNavAllowedByRole blocks everyone else. */}
        <Route path="/approvals" element={<NavGuardRoute navId="approvals"><ApprovalsPage /></NavGuardRoute>} />
        <Route path="/assign" element={<NavGuardRoute navId="assign"><AssignPage /></NavGuardRoute>} />
        <Route path="/flows" element={<NavGuardRoute navId="flows"><FlowsPage /></NavGuardRoute>} />
        <Route path="/delegated" element={currentUser?.accountType === 'executive' ? <Navigate to={`/assign${window.location.search}`} replace /> : <NavGuardRoute navId="delegated"><DelegatedPage /></NavGuardRoute>} />
        <Route path="/trash" element={<NavGuardRoute navId="trash"><TrashPage /></NavGuardRoute>} />
        <Route path="/companies" element={<NavGuardRoute navId="companies"><CompaniesPage /></NavGuardRoute>} />
        <Route path="/vault" element={<Navigate to="/dashboard" replace />} />
        <Route path="/employees" element={<NavGuardRoute navId="employees"><EmployeesPage section="employees" /></NavGuardRoute>} />
        <Route path="/admin" element={<NavGuardRoute navId="admin"><EmployeesPage section="overview" /></NavGuardRoute>} />
        <Route path="/org" element={<NavGuardRoute navId="org"><EmployeesPage section="org" /></NavGuardRoute>} />
        <Route path="/logs" element={<NavGuardRoute navId="logs"><EmployeesPage section="logs" /></NavGuardRoute>} />
        <Route path="/inbox" element={<NavGuardRoute navId="inbox"><InboxPage /></NavGuardRoute>} />
        {/* settings is open to everyone and never restrictable per-account — it's where each
            person manages their own account, so blocking it would just strand them. */}
        <Route path="/settings" element={<SettingsPage />} />
        {/* การแจ้งเตือน — everyone's own inbox, like settings never restricted. */}
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/notifications/:id" element={<NotificationsPage />} />
      </Route>

      <Route path="/" element={<Navigate to={homeRouteFor(currentUser)} replace />} />
      <Route path="*" element={<Navigate to={homeRouteFor(currentUser)} replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AppDataProvider>
      <ConfirmProvider>
        <AppRoutes />
        <VersionWatcher />
        <ImageViewerHost />
      </ConfirmProvider>
    </AppDataProvider>
  );
}
