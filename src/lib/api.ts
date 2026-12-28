import { Employee, CredentialItem, Meeting, Notification, NotificationCategory, LinkedDoc, AuditLog, TaskComment, TaskUpdate, TaskNews } from '../types';
import type { ProjectRow, ProjectTaskItem, CustomProjectStatus, CustomProjectType } from '../components/projectBoard/types';
import type { OrgDivisionData } from '../data/orgStructure';
import type { ReminderEntityType } from './deadlineReminders';

// Vite only exposes env vars prefixed VITE_ to client code — set in .env,
// separate from the server-only DB_* vars that server/db.ts reads.
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:4000';

export class ApiError extends Error {
  status: number;
  /** The rest of the error body, when the server sent more than a message (e.g. move_to_project's duplicate). */
  data?: Record<string, unknown>;

  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

// --- Session token -------------------------------------------------------------------------
// /api/auth/login hands back a signed token; every other endpoint requires it as a Bearer header.
// It lives in localStorage (the API is on a different site from the page, so a cookie wouldn't be
// sent reliably) and is dropped the moment the server says it's no longer valid.
const AUTH_TOKEN_KEY = 'wongworkpath_auth_token';

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string): void {
  try {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
  } catch {
    /* storage blocked — the session simply won't survive a reload */
  }
}

export function clearAuthToken(): void {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    /* nothing to clear */
  }
}

// AppDataContext registers this so an expired/revoked session drops the user back to the login page
// from anywhere, instead of every screen showing its own confusing "failed to load" error.
let onSessionExpired: (() => void) | null = null;
export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

// Drop-in replacement for fetch() that attaches the session token and reacts to a 401.
// ลื่นขึ้นบนมือถือ (ผู้ใช้ 23 ธ.ค. 2569: Android หน่วงเป็นช่วงๆ): the app re-pulls every list every 15 s, and the lists
// carry Drive files and profile pictures (several MB). GETs now revalidate with the ETag Express already sends —
// "nothing changed" comes back as a tiny 304 and we hand out the SAME parsed object as last time, so nothing is
// downloaded, parsed or compared again (AppDataContext's `same` short-circuits on identity).
const etagCache = new Map<string, { etag: string; data: unknown }>();
const ETAG_CACHE_MAX = 60;
function rememberJson(url: string, etag: string, res: Response): Response {
  const read = res.json.bind(res);
  let parsed: Promise<unknown> | null = null;
  res.json = () => (parsed ??= read().then((data) => {
    etagCache.delete(url);
    etagCache.set(url, { etag, data });
    if (etagCache.size > ETAG_CACHE_MAX) etagCache.delete(etagCache.keys().next().value as string);
    return data;
  }));
  return res;
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const isGet = !init.method || init.method.toUpperCase() === 'GET';
  const cached = isGet ? etagCache.get(input) : undefined;
  if (cached) headers.set('If-None-Match', cached.etag);
  const res = await fetch(input, { ...init, headers });
  if (res.status === 401 && token) {
    clearAuthToken();
    onSessionExpired?.();
  }
  if (!isGet) return res;
  if (res.status === 304 && cached) {
    const same = new Response(null, { status: 200 });
    same.json = async () => cached.data;
    return same;
  }
  const etag = res.ok ? res.headers.get('ETag') : null;
  if (etag && (res.headers.get('Content-Type') ?? '').includes('json')) return rememberJson(input, etag, res);
  return res;
}

export interface LoginResult {
  id: number;
  username: string;
  employeeId: string;
  token: string;
  employee: Employee;
}

export async function loginRequest(username: string, password: string): Promise<LoginResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'เข้าสู่ระบบไม่สำเร็จ', res.status);
  }
  // A server that doesn't hand back a token + employee is an older build still mid-deploy — say so
  // instead of storing "undefined" and crashing on the missing employee.
  if (typeof data.token !== 'string' || !data.employee) {
    throw new ApiError('ระบบกำลังอัปเดต กรุณารอสักครู่แล้วลองเข้าสู่ระบบอีกครั้ง', 503);
  }
  setAuthToken(data.token);
  return data as LoginResult;
}

// Validates the stored token and returns the employee it belongs to — used to restore a session
// after a page reload. Throws ApiError with status 401 when the token is missing/expired.
export async function fetchCurrentUser(): Promise<Employee> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/auth/me`);
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'เข้าสู่ระบบไม่สำเร็จ', res.status);
  return data as Employee;
}

async function postAuthAction<T extends { message: string }>(path: string, body: Record<string, string>, fallbackMessage: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/auth/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? fallbackMessage, res.status);
  }
  return data as T;
}

export async function requestPasswordResetOtp(email: string): Promise<string> {
  return (await postAuthAction('forgot-password', { email }, 'ส่งรหัส OTP ไม่สำเร็จ')).message;
}

// Returns the resetToken to hand to resetPasswordWithOtp — proof that this browser entered the OTP.
export async function verifyPasswordResetOtp(email: string, otp: string): Promise<string> {
  const data = await postAuthAction<{ message: string; resetToken: string }>('verify-otp', { email, otp }, 'ยืนยันรหัส OTP ไม่สำเร็จ');
  return data.resetToken;
}

export async function resetPasswordWithOtp(email: string, newPassword: string, resetToken: string): Promise<string> {
  return (await postAuthAction('reset-password', { email, newPassword, resetToken }, 'เปลี่ยนรหัสผ่านไม่สำเร็จ')).message;
}

export async function fetchEmployees(): Promise<Employee[]> {
  const res = await authFetch(`${API_BASE_URL}/api/employees`);
  if (!res.ok) throw new Error(`Failed to fetch employees: ${res.status}`);
  return res.json();
}

export async function createEmployee(employee: Employee & { password: string }): Promise<Employee> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/employees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(employee),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'สร้างบัญชีพนักงานไม่สำเร็จ', res.status);
  }
  return data as Employee;
}

// The server takes the acting employee from the session token, not from actorEmployeeId (it
// overwrites whatever is sent) — the argument is kept only so existing call sites stay unchanged.
export async function updateEmployeeRemote(
  id: string,
  updates: Partial<Pick<Employee, 'name' | 'nickname' | 'email' | 'role' | 'avatar' | 'department' | 'division' | 'username' | 'accountType' | 'restrictedMenuIds' | 'phone' | 'address' | 'mutedNotificationCategories'>> & { password?: string },
  actorEmployeeId?: string
): Promise<void> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/employees/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...updates, actorEmployeeId }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'บันทึกข้อมูลไม่สำเร็จ', res.status);
  }
}

// Settings → เปลี่ยนรหัสผ่าน — limited to once per day server-side; a 429 surfaces its message as
// an ApiError so the page can show it inline.
export async function changeSelfPassword(id: string, password: string): Promise<void> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/employees/${encodeURIComponent(id)}/password`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorEmployeeId: id, password }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.message ?? 'เปลี่ยนรหัสผ่านไม่สำเร็จ', res.status);
  }
}

