import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { fetchHolidays, HolidayState } from './api';
import type { OffDaysFor } from './workDuration';

// วันหยุด (sql/074): one shared copy for the calendar, the routine form and the holiday panel. reloadHolidays() after
// a change. Two layers: divisionId null = ทั้งบริษัท, else that ฝ่าย only — a person's days off = company + their ฝ่าย.
const EMPTY: HolidayState = { holidays: [], divisions: [], myDivisionId: null, canEditCompany: false, editableDivisionIds: [] };
let state: HolidayState = EMPTY;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function reloadHolidays(): Promise<void> {
  // Guard the shape — an older backend (no /holidays yet) or a proxy page must not crash the calendar.
  loading = fetchHolidays().then((s) => {
    state = {
      holidays: Array.isArray(s?.holidays) ? s.holidays.map((h) => ({ ...h, divisionId: h.divisionId || null })) : [],
      divisions: Array.isArray(s?.divisions) ? s.divisions : [],
      myDivisionId: typeof s?.myDivisionId === 'string' ? s.myDivisionId : null,
      canEditCompany: s?.canEditCompany === true,
      editableDivisionIds: Array.isArray(s?.editableDivisionIds) ? s.editableDivisionIds : [],
    };
    listeners.forEach((l) => l());
  }).catch(() => { loading = null; });
  return loading;
}

export function useHolidaysState(): HolidayState {
  useEffect(() => { if (!loading) reloadHolidays(); }, []);
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => state, () => state);
}

/** My days off: the company list + my own ฝ่าย's. */
export function useHolidays() {
  const s = useHolidaysState();
  const holidays = useMemo(() => s.holidays.filter((h) => !h.divisionId || h.divisionId === s.myDivisionId), [s.holidays, s.myDivisionId]);
  return { holidays, holidaySet: useMemo(() => new Set(holidays.map((h) => h.date)), [holidays]) };
}

/**
 * ระยะเวลาการทำงาน: each doer's days off = company holidays + their own ฝ่าย's (employee.division is the ฝ่าย name).
 * Several doers in different ฝ่าย → a ฝ่าย day counts as off only when it is off for all of them.
 */
export function useOffDaysFor(employees: { id: string; division?: string | null }[]): OffDaysFor {
  const s = useHolidaysState();
  return useMemo(() => {
    const company = new Set<string>();
    const byDiv = new Map<string, Set<string>>();
    for (const h of s.holidays) {
      if (!h.divisionId) { company.add(h.date); continue; }
      const set = byDiv.get(h.divisionId) ?? new Set<string>(); set.add(h.date); byDiv.set(h.divisionId, set);
    }
    const divIdByName = new Map(s.divisions.map((d) => [d.name, d.id]));
    const divOf = new Map(employees.map((e) => [e.id, e.division ? divIdByName.get(e.division) : undefined]));
    const cache = new Map<string, Set<string>>();
    return (doers: string[]) => {
      if (company.size === 0 && byDiv.size === 0) return undefined;
      const key = doers.join(',');
      const hit = cache.get(key); if (hit) return hit;
      const sets = doers.map((id) => byDiv.get(divOf.get(id) ?? '') ?? new Set<string>());
      const out = new Set(company);
      if (sets.length) for (const d of sets[0]) if (sets.every((x) => x.has(d))) out.add(d);
      cache.set(key, out);
      return out;
    };
  }, [s.holidays, s.divisions, employees]);
}
