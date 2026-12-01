import MyHome from '../components/MyHome';

// "หน้าของฉัน" (route /dashboard) — the personal home page. It reads everything it needs from
// useAppData() itself.
export default function DashboardPage() {
  return <MyHome />;
}