export async function deleteEmployeeRemote(id: string, actorEmployeeId?: string): Promise<void> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/employees/${encodeURIComponent(id)}?actorEmployeeId=${encodeURIComponent(actorEmployeeId ?? '')}`, { method: 'DELETE' });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.message ?? 'ลบบัญชีไม่สำเร็จ', res.status);
  }
}

// Server-side pre-filters to only what actorEmployeeId is allowed to see (personal by creator id,
// team by department, project by project membership — ผู้บริหาร sees every team/project row) —
// mirrors fetchDocuments' own actor-scoped shape. No actorEmployeeId means nobody's logged in yet.
export async function fetchCredentials(actorEmployeeId: string): Promise<CredentialItem[]> {
  const res = await authFetch(`${API_BASE_URL}/api/credentials?actorEmployeeId=${encodeURIComponent(actorEmployeeId)}`);
  if (!res.ok) throw new Error(`Failed to fetch credentials: ${res.status}`);
  return res.json();
}

export async function createCredential(item: CredentialItem): Promise<void> {
  const res = await authFetch(`${API_BASE_URL}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(item),
  });
  if (!res.ok) throw new Error(`Failed to create credential: ${res.status}`);
}

export async function updateCredentialRemote(id: string, item: CredentialItem): Promise<void> {
  const res = await authFetch(`${API_BASE_URL}/api/credentials/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(item),
  });
  if (!res.ok) throw new Error(`Failed to update credential: ${res.status}`);
}

export async function deleteCredentialRemote(id: string): Promise<void> {
  const res = await authFetch(`${API_BASE_URL}/api/credentials/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Failed to delete credential: ${res.status}`);
}

export async function fetchProjects(): Promise<ProjectRow[]> {
  const res = await authFetch(`${API_BASE_URL}/api/projects`);
  if (!res.ok) throw new Error(`Failed to fetch projects: ${res.status}`);
  return res.json();
}

export type CreateProjectPayload = Partial<
  Pick<ProjectRow, 'id' | 'title' | 'description' | 'department' | 'type' | 'abbreviation' | 'priority' | 'budget' | 'ownerEmployeeIds' | 'memberEmployeeIds' | 'memberDuties' | 'docFolderId' | 'progress' | 'status' | 'parentProjectId' | 'templateId' | 'companyIds'>
> & {
  title: string;
  startDate?: string | null;
  endDate?: string | null;
  createdBy?: string | null;
  // Name of a Drive folder to create for the project. The server creates it in the same transaction as
  // the project, so a failed save never leaves a folder behind.
  createFolderName?: string;
};

// The created project, plus the Drive folder made with it (when createFolderName was sent).
export async function createProject(payload: CreateProjectPayload): Promise<{ project: ProjectRow; folder?: LinkedDoc }> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'สร้างโครงการไม่สำเร็จ', res.status);
  }
  const { createdFolder, ...project } = data as ProjectRow & { createdFolder?: LinkedDoc };
  return { project: project as ProjectRow, folder: createdFolder };
}

// actorEmployeeId lets the server's ownership gate tell "an owner editing" apart from "someone
// else editing" once the project has ≥1 owner — see server/routes/projects.ts. A 409 here means
// the caller isn't an owner and must go through createChangeRequest instead.
export async function updateProjectRemote(id: string, updates: Partial<ProjectRow>, actorEmployeeId: string): Promise<ProjectRow> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/projects/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...updates, actorEmployeeId }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'บันทึกข้อมูลโครงการไม่สำเร็จ', res.status);
  }
  return data as ProjectRow;
}

export async function deleteProjectRemote(id: string, actorEmployeeId: string): Promise<void> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/projects/${encodeURIComponent(id)}?actorEmployeeId=${encodeURIComponent(actorEmployeeId)}`, { method: 'DELETE' });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.message ?? 'ลบโครงการไม่สำเร็จ', res.status);
  }
}

export async function fetchProjectCustomStatuses(): Promise<CustomProjectStatus[]> {
  const res = await authFetch(`${API_BASE_URL}/api/project-custom-statuses`);
  if (!res.ok) throw new Error(`Failed to fetch project custom statuses: ${res.status}`);
  return res.json();
}

export async function createProjectCustomStatus(label: string, createdBy?: string | null): Promise<CustomProjectStatus> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-custom-statuses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label, createdBy }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'สร้างสถานะไม่สำเร็จ', res.status);
  }
  return data as CustomProjectStatus;
}

export async function deleteProjectCustomStatusRemote(id: string): Promise<void> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-custom-statuses/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.message ?? 'ลบสถานะไม่สำเร็จ', res.status);
  }
}

export async function fetchProjectCustomTypes(): Promise<CustomProjectType[]> {
  const res = await authFetch(`${API_BASE_URL}/api/project-custom-types`);
  if (!res.ok) throw new Error(`Failed to fetch project custom types: ${res.status}`);
  return res.json();
}

// `abbreviation` becomes the created type's `id` — see server/routes/project-custom-types.ts.
export async function createProjectCustomType(label: string, abbreviation: string, createdBy?: string | null): Promise<CustomProjectType> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-custom-types`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label, abbreviation, createdBy }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'สร้างประเภทโครงการไม่สำเร็จ', res.status);
  }
  return data as CustomProjectType;
}

export async function deleteProjectCustomTypeRemote(id: string): Promise<void> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-custom-types/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.message ?? 'ลบประเภทโครงการไม่สำเร็จ', res.status);
  }
}

export async function fetchMeetings(): Promise<Meeting[]> {
  const res = await authFetch(`${API_BASE_URL}/api/meetings`);
  if (!res.ok) throw new Error(`Failed to fetch meetings: ${res.status}`);
  return res.json();
}

// A recurring meeting (sql/073) answers with every meeting of its series; an edit that touched other meetings of a
// series answers with all of them plus the series ids whose old rows the client should drop.
export type MeetingSaveResult = Meeting & { seriesMeetings?: Meeting[]; replacedSeriesIds?: string[] };
export type MeetingUpdate = Partial<Omit<Meeting, 'recurrence'>> & { scope?: 'this' | 'following'; recurrence?: Meeting['recurrence'] | null };

export async function createMeeting(meeting: Omit<Meeting, 'id'>): Promise<MeetingSaveResult> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/meetings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(meeting),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'นัดประชุมไม่สำเร็จ', res.status);
  }
  return data as MeetingSaveResult;
}

export async function updateMeetingRemote(id: string, updates: MeetingUpdate): Promise<MeetingSaveResult> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/meetings/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'บันทึกข้อมูลการประชุมไม่สำเร็จ', res.status);
  }
  return data as MeetingSaveResult;
}

// บันทึกการประชุม (sql/061)
async function meetingNotesCall(path: string, init: RequestInit, fallback: string): Promise<Meeting & { sentTo?: number }> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/meetings/${path}`, { ...init, headers: { 'Content-Type': 'application/json' } });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? fallback, res.status);
  return data;
}
export const fetchMeetingById = (id: string) =>
  meetingNotesCall(`${encodeURIComponent(id)}`, {}, 'โหลดข้อมูลการประชุมไม่สำเร็จ');
export const saveMeetingNotesRemote = (id: string, notes: { notes: string; links: { label: string; url: string }[]; fileIds: string[] }) =>
  meetingNotesCall(`${encodeURIComponent(id)}/notes`, { method: 'PUT', body: JSON.stringify(notes) }, 'บันทึกการประชุมไม่สำเร็จ');
export const sendMeetingNotesRemote = (id: string, notifyEmployeeIds?: string[]) =>
  meetingNotesCall(
    `${encodeURIComponent(id)}/notes/send`,
    { method: 'POST', ...(notifyEmployeeIds ? { body: JSON.stringify({ notifyEmployeeIds }) } : {}) },
    'ส่งบันทึกไม่สำเร็จ',
  );

