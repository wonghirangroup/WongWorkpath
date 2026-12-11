import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { fetchHolidays, HolidayState } from './api';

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
