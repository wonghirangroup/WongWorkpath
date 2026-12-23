// ลื่นขึ้นบนมือถือ (ผู้ใช้ 23 ธ.ค. 2569: ยังรู้สึกหน่วงนิดๆ): every page is its own file, fetched the first time you
// open it — on a phone network the first tap on งาน/ปฏิทิน/Drive waited for ~250 KB. Once the app is up and the
// device is idle, fetch the main pages quietly one by one so a tap shows the page at once. Same import() paths as
// App.tsx, so Vite hands back the very same chunks. Skipped when the phone asks to save data.
const PAGES: (() => Promise<unknown>)[] = [
  () => import('../pages/TasksPage'),
  () => import('../pages/CalendarPage'),
  () => import('../pages/DocsPage'),
  () => import('../pages/SettingsPage'),
  () => import('../components/NotificationsInbox'),
  () => import('../pages/DelegatedPage'),
  () => import('../pages/ReportsPage'),
  () => import('../pages/EmployeesPage'),
];

let started = false;
export function preloadPages() {
  if (started) return;
  started = true;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return;
  const idle = (fn: () => void) => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(fn, { timeout: 4000 });
    else setTimeout(fn, 600);
  };
  let i = 0;
  const next = () => {
    const load = PAGES[i++];
    if (!load) return;
    load().catch(() => { /* offline or a new version — it will load on tap as before */ }).finally(() => idle(next));
  };
  window.setTimeout(() => idle(next), 1500);
}