// บันทึกการประชุมแบบแยกตามผู้เขียน (sql/077)
export interface MeetingNoteEntry {
  id: string;
  meetingId: string;
  authorEmployeeId: string;
  body?: string;
  links: { label: string; url: string }[];
  fileIds: string[];
  createdAt: string;
  updatedAt: string;
  /** who has opened the meeting since this note was there (not the author) — sql/081 */
  seenBy?: { id: string; at: string }[];
}

/** Opening a meeting = I've seen every note in it (ผู้ใช้ 28 ธ.ค.). Best effort. */
export async function markMeetingNotesSeen(meetingId: string): Promise<{ id: string; at: string }[]> {
  try {
    const res = await authFetch(`${API_BASE_URL}/api/meetings/${encodeURIComponent(meetingId)}/note-entries/seen`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    return res.ok && Array.isArray(data.legacySeenBy) ? data.legacySeenBy : [];
  } catch { return []; }
}

export async function fetchMeetingNoteEntries(meetingId: string): Promise<MeetingNoteEntry[]> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/meetings/${encodeURIComponent(meetingId)}/note-entries`);
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'โหลดบันทึกการประชุมไม่สำเร็จ', res.status);
  return data as MeetingNoteEntry[];
}

export async function createMeetingNoteEntry(
  meetingId: string,
  payload: { body?: string; links: { label: string; url: string }[]; fileIds: string[]; notify?: boolean; notifyEmployeeIds?: string[] },
): Promise<{ entry: MeetingNoteEntry; sentTo: number }> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/meetings/${encodeURIComponent(meetingId)}/note-entries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'เพิ่มบันทึกการประชุมไม่สำเร็จ', res.status);
  return data as { entry: MeetingNoteEntry; sentTo: number };
}

export async function updateMeetingNoteEntry(
  meetingId: string,
  entryId: string,
  payload: { body?: string; links: { label: string; url: string }[]; fileIds: string[] },
): Promise<{ entry: MeetingNoteEntry }> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/meetings/${encodeURIComponent(meetingId)}/note-entries/${encodeURIComponent(entryId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'แก้ไขบันทึกการประชุมไม่สำเร็จ', res.status);
  return data as { entry: MeetingNoteEntry };
}

export async function deleteMeetingNoteEntry(
  meetingId: string,
  entryId: string,
): Promise<{ deleted: string }> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/meetings/${encodeURIComponent(meetingId)}/note-entries/${encodeURIComponent(entryId)}`, {
      method: 'DELETE',
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'ลบบันทึกการประชุมไม่สำเร็จ', res.status);
  return data as { deleted: string };
}

export async function fetchProjectTasks(): Promise<ProjectTaskItem[]> {
  const res = await authFetch(`${API_BASE_URL}/api/project-tasks`);
  if (!res.ok) throw new Error(`Failed to fetch project tasks: ${res.status}`);
  return res.json();
}

export async function createProjectTask(task: Omit<ProjectTaskItem, 'id'>): Promise<ProjectTaskItem> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(task),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'เพิ่มงานไม่สำเร็จ', res.status);
  }
  return data as ProjectTaskItem;
}

// actorEmployeeId lets the server's ownership gate tell "an assignee editing" apart from "someone
// else editing" once the task has ≥1 assignee — see server/routes/project-tasks.ts. A 409 here
// means the caller isn't an assignee and must go through createChangeRequest instead.
export async function updateProjectTaskRemote(id: string, updates: Partial<ProjectTaskItem>, actorEmployeeId: string): Promise<ProjectTaskItem> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-tasks/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...updates, actorEmployeeId }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'บันทึกข้อมูลงานไม่สำเร็จ', res.status);
  }
  return data as ProjectTaskItem;
}

export async function deleteProjectTaskRemote(id: string, actorEmployeeId: string): Promise<void> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-tasks/${encodeURIComponent(id)}?actorEmployeeId=${encodeURIComponent(actorEmployeeId)}`, { method: 'DELETE' });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.message ?? 'ลบงานไม่สำเร็จ', res.status);
  }
}

// Fetched per-task on demand (TaskDetailModal, when it opens) rather than preloaded into
// AppDataContext — a comment thread is naturally scoped to whichever one task is open, not
// something every screen needs all of at once (see TaskComment's own note in types.ts).
/** peek = load without marking the thread read (preloading on hover, before the task is really opened). */
export async function fetchTaskComments(taskId: string, peek = false): Promise<TaskComment[]> {
  const res = await authFetch(`${API_BASE_URL}/api/project-tasks/${encodeURIComponent(taskId)}/comments${peek ? '?peek=1' : ''}`);
  if (!res.ok) throw new Error(`Failed to fetch task comments: ${res.status}`);
  return res.json();
}

// ─── อัปเดตงาน + จุดแดง ───
async function jsonOr(res: Response, fallback: string) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as { message?: string }).message ?? fallback, res.status);
  return data;
}
const taskPath = (taskId: string, rest = '') => `${API_BASE_URL}/api/project-tasks/${encodeURIComponent(taskId)}${rest}`;
export async function fetchTaskUpdates(taskId: string): Promise<TaskUpdate[]> {
  return jsonOr(await authFetch(taskPath(taskId, '/updates')), 'โหลดอัปเดตงานไม่สำเร็จ');
}
/** ติดปัญหา → แก้ได้แล้ว without a new update. */
export async function markTaskProblemSolved(taskId: string): Promise<void> {
  await jsonOr(await authFetch(taskPath(taskId, '/problem-solved'), { method: 'POST' }), 'บันทึกไม่สำเร็จ');
}
export type TaskUpdateInput = { body: string; links: { label: string; url: string }[]; fileIds: string[]; problem?: boolean };
export async function createTaskUpdate(taskId: string, input: TaskUpdateInput): Promise<TaskUpdate> {
  return jsonOr(await authFetch(taskPath(taskId, '/updates'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }), 'บันทึกอัปเดตไม่สำเร็จ');
}
export async function editTaskUpdate(taskId: string, updateId: string, input: TaskUpdateInput): Promise<TaskUpdate> {
  return jsonOr(await authFetch(taskPath(taskId, `/updates/${encodeURIComponent(updateId)}`), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }), 'แก้อัปเดตไม่สำเร็จ');
}
export async function deleteTaskUpdate(taskId: string, updateId: string): Promise<void> {
  const res = await authFetch(taskPath(taskId, `/updates/${encodeURIComponent(updateId)}`), { method: 'DELETE' });
  if (!res.ok) await jsonOr(res, 'ลบอัปเดตไม่สำเร็จ');
}
/** Opening a task: its notifications for me become read and I've seen its updates. */
export async function markTaskSeenRemote(taskId: string): Promise<void> {
  await authFetch(taskPath(taskId, '/seen'), { method: 'POST' });
}
export type LatestTaskUpdate = { count: number; authorId?: string; body: string; attachments: number; problem?: boolean; createdAt: string };
/** ตารางอัปเดต: each task's latest update in a project. */
export async function fetchLatestTaskUpdates(projectId: string): Promise<Record<string, LatestTaskUpdate>> {
  const res = await authFetch(`${API_BASE_URL}/api/project-tasks/latest-updates?projectId=${encodeURIComponent(projectId)}`);
  return res.ok ? res.json() : {};
}
export type RecentTaskUpdate = { id: string; taskId: string; taskTitle: string; authorId?: string; body: string; at: string; seen: boolean };
/** หน้าของฉัน → ความเคลื่อนไหวล่าสุด: newest updates on tasks I follow. */
export async function fetchRecentTaskUpdates(): Promise<RecentTaskUpdate[]> {
  const res = await authFetch(`${API_BASE_URL}/api/project-tasks/recent-updates`);
  return res.ok ? res.json() : [];
}
export async function fetchTaskNews(): Promise<Record<string, TaskNews>> {
  const res = await authFetch(`${API_BASE_URL}/api/project-tasks/news`);
  return res.ok ? res.json() : {};
}

export async function createTaskComment(taskId: string, content: string, mentionIds: string[] = []): Promise<TaskComment> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-tasks/${encodeURIComponent(taskId)}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, mentionIds }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'แสดงความคิดเห็นไม่สำเร็จ', res.status);
  return data as TaskComment;
}

export async function deleteTaskCommentRemote(taskId: string, commentId: string): Promise<void> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-tasks/${encodeURIComponent(taskId)}/comments/${encodeURIComponent(commentId)}`, { method: 'DELETE' });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.message ?? 'ลบความคิดเห็นไม่สำเร็จ', res.status);
  }
}

