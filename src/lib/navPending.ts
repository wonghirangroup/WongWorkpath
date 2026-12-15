import { useSyncExternalStore } from 'react';

// Total of the sidebar's red counts, shared with the Header so the phone menu button (☰) can show a red dot
// while the drawer is closed (ผู้ใช้ 2569-12-15). The Sidebar is the only writer.
let total = 0;
const subs = new Set<() => void>();
export function setNavPendingTotal(n: number) {
  if (n === total) return;
  total = n;
  subs.forEach((f) => f());
}
export function useNavPendingTotal() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => total);
}
