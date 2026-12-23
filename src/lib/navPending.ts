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

// Each menu's own red count (only menus this account sees) — for the phone's bottom bar (MobileTabBar).
let badges: Record<string, number> = {};
const badgeSubs = new Set<() => void>();
export function setNavBadges(next: Record<string, number>) {
  const same = Object.keys(next).length === Object.keys(badges).length && Object.keys(next).every((k) => next[k] === badges[k]);
  if (same) return;
  badges = next;
  badgeSubs.forEach((f) => f());
}
export function useNavBadges() {
  return useSyncExternalStore((f) => { badgeSubs.add(f); return () => { badgeSubs.delete(f); }; }, () => badges);
}