// Server-side pre-filters to only what `actorEmployeeId` is allowed to see (personal docs by
// creator, project docs by project ownership/membership) — see server/routes/documents.ts. No
// actorEmployeeId means nobody's logged in yet, so the server returns an empty list.
export async function fetchDocuments(actorEmployeeId: string): Promise<LinkedDoc[]> {
  const res = await authFetch(`${API_BASE_URL}/api/documents?actorEmployeeId=${encodeURIComponent(actorEmployeeId)}`);
  if (!res.ok) throw new Error(`Failed to fetch documents: ${res.status}`);
  return res.json();
}

export type CreatedDocumentResult = LinkedDoc & {
  autoProjectFolder?: LinkedDoc;
  linkedProjectId?: string;
};

export async function createDocument(doc: Omit<LinkedDoc, 'id'> & { ensureProjectRoot?: boolean }): Promise<CreatedDocumentResult> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'บันทึกเอกสารไม่สำเร็จ', res.status);
  }
  return data as CreatedDocumentResult;
}

export async function updateDocumentRemote(id: string, updates: Partial<LinkedDoc>): Promise<LinkedDoc> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/documents/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'บันทึกเอกสารไม่สำเร็จ', res.status);
  }
  return data as LinkedDoc;
}

export async function deleteDocumentRemote(id: string): Promise<void> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.message ?? 'ลบเอกสารไม่สำเร็จ', res.status);
  }
}

export async function fetchNotifications(employeeId: string): Promise<Notification[]> {
  const res = await authFetch(`${API_BASE_URL}/api/notifications?employeeId=${encodeURIComponent(employeeId)}`);
  if (!res.ok) throw new Error(`Failed to fetch notifications: ${res.status}`);
  return res.json();
}

export interface CreateNotificationPayload {
  id?: string; // deterministic id for the due-soon/overdue/meeting-soon periodic checks — see notifications.ts
  targetEmployeeId: string;
  title: string;
  message: string;
  type?: Notification['type'];
  // Which Settings → การแจ้งเตือน switch controls this one. Omitted = never filtered (legacy handover).
  category?: NotificationCategory;
  linkType?: Notification['linkType'];
  linkId?: string;
}

// `existing` = the id was already in the table (the server answers 200 with that row instead of 201) — the
// page's reminder scan re-sends ids on every load, and those must never pop up again.
export async function createNotification(payload: CreateNotificationPayload): Promise<Notification & { existing?: boolean }> {
  const res = await authFetch(`${API_BASE_URL}/api/notifications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Failed to create notification: ${res.status}`);
  const row = (await res.json()) as Notification;
  return res.status === 201 ? row : { ...row, existing: true };
}

/** What the notification points at was deleted (project / task) or cancelled (meeting) — null = still there or unknown. */
export async function fetchNotificationGone(id: string): Promise<'project' | 'task' | 'meeting' | null> {
  const res = await authFetch(`${API_BASE_URL}/api/notifications/${encodeURIComponent(id)}/gone`);
  if (!res.ok) return null;
  return ((await res.json()) as { gone: 'project' | 'task' | 'meeting' | null }).gone ?? null;
}

export async function markNotificationRead(id: string): Promise<void> {
  await authFetch(`${API_BASE_URL}/api/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' });
}

export async function markAllNotificationsRead(employeeId: string): Promise<void> {
  await authFetch(`${API_BASE_URL}/api/notifications/mark-all-read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employeeId }),
  });
}

// Filed whenever someone who isn't one of a project's/task's current owners tries to edit or
// delete it — see server/routes/change-requests.ts. Any one of the entity's owners approving is
// enough (equal authority, first-decision-wins), same as the existing task-reviewer pattern.
export interface ChangeRequest {
  id: string;
  entityType: 'project' | 'project_task' | 'employee';
  entityId: string;
  requestType: 'edit' | 'delete';
  proposedChanges?: Record<string, unknown>;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedBy?: string;
  requestedAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export async function fetchChangeRequests(filter?: { entityType: 'project' | 'project_task' | 'employee'; entityId: string }): Promise<ChangeRequest[]> {
  const query = filter ? `?entityType=${encodeURIComponent(filter.entityType)}&entityId=${encodeURIComponent(filter.entityId)}` : '';
  const res = await authFetch(`${API_BASE_URL}/api/change-requests${query}`);
  if (!res.ok) throw new Error(`Failed to fetch change requests: ${res.status}`);
  return res.json();
}

export async function createChangeRequest(payload: {
  entityType: 'project' | 'project_task' | 'employee';
  entityId: string;
  requestType: 'edit' | 'delete';
  proposedChanges?: Record<string, unknown>;
  reason: string;
  requestedBy: string;
}): Promise<ChangeRequest> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/change-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'ส่งคำขอไม่สำเร็จ', res.status);
  }
  return data as ChangeRequest;
}

export async function decideChangeRequest(
  id: string,
  decision: 'approve' | 'reject',
  decidedBy: string,
  note?: string
): Promise<ChangeRequest> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/change-requests/${encodeURIComponent(id)}/decide`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, decidedBy, note }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'บันทึกผลการพิจารณาไม่สำเร็จ', res.status);
  }
  return data as ChangeRequest;
}

// โครงสร้างองค์กร (ฝ่าย/แผนก) — server/routes/org-structure.ts. Name-based, not id-based, matching
// how the rest of the app already treats division/department as identity. Every mutation returns
// the full, freshly-reloaded list so the caller can just setOrgDivisions(result) directly instead
// of re-deriving the update locally.
// หัวหน้าฝ่าย + ผู้แทน / วันลา (admin) — 2569-11-30
export async function setDivisionHeadsRemote(division: string, headEmployeeId: string | null, deputyEmployeeId: string | null): Promise<OrgDivisionData[]> {
  const res = await authFetch(`${API_BASE_URL}/api/org-structure/divisions/${encodeURIComponent(division)}/heads`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ headEmployeeId, deputyEmployeeId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'บันทึกหัวหน้าฝ่ายไม่สำเร็จ', res.status);
  return data as OrgDivisionData[];
}
export async function setEmployeeLeaveRemote(employeeId: string, until: string | null): Promise<void> {
  const res = await authFetch(`${API_BASE_URL}/api/org-structure/leave/${encodeURIComponent(employeeId)}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ until }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'บันทึกวันลาไม่สำเร็จ', res.status);
}

