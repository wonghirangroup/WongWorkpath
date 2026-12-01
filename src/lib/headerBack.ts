import { useSyncExternalStore } from 'react';

// Lets a page deeper than the route (e.g. a task's "รายละเอียดงาน" inside a project) take over the
// Header's back arrow, so there's ONE back arrow that steps back one level at a time instead of a
// second breadcrumb arrow under the title. The page sets it while it's showing and clears it on the
// way out; AppLayout reads it and falls back to its normal behaviour when nothing is set.

export type HeaderBackOverride = { label: string; onBack: () => void } | null;

let current: HeaderBackOverride = null;
const listeners = new Set<() => void>();

export function setHeaderBackOverride(next: HeaderBackOverride) {
  current = next;
  listeners.forEach((l) => l());
}

export function useHeaderBackOverride(): HeaderBackOverride {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => current,
  );
}
