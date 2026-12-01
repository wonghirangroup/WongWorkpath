import type { Employee } from '../types';
import type { OrgDivisionData } from '../data/orgStructure';

// หัวหน้าฝ่าย (2569-11-30): set by admin in โครงสร้างองค์กร → หัวหน้าฝ่าย. Work for a ฝ่าย (มอบให้หัวหน้าฝ่าย)
// can go to the head or the deputy — the executive picks (2569-12-01: no leave tracking, the user cut it).
// When neither is set yet, fall back to someone in the ฝ่าย whose position says "หัวหน้า" (the old guess).

export type DivisionContact = { person: Employee; via: 'head' | 'deputy' | 'guess' };

export function divisionContacts(division: string, orgDivisions: OrgDivisionData[], employees: Employee[], except?: string): DivisionContact[] {
  const d = orgDivisions.find((x) => x.name === division);
  const usable = (id?: string) => (id ? employees.find((e) => e.id === id && e.id !== except && e.isActive !== false) : undefined);
  const head = usable(d?.headEmployeeId);
  const deputy = usable(d?.deputyEmployeeId);
  const set: DivisionContact[] = [];
  if (head) set.push({ person: head, via: 'head' });
  if (deputy) set.push({ person: deputy, via: 'deputy' });
  if (set.length || d?.headEmployeeId || d?.deputyEmployeeId) return set;
  const guess = employees.find((e) => (e.division || e.department) === division && /หัวหน้า/.test(e.role || '') && e.id !== except && e.accountType !== 'executive' && e.isActive !== false);
  return guess ? [{ person: guess, via: 'guess' }] : [];
}

/** The default person for a ฝ่าย — its head (or the deputy when there's no usable head). */
export function resolveDivisionHead(division: string, orgDivisions: OrgDivisionData[], employees: Employee[], except?: string): DivisionContact | undefined {
  return divisionContacts(division, orgDivisions, employees, except)[0];
}