// ปิดใช้งานบัญชี + โอนงาน (admin, 2569-12-01)
export interface HandoverSummary { tasks: number; projects: number; divisions: string[] }
export async function fetchHandoverSummary(employeeId: string): Promise<HandoverSummary> {
  const res = await authFetch(`${API_BASE_URL}/api/employees/${encodeURIComponent(employeeId)}/handover`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'โหลดข้อมูลงานค้างไม่สำเร็จ', res.status);
  return data;
}
export async function handoverEmployeeRemote(employeeId: string, toEmployeeId: string): Promise<HandoverSummary> {
  const res = await authFetch(`${API_BASE_URL}/api/employees/${encodeURIComponent(employeeId)}/handover`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ toEmployeeId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'โอนงานไม่สำเร็จ', res.status);
  return data;
}
export async function setEmployeeActiveRemote(employeeId: string, active: boolean): Promise<Employee> {
  const res = await authFetch(`${API_BASE_URL}/api/employees/${encodeURIComponent(employeeId)}/active`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'บันทึกไม่สำเร็จ', res.status);
  return data;
}

// ภาพรวมระบบ (admin only on the server)
export interface LoginActivity { employeeId: string; lastLoginAt: string | null; isActive: boolean }
export async function fetchLoginActivity(): Promise<LoginActivity[]> {
  const res = await authFetch(`${API_BASE_URL}/api/employees/login-activity`);
  if (!res.ok) throw new ApiError('โหลดข้อมูลการเข้าใช้งานไม่สำเร็จ', res.status);
  return res.json();
}

export async function fetchOrgStructure(): Promise<OrgDivisionData[]> {
  const res = await authFetch(`${API_BASE_URL}/api/org-structure`);
  if (!res.ok) throw new Error(`Failed to fetch org structure: ${res.status}`);
  return res.json();
}

export async function addOrgDivision(name: string, actorEmployeeId: string): Promise<OrgDivisionData[]> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/org-structure/divisions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, actorEmployeeId }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'เพิ่มฝ่ายไม่สำเร็จ', res.status);
  }
  return data as OrgDivisionData[];
}

export async function renameOrgDivision(oldName: string, newName: string, actorEmployeeId: string): Promise<OrgDivisionData[]> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/org-structure/divisions/${encodeURIComponent(oldName)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName, actorEmployeeId }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'เปลี่ยนชื่อฝ่ายไม่สำเร็จ', res.status);
  }
  return data as OrgDivisionData[];
}

export async function deleteOrgDivision(name: string, actorEmployeeId: string): Promise<OrgDivisionData[]> {
  let res: Response;
  try {
    res = await authFetch(
      `${API_BASE_URL}/api/org-structure/divisions/${encodeURIComponent(name)}?actorEmployeeId=${encodeURIComponent(actorEmployeeId)}`,
      { method: 'DELETE' }
    );
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'ลบฝ่ายไม่สำเร็จ', res.status);
  }
  return data as OrgDivisionData[];
}

export async function addOrgSection(divisionName: string, sectionName: string, actorEmployeeId: string): Promise<OrgDivisionData[]> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/org-structure/divisions/${encodeURIComponent(divisionName)}/sections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: sectionName, actorEmployeeId }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'เพิ่มแผนกไม่สำเร็จ', res.status);
  }
  return data as OrgDivisionData[];
}

