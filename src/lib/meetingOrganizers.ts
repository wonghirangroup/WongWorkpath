import type { Meeting } from '../types';

// ผู้นัดประชุมหลายคน (ผู้ใช้ 29 ธ.ค., sql/082): the main organizer + co-organizers all have the same rights.
export function meetingOrganizerIds(m: Pick<Meeting, 'createdBy' | 'coOrganizerIds'>): string[] {
  return [...new Set([m.createdBy, ...(m.coOrganizerIds ?? [])].filter((x): x is string => !!x))];
}
export function isMeetingOrganizer(m: Pick<Meeting, 'createdBy' | 'coOrganizerIds'>, id: string | undefined): boolean {
  return !!id && meetingOrganizerIds(m).includes(id);
}
