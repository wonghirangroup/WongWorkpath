import { useEffect, useSyncExternalStore } from 'react';
import { Company, fetchCompanies } from './api';

// บริษัท (sql/066): one shared copy of the company list for every tag / picker on the page.
// Loaded on first use; reloadCompanies() after an add / rename / delete.
let list: Company[] = [];
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function reloadCompanies(): Promise<void> {
  loading = fetchCompanies().then((c) => { list = c; emit(); }).catch(() => { loading = null; });
  return loading;
}

export function useCompanies(): Company[] {
  useEffect(() => { if (!loading) reloadCompanies(); }, []);
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => list, () => list);
}