export async function renameOrgSection(
  divisionName: string,
  oldName: string,
  newName: string,
  actorEmployeeId: string
): Promise<OrgDivisionData[]> {
  let res: Response;
  try {
    res = await authFetch(
      `${API_BASE_URL}/api/org-structure/divisions/${encodeURIComponent(divisionName)}/sections/${encodeURIComponent(oldName)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName, actorEmployeeId }),
      }
    );
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'เปลี่ยนชื่อแผนกไม่สำเร็จ', res.status);
  }
  return data as OrgDivisionData[];
}

export async function deleteOrgSection(divisionName: string, sectionName: string, actorEmployeeId: string): Promise<OrgDivisionData[]> {
  let res: Response;
  try {
    res = await authFetch(
      `${API_BASE_URL}/api/org-structure/divisions/${encodeURIComponent(divisionName)}/sections/${encodeURIComponent(sectionName)}?actorEmployeeId=${encodeURIComponent(actorEmployeeId)}`,
      { method: 'DELETE' }
    );
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'ลบแผนกไม่สำเร็จ', res.status);
  }
  return data as OrgDivisionData[];
}

// บันทึกกิจกรรม (audit log) — server/routes/audit-logs.ts. Small internal-tool dataset, always
// fetched whole (see that route's own note on why) so EmployeeManagement.tsx's existing
// client-side search/date/department/action filters keep working unmodified.
export async function fetchAuditLogs(from?: string): Promise<AuditLog[]> {
  const res = await authFetch(`${API_BASE_URL}/api/audit-logs${from ? `?from=${encodeURIComponent(from)}` : ''}`);
  if (!res.ok) throw new Error(`Failed to fetch audit logs: ${res.status}`);
  return res.json();
}

export async function createAuditLog(entry: AuditLog): Promise<AuditLog> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/audit-logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.message ?? 'บันทึกกิจกรรมไม่สำเร็จ', res.status);
  }
  return data as AuditLog;
}

// "เตือนก่อนกำหนด" — my own reminder lead times for one project or task (server/routes/
// deadline-reminders.ts). Personal to the logged-in person; no approval flow involved.
export interface DeadlineReminderRow {
  entityType: ReminderEntityType;
  entityId: string;
  leadDays: number[];
}

export async function fetchDeadlineReminders(): Promise<DeadlineReminderRow[]> {
  const res = await authFetch(`${API_BASE_URL}/api/deadline-reminders`);
  if (!res.ok) throw new Error(`Failed to fetch deadline reminders: ${res.status}`);
  return res.json();
}

// leadDays = [] means "don't remind me ahead of time"; null removes my choice (back to the default).
export async function setDeadlineReminderRemote(entityType: ReminderEntityType, entityId: string, leadDays: number[] | null): Promise<void> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/deadline-reminders/${entityType}/${encodeURIComponent(entityId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadDays }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.message ?? 'บันทึกการเตือนไม่สำเร็จ', res.status);
  }
}

// --- อนุมัติโครงการ (server/routes/project-approvals.ts) -------------------------------------
export type ProjectApprovalAction = 'submitted' | 'approved' | 'rejected' | 'withdrawn'
  | 'close_requested' | 'closed' | 'close_rejected' | 'close_withdrawn' | 'reopen_requested' | 'reopened' | 'reopen_rejected';
// Every step POST /api/project-approvals/:id/:step takes (server/routes/project-approvals.ts, sql/056).
export type ProjectApprovalStep = 'submit' | 'withdraw' | 'approve' | 'reject'
  | 'close_request' | 'close_withdraw' | 'close_approve' | 'close_reject' | 'reopen' | 'reopen_approve' | 'reopen_reject';

export interface ProjectApprovalLog {
  id: string;
  projectId: string;
  action: ProjectApprovalAction;
  actorEmployeeId?: string;
  note?: string;
  createdAt: string;
}

async function approvalRequest<T>(path: string, method: 'GET' | 'POST', body: unknown, fallback: string): Promise<T> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-approvals/${path}`, {
      method,
      headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? fallback, res.status);
  return data as T;
}

export function fetchProjectApprovals(projectId: string): Promise<ProjectApprovalLog[]> {
  return approvalRequest(encodeURIComponent(projectId), 'GET', undefined, 'โหลดประวัติการอนุมัติไม่สำเร็จ');
}
export function submitProjectApproval(projectId: string, note?: string): Promise<ProjectRow> {
  return approvalRequest(`${encodeURIComponent(projectId)}/submit`, 'POST', { note }, 'ส่งขออนุมัติไม่สำเร็จ');
}
export function withdrawProjectApproval(projectId: string): Promise<ProjectRow> {
  return approvalRequest(`${encodeURIComponent(projectId)}/withdraw`, 'POST', {}, 'ดึงคำขอคืนไม่สำเร็จ');
}
export function approveProject(projectId: string, note?: string): Promise<ProjectRow> {
  return approvalRequest(`${encodeURIComponent(projectId)}/approve`, 'POST', { note }, 'อนุมัติโครงการไม่สำเร็จ');
}
export function projectApprovalStep(projectId: string, step: ProjectApprovalStep, text?: string): Promise<ProjectRow> {
  return approvalRequest(`${encodeURIComponent(projectId)}/${step}`, 'POST', { note: text, reason: text }, 'ทำรายการไม่สำเร็จ');
}
// ผู้บริหาร's queue of close / reopen requests (anyone else gets []).
export function fetchProjectRequests(): Promise<ProjectApprovalLog[]> {
  return approvalRequest('requests', 'GET', undefined, 'โหลดคำขอไม่สำเร็จ');
}
export function rejectProject(projectId: string, reason: string): Promise<ProjectRow> {
  return approvalRequest(`${encodeURIComponent(projectId)}/reject`, 'POST', { reason }, 'ตีกลับโครงการไม่สำเร็จ');
}

// ─── วงจรงาน: every step change goes through POST /api/project-tasks/:id/actions (server checks who may) ──
export type TaskActionName = 'start' | 'submit' | 'withdraw' | 'pass' | 'approve' | 'send_back' | 'reopen' | 'flag' | 'unflag' | 'close_self'
  | 'cancel' | 'reassign' | 'request_extension' | 'decide_extension' | 'request_give_back' | 'decide_give_back' | 'make_public' | 'move_to_project'
  | 'add_relay' | 'relay_back' | 'accept' | 'split' | 'ack' | 'ack_reject' | 'ack_rerequest' | 'ack_undo' | 'exec_ok' | 'exec_reject' | 'exec_rerequest' | 'request_move' | 'restore';
export interface TaskActionBody { note?: string; fileIds?: string[]; keepFileIds?: string[]; reviewerIds?: string[]; to?: string; date?: string; approve?: boolean; projectId?: string; folderId?: string; divisions?: string[]; onDuplicate?: 'replace' | 'copy';
  items?: { title: string; assigneeId: string; important?: boolean }[] }

// ─── Phase ของโครงการ (sql/060) ──
export interface ProjectPhase { no: number; startedAt: string; closedAt?: string; closedBy?: string; summary?: string; carriedOver?: number; requirements: string[]; tasks: number; done: number }
export interface ProjectRequirement { id: string; text: string; title: string; body: string; links: { label: string; url: string }[]; fileIds: string[]; createdBy?: string; createdAt: string; usedPhaseNo?: number }
export interface ProjectPhaseState { current: number; open: boolean; phases: ProjectPhase[]; requirements: ProjectRequirement[] }
async function phaseCall<T>(path: string, init: RequestInit, fallback: string): Promise<T> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/projects/${path}`, { ...init, headers: { 'Content-Type': 'application/json' } });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? fallback, res.status);
  return data as T;
}
export const fetchProjectPhases = (projectId: string) => phaseCall<ProjectPhaseState>(`${encodeURIComponent(projectId)}/phases`, {}, 'โหลด Phase ไม่สำเร็จ');
export const closeProjectPhase = (projectId: string, summary: string) =>
  phaseCall<{ closed: number; carriedOver: number }>(`${encodeURIComponent(projectId)}/phases/close`, { method: 'POST', body: JSON.stringify({ summary }) }, 'ปิด Phase ไม่สำเร็จ');
export const startProjectPhase = (projectId: string, requirementIds: string[]) =>
  phaseCall<{ started: number; tasksCreated: number }>(`${encodeURIComponent(projectId)}/phases/start`, { method: 'POST', body: JSON.stringify({ requirementIds }) }, 'เริ่ม Phase ไม่สำเร็จ');
export const addProjectRequirement = (projectId: string, content: { title: string; body: string; links: { label: string; url: string }[]; fileIds: string[] }) =>
  phaseCall<ProjectRequirement>(`${encodeURIComponent(projectId)}/requirements`, { method: 'POST', body: JSON.stringify(content) }, 'เพิ่ม requirement ไม่สำเร็จ');
export const deleteProjectRequirement = (projectId: string, reqId: string) =>
  phaseCall<void>(`${encodeURIComponent(projectId)}/requirements/${encodeURIComponent(reqId)}`, { method: 'DELETE' }, 'ลบ requirement ไม่สำเร็จ');

// ─── โฟลเดอร์งานในโครงการ (sql/076) ──
export interface ProjectTaskFolderRemote { id: string; projectId: string; name: string; sortOrder: number; createdBy?: string; createdAt: string }
export const fetchProjectFolders = (projectId: string) =>
  phaseCall<ProjectTaskFolderRemote[]>(`${encodeURIComponent(projectId)}/folders`, {}, 'โหลดโฟลเดอร์ไม่สำเร็จ');
export const createProjectFolder = (projectId: string, name: string) =>
  phaseCall<ProjectTaskFolderRemote>(`${encodeURIComponent(projectId)}/folders`, { method: 'POST', body: JSON.stringify({ name }) }, 'สร้างโฟลเดอร์ไม่สำเร็จ');
export const renameProjectFolder = (projectId: string, folderId: string, name: string) =>
  phaseCall<ProjectTaskFolderRemote>(`${encodeURIComponent(projectId)}/folders/${encodeURIComponent(folderId)}`, { method: 'PATCH', body: JSON.stringify({ name }) }, 'เปลี่ยนชื่อโฟลเดอร์ไม่สำเร็จ');
export const deleteProjectFolder = (projectId: string, folderId: string) =>
  phaseCall<{ deleted: string }>(`${encodeURIComponent(projectId)}/folders/${encodeURIComponent(folderId)}`, { method: 'DELETE' }, 'ลบโฟลเดอร์ไม่สำเร็จ');

// คำขอในงาน (sql/057): ขอเลื่อนกำหนดส่ง / ขอคืนงาน — answered by whoever manages the task.
export interface TaskRequest { id: string; kind: 'extension' | 'give_back'; requesterId: string; newDueDate?: string; reason: string; status: 'pending' | 'approved' | 'rejected' | 'withdrawn'; decidedBy?: string; decidedAt?: string; decisionNote?: string; createdAt: string }
export async function fetchTaskRequests(taskId: string): Promise<TaskRequest[]> {
  const res = await authFetch(`${API_BASE_URL}/api/project-tasks/${encodeURIComponent(taskId)}/requests`);
  if (!res.ok) return [];
  return res.json();
}
// ลบแล้ว: tasks deleted with their history kept (read-only).
export type CancelledTask = ProjectTaskItem & { cancelledReason?: string; cancelledBy?: string; cancelledAt?: string };
export async function fetchCancelledTasks(): Promise<CancelledTask[]> {
  const res = await authFetch(`${API_BASE_URL}/api/project-tasks/cancelled`);
  if (!res.ok) throw new ApiError('โหลดงานที่ลบแล้วไม่สำเร็จ', res.status);
  return res.json();
}
export async function purgeCancelledTasks(ids: string[]): Promise<{ deletedIds: string[] }> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-tasks/cancelled/purge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'ลบรายการในถังขยะไม่สำเร็จ', res.status);
  return data as { deletedIds: string[] };
}
export async function taskActionRemote(taskId: string, action: TaskActionName, body: TaskActionBody = {}): Promise<ProjectTaskItem> {
  let res: Response;
  try {
    res = await authFetch(`${API_BASE_URL}/api/project-tasks/${encodeURIComponent(taskId)}/actions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }),
    });
  } catch {
    throw new ApiError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? 'บันทึกไม่สำเร็จ', res.status, data);
  return data as ProjectTaskItem;
}
// ย้ายงานเข้าโครงการแล้วชื่อซ้ำ (sql/069): move_to_project answers 409 with this in ApiError.data.duplicate.
export interface MoveDuplicate { taskId: string; title: string; creatorId: string; canDecide: boolean }
export interface MoveRequest { id: string; taskId: string; taskTitle: string; requesterId: string; reason: string; createdAt: string; projectId: string; projectTitle: string; targetTaskId: string; targetTitle: string; canDecide: boolean }
export const fetchMoveRequests = () => apiCall<MoveRequest[]>('GET', '/project-tasks/move-requests', undefined, 'โหลดคำขอย้ายงานไม่สำเร็จ');
export const decideMoveRequest = (id: string, choice: 'replace' | 'copy' | 'reject', note?: string) =>
  apiCall<{ ok: true }>('POST', `/project-tasks/move-requests/${encodeURIComponent(id)}/decide`, { choice, note }, 'ตัดสินคำขอไม่สำเร็จ');
export interface TaskEvent { id: string; actorId?: string; kind: string; note?: string; data?: { from?: string; to?: string; divisions?: string[]; count?: number; ids?: string[]; prevIds?: string[] }; at: string }
/** ระยะเวลาการทำงาน: clock-moving steps of every task I can see, oldest first (หน้ารายงาน). */
export interface TimingEvent { taskId: string; kind: string; at: string; data?: { ids?: string[]; prevIds?: string[] } }
export async function fetchTimingEvents(): Promise<TimingEvent[]> {
  const res = await authFetch(`${API_BASE_URL}/api/project-tasks/timing`);
  if (!res.ok) throw new ApiError('โหลดระยะเวลาการทำงานไม่สำเร็จ', res.status);
  return res.json();
}
export async function fetchTaskEvents(taskId: string): Promise<TaskEvent[]> {
  const res = await authFetch(`${API_BASE_URL}/api/project-tasks/${encodeURIComponent(taskId)}/events`);
  if (!res.ok) throw new ApiError('โหลดประวัติงานไม่สำเร็จ', res.status);
  return res.json();
}

// ─── แจ้งเตือนผ่าน LINE (3 ธ.ค. 2569) — server/routes/line.ts ────────────────────────────────────
export type LineTopic = 'new_task' | 'sent_back' | 'to_review' | 'approved' | 'meeting' | 'deadline' | 'comment' | 'project_added' | 'project_approval' | 'announcement' | 'support' | 'task_update';
export interface LineStatus { available: boolean; linked: boolean; linkedAt: string | null; topics: LineTopic[]; mutedTopics: LineTopic[] }
async function lineCall<T>(method: string, path: string, body?: unknown, fallback = 'ทำรายการไม่สำเร็จ'): Promise<T> {
  const res = await authFetch(`${API_BASE_URL}/api/line${path}`, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? fallback, res.status);
  return data as T;
}
export const fetchLineStatus = () => lineCall<LineStatus>('GET', '/status', undefined, 'โหลดสถานะ LINE ไม่สำเร็จ');
export const fetchLineLoginUrl = () => lineCall<{ url: string }>('GET', '/login-url', undefined, 'เปิดหน้าเชื่อม LINE ไม่สำเร็จ');
export const unlinkLine = () => lineCall<{ linked: false }>('DELETE', '/link', undefined, 'ยกเลิกการเชื่อมไม่สำเร็จ');
export const saveLineMutedTopics = (mutedTopics: LineTopic[]) => lineCall<{ mutedTopics: LineTopic[] }>('PUT', '/topics', { mutedTopics }, 'บันทึกไม่สำเร็จ');
export const sendLineTest = () => lineCall<{ sent: true }>('POST', '/test', {}, 'ส่งข้อความทดสอบไม่สำเร็จ');

// ─── เข้าสู่ระบบผ่าน LINE (rich menu → LIFF, 3 ธ.ค. 2569) ────────────────────────────────────────
/** Passwordless sign-in with the LIFF ID token · 404 + notLinked when that LINE account isn't linked to anyone yet. */
export async function liffLoginRequest(idToken: string): Promise<{ ok: true; result: LoginResult } | { ok: false; notLinked: boolean; message: string }> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/auth/line-liff`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
  } catch {
    return { ok: false, notLinked: false, message: 'ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง' };
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return { ok: true, result: data as LoginResult };
  return { ok: false, notLinked: !!data.notLinked, message: data.message ?? 'เข้าสู่ระบบผ่าน LINE ไม่สำเร็จ' };
}
/** Signed in (with the password, once) inside LIFF → link this LINE account to me. */
export const linkLineFromLiff = (idToken: string) => lineCall<{ linked: true }>('POST', '/link-liff', { idToken }, 'เชื่อม LINE ไม่สำเร็จ');

// ─── ประกาศจากแอดมิน + ข้อความถึงแอดมิน (migration 065, 8 ธ.ค. 2569) ─────────────────────────────────
async function apiCall<T>(method: string, path: string, body?: unknown, fallback = 'ทำรายการไม่สำเร็จ'): Promise<T> {
  const res = await authFetch(`${API_BASE_URL}/api${path}`, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message ?? fallback, res.status);
  return data as T;
}
export interface Announcement { id: string; title: string; body: string; createdBy: string; createdAt: string; expiresOn: string | null; sendLine: boolean }
export const fetchAnnouncements = () => apiCall<Announcement[]>('GET', '/announcements', undefined, 'โหลดประกาศไม่สำเร็จ');
export const createAnnouncement = (a: { title: string; body: string; expiresOn: string | null; sendLine: boolean }) => apiCall<Announcement>('POST', '/announcements', a, 'ประกาศไม่สำเร็จ');
export const removeAnnouncement = (id: string) => apiCall<{ ok: true }>('DELETE', `/announcements/${encodeURIComponent(id)}`, undefined, 'เอาประกาศลงไม่สำเร็จ');

export interface SupportTicket { id: string; employeeId: string; subject: string; body: string; category: string | null; area: string | null; imageCount: number; status: 'open' | 'closed'; reply: string | null; repliedBy: string | null; repliedAt: string | null; createdAt: string }
export const fetchSupportTickets = () => apiCall<SupportTicket[]>('GET', '/support', undefined, 'โหลดข้อความไม่สำเร็จ');
// ผู้ตรวจงานของโครงการ — ตั้งค่าโครงการ (server/routes/reviewer-settings.ts)
export interface ReviewerSettings { projects: Record<string, string[]> }
export const fetchReviewerSettings = () => apiCall<ReviewerSettings>('GET', '/reviewer-settings', undefined, 'โหลดผู้ตรวจงานไม่สำเร็จ');
export const saveProjectReviewers = (projectId: string, reviewerIds: string[]) =>
  apiCall<ReviewerSettings>('PUT', `/reviewer-settings/project/${encodeURIComponent(projectId)}`, { reviewerIds }, 'บันทึกผู้ตรวจงานไม่สำเร็จ');
export const fetchSupportImages = (id: string) => apiCall<string[]>('GET', `/support/${encodeURIComponent(id)}/images`, undefined, 'โหลดรูปไม่สำเร็จ');
export const sendSupportTicket = (t: { subject: string; body: string; category: string; area: string | null; images: string[] }) => apiCall<SupportTicket>('POST', '/support', t, 'ส่งข้อความไม่สำเร็จ');
export const replySupportTicket = (id: string, reply: string) => apiCall<SupportTicket>('POST', `/support/${encodeURIComponent(id)}/reply`, { reply }, 'ตอบกลับไม่สำเร็จ');
export const closeSupportTicket = (id: string) => apiCall<SupportTicket>('POST', `/support/${encodeURIComponent(id)}/close`, {}, 'ปิดเรื่องไม่สำเร็จ');
export const fetchQuickReplies = () => apiCall<string[]>('GET', '/support/quick-replies', undefined, 'โหลดคำตอบสำเร็จรูปไม่สำเร็จ');
export const saveQuickReplies = (replies: string[]) => apiCall<string[]>('PUT', '/support/quick-replies', { replies }, 'บันทึกคำตอบสำเร็จรูปไม่สำเร็จ');

// ─── บริษัท (sql/066): central list of companies projects are tagged with ───
export interface Company { id: string; name: string; color: string }
export const fetchCompanies = () => apiCall<Company[]>('GET', '/companies', undefined, 'โหลดรายชื่อบริษัทไม่สำเร็จ');
export const createCompany = (c: { name: string; color?: string }) => apiCall<Company>('POST', '/companies', c, 'เพิ่มบริษัทไม่สำเร็จ');
export const updateCompany = (id: string, c: { name: string; color?: string }) => apiCall<Company>('PUT', `/companies/${encodeURIComponent(id)}`, c, 'แก้บริษัทไม่สำเร็จ');
export const deleteCompany = (id: string) => apiCall<unknown>('DELETE', `/companies/${encodeURIComponent(id)}`, undefined, 'ลบบริษัทไม่สำเร็จ');

// ─── วันหยุดบริษัท (sql/074) ───
/** divisionId null = วันหยุดกลางของบริษัท · else = วันหยุดเฉพาะฝ่ายนั้น (org_division.id). */
export interface Holiday { id: string; date: string; name: string; divisionId: string | null }
export interface HolidayState { holidays: Holiday[]; divisions: { id: string; name: string }[]; myDivisionId: string | null; canEditCompany: boolean; editableDivisionIds: string[] }
export const fetchHolidays = () => apiCall<HolidayState>('GET', '/holidays', undefined, 'โหลดวันหยุดไม่สำเร็จ');
export const importHolidays = (divisionId: string | null, items: { date: string; name: string }[]) =>
  apiCall<{ added: number; skipped: number }>('POST', '/holidays/bulk', { divisionId, items }, 'นำเข้าวันหยุดไม่สำเร็จ');
export const createHoliday = (h: { date: string; name: string; divisionId?: string | null }) => apiCall<Holiday>('POST', '/holidays', h, 'เพิ่มวันหยุดไม่สำเร็จ');
export const updateHoliday = (id: string, h: { date: string; name: string }) => apiCall<Holiday>('PUT', `/holidays/${encodeURIComponent(id)}`, h, 'แก้วันหยุดไม่สำเร็จ');
export const deleteHoliday = (id: string) => apiCall<unknown>('DELETE', `/holidays/${encodeURIComponent(id)}`, undefined, 'ลบวันหยุดไม่สำเร็จ');

// ─── ตั้งค่าโครงการ (sql/067): executives only ───
export interface ProjectSettingsPayload { taskApproval: boolean; approvalDelegateId?: string | null; delegatePerms?: import('./ownership').DelegatePerm[] }
export const updateProjectSettings = (id: string, s: ProjectSettingsPayload) =>
  apiCall<ProjectRow>('PUT', `/projects/${encodeURIComponent(id)}/settings`, s, 'บันทึกตั้งค่าโครงการไม่สำเร็จ');

// ─── งานประจำ (sql/075): repeating งานเดี่ยว — the server makes each round's task ───
export interface Routine {
  id: string; title: string; description: string; assigneeIds: string[]; reviewerIds: string[];
  priority: number | null; templateId: string | null; visibility: 'public' | 'private';
  rule: import('../data/routineRecurrence').RoutineRule; dueOffsetDays: number; dueTime: string | null;
  startDate: string; endDate: string | null; lastRound: string | null; active: boolean; createdBy: string; createdAt: string;
}
export type RoutineInput = Omit<Routine, 'id' | 'lastRound' | 'active' | 'createdBy' | 'createdAt'>;
export const fetchRoutines = () => apiCall<Routine[]>('GET', '/routines', undefined, 'โหลดงานประจำไม่สำเร็จ');
export const createRoutine = (r: RoutineInput) => apiCall<Routine & { made: number }>('POST', '/routines', r, 'ตั้งงานประจำไม่สำเร็จ');
export const updateRoutine = (id: string, r: RoutineInput) => apiCall<Routine & { made: number }>('PUT', `/routines/${encodeURIComponent(id)}`, r, 'แก้งานประจำไม่สำเร็จ');
export const setRoutineActive = (id: string, active: boolean) => apiCall<Routine>('PATCH', `/routines/${encodeURIComponent(id)}/active`, { active }, 'บันทึกไม่สำเร็จ');
export const deleteRoutine = (id: string) => apiCall<unknown>('DELETE', `/routines/${encodeURIComponent(id)}`, undefined, 'ลบงานประจำไม่สำเร็จ');

// ลบโครงการเอง (ผู้ใช้ 21 ธ.ค. 2569): what deleting this project takes with it — shown in the confirm box.
export interface ProjectDeleteImpact { tasks: number; files: number; otherTasks: number; otherFiles: number; otherPeople: number }
export const fetchProjectDeleteImpact = (projectId: string) =>
  apiCall<ProjectDeleteImpact>('GET', `/projects/${encodeURIComponent(projectId)}/delete-impact`, undefined, 'โหลดข้อมูลโครงการไม่สำเร็จ');
