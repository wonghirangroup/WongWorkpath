import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { pool, withTransaction } from '../db.ts';
import { sanitizeRecurrence, sanitizeReminders, occurrenceDates, type MeetingRecurrence } from '../../src/data/meetingRecurrence.ts';
import { sendLineForNotification } from '../lib/line.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { newId } from '../lib/ids.ts';
import { isEmployeeManagerActor, isSuperadminActor } from '../lib/ownership.ts';

export const meetingsRouter = Router();

// A meeting can be tied to a specific task of its project ("ผูกกับงาน") — but only a task that
// really belongs to that same project, and never without a project to anchor it. Returns a Thai
// error message, or null when the pair is fine.
async function meetingLinkError(projectId: string | null, taskId: string | null): Promise<string | null> {
  if (!taskId) return null;
  if (!projectId) return 'ต้องเลือกโครงการก่อนจึงจะผูกงานได้';
  const [[task]] = await pool.query<RowDataPacket[]>('SELECT project_id FROM project_task WHERE id = ?', [taskId]);
  if (!task || task.project_id !== projectId) return 'งานที่เลือกไม่ได้อยู่ในโครงการนี้';
  return null;
}

interface MeetingRowDb extends RowDataPacket {
  id: string;
  project_id: string | null;
  task_id: string | null;
  department: string | null;
  title: string;
  description: string | null;
  date: string;
  start_time: string;
  end_time: string | null;
  attendee_ids: string | null;
  location: string | null;
  location_link: string | null;
  meeting_link: string | null;
  created_by: string | null;
  co_organizer_ids?: string | null;
  status: 'scheduled' | 'cancelled';
  cancellation_reason: string | null;
  cancelled_by: string | null;
  visibility: string;
  notes: string | null;
  notes_links: string | null;
  notes_file_ids: string | null;
  notes_updated_by: string | null;
  notes_updated_at: string | null;
  notes_sent_at: string | null;
  series_id: string | null;
  recurrence: string | null;
  reminders: string | null;
}

// ประชุมส่วนตัว (sql/061): seen by its creator and attendees alone — anyone else gets 404, executives included.
type SeeRow = { visibility?: string; created_by: string | null; attendee_ids: string | null };
function inMeeting(r: SeeRow, me: string | undefined): boolean {
  return !!me && (r.created_by === me || (r.attendee_ids ? JSON.parse(r.attendee_ids) as string[] : []).includes(me));
}
// ผู้นัดประชุมหลายคน (sql/082): created_by + co_organizer_ids — every one of them may edit/cancel the meeting.
function coOrganizersOf(r: { co_organizer_ids?: string | null }): string[] {
  try { return r.co_organizer_ids ? JSON.parse(r.co_organizer_ids) as string[] : []; } catch { return []; }
}
function isOrganizer(r: { created_by: string | null; co_organizer_ids?: string | null }, me: string | undefined): boolean {
  return !!me && (r.created_by === me || coOrganizersOf(r).includes(me));
}
function canSeeMeeting(r: SeeRow, me: string | undefined): boolean {
  return r.visibility !== 'private' || inMeeting(r, me);
}
function isMissingTableError(err: unknown): boolean {
  const e = err as { errno?: number; code?: string } | null;
  return e?.errno === 1146 || e?.code === 'ER_NO_SUCH_TABLE';
}

// Drive files attached to the notes of a meeting someone can see open for them too (documents.ts GET).
export async function meetingDocIdsVisibleTo(me: string): Promise<Set<string>> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT visibility, created_by, attendee_ids, notes_file_ids FROM meeting WHERE notes_file_ids IS NOT NULL');
  const ids = new Set<string>();
  for (const r of rows) {
    if (!canSeeMeeting(r as unknown as SeeRow, me)) continue;
    for (const id of JSON.parse(r.notes_file_ids) as string[]) ids.add(id);
  }
  try {
    const [entryRows] = await pool.query<RowDataPacket[]>(
      `SELECT m.visibility, m.created_by, m.attendee_ids, e.file_ids
         FROM meeting_note_entry e
         JOIN meeting m ON m.id = e.meeting_id
        WHERE e.file_ids IS NOT NULL`
    );
    for (const r of entryRows) {
      if (!canSeeMeeting(r as unknown as SeeRow, me)) continue;
      for (const id of JSON.parse(r.file_ids) as string[]) ids.add(id);
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }
  return ids;
}

// Same JSON-array-as-TEXT convention as project.member_employee_ids.
function sanitizeAttendeeIds(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
}

// date comes back as a plain "YYYY-MM-DD" string (dateStrings: true on the pool — see db.ts), and
// start_time/end_time are stored as plain "HH:mm" text — both already match the client's Meeting
// shape exactly, so unlike Project's dates there's no Thai-formatting step needed here at all.
function toMeeting(r: MeetingRowDb) {
  return {
    id: r.id,
    projectId: r.project_id ?? undefined,
    taskId: r.task_id ?? undefined,
    department: r.department ?? undefined,
    title: r.title,
    description: r.description ?? undefined,
    date: r.date,
    startTime: r.start_time,
    endTime: r.end_time ?? undefined,
    attendeeIds: r.attendee_ids ? JSON.parse(r.attendee_ids) : [],
    location: r.location ?? undefined,
    locationLink: r.location_link ?? undefined,
    meetingLink: r.meeting_link ?? undefined,
    createdBy: r.created_by ?? undefined,
    coOrganizerIds: coOrganizersOf(r),
    status: r.status,
    cancellationReason: r.cancellation_reason ?? undefined,
    cancelledBy: r.cancelled_by ?? undefined,
    visibility: r.visibility === 'private' ? 'private' : 'public',
    notes: r.notes ?? undefined,
    notesLinks: r.notes_links ? JSON.parse(r.notes_links) : [],
    notesFileIds: r.notes_file_ids ? JSON.parse(r.notes_file_ids) : [],
    notesUpdatedBy: r.notes_updated_by ?? undefined,
    notesUpdatedAt: r.notes_updated_at ?? undefined,
    notesSentAt: r.notes_sent_at ?? undefined,
    seriesId: r.series_id ?? undefined,
    recurrence: r.recurrence ? JSON.parse(r.recurrence) as MeetingRecurrence : undefined,
    reminders: r.reminders ? JSON.parse(r.reminders) as number[] : [],
  };
}

const SELECT_FIELDS = `id, project_id, task_id, department, title, description, date, start_time, end_time, attendee_ids, location, location_link, meeting_link, created_by, co_organizer_ids, status, cancellation_reason, cancelled_by, visibility, notes, notes_links, notes_file_ids, notes_updated_by, notes_updated_at, notes_sent_at, series_id, recurrence, reminders`;

// ── นัดประชุมประจำ (sql/073): one row per date, all sharing series_id + the rule. ──
// Copies row baseId onto every date after the first (dates[0] is baseId's own date).
async function fillSeries(conn: PoolConnection, baseId: string, dates: string[]): Promise<void> {
  const now = nowBangkokDateTime();
  for (const date of dates.slice(1)) {
    await conn.query(
      `INSERT INTO meeting (id, project_id, task_id, department, title, description, date, start_time, end_time, attendee_ids, location, location_link, meeting_link,
                            created_by, co_organizer_ids, visibility, series_id, recurrence, reminders, status, created_at, updated_at)
       SELECT ?, project_id, task_id, department, title, description, ?, start_time, end_time, attendee_ids, location, location_link, meeting_link,
              created_by, co_organizer_ids, visibility, series_id, recurrence, reminders, 'scheduled', ?, ?
         FROM meeting WHERE id = ?`, [newId('MEETING'), date, now, now, baseId]);
  }
}
const dayBefore = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
async function seriesRows(seriesId: string): Promise<MeetingRowDb[]> {
  const [rows] = await pool.query<MeetingRowDb[]>(`SELECT ${SELECT_FIELDS} FROM meeting WHERE series_id = ? ORDER BY date`, [seriesId]);
  return rows;
}

meetingsRouter.get('/', async (req, res) => {
  try {
    const [rows] = await pool.query<MeetingRowDb[]>(
      `SELECT ${SELECT_FIELDS} FROM meeting ORDER BY date DESC, start_time DESC`
    );
    res.json(rows.filter((r) => canSeeMeeting(r, req.actorId)).map(toMeeting));
  } catch (err) {
    console.error('GET /api/meetings failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

meetingsRouter.get('/:id', async (req, res) => {
  try {
    const [[row]] = await pool.query<MeetingRowDb[]>(
      `SELECT ${SELECT_FIELDS} FROM meeting WHERE id = ?`,
      [req.params.id]
    );
    if (!row || !canSeeMeeting(row, req.actorId)) return res.status(404).json({ message: 'ไม่พบการประชุมนี้' });
    res.json(toMeeting(row));
  } catch (err) {
    console.error('GET /api/meetings/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

async function isActiveAccount(id: string): Promise<boolean> {
  const [[row]] = await pool.query<RowDataPacket[]>(
    'SELECT 1 FROM employee e JOIN login l ON l.employee_id = e.id WHERE e.id = ? AND l.is_active = 1 LIMIT 1', [id]);
  return !!row;
}

// Co-organizers: active accounts only, never the main organizer, no repeats.
async function cleanCoOrganizers(raw: unknown, mainId: string): Promise<string[]> {
  const ids = sanitizeAttendeeIds(raw).filter((x) => x !== mainId);
  const out: string[] = [];
  for (const id of ids) if (await isActiveAccount(id)) out.push(id);
  return out;
}

meetingsRouter.post('/', async (req, res) => {
  const m = req.body ?? {};
  if (!m.title || typeof m.title !== 'string' || !m.title.trim()) {
    return res.status(400).json({ message: 'กรุณาระบุชื่อการประชุม' });
  }
  if (!m.date || !m.startTime) {
    return res.status(400).json({ message: 'กรุณาระบุวันที่และเวลาเริ่มประชุม' });
  }
  let attendeeIds = sanitizeAttendeeIds(m.attendeeIds);
  const rule = sanitizeRecurrence(m.recurrence, m.date);
  const reminders = sanitizeReminders(m.reminders);

  try {
    // ผู้นัดประชุม (ผู้ใช้ 29 ธ.ค.): a friend may create it for whoever organizes it (active account) · default = me.
    const organizer = typeof m.createdBy === 'string' && m.createdBy && m.createdBy !== req.actorId ? m.createdBy : req.actorId;
    if (organizer !== req.actorId && !(await isActiveAccount(organizer))) {
      return res.status(400).json({ message: 'ผู้นัดประชุมที่เลือกถูกปิดใช้งานแล้ว เลือกคนอื่น' });
    }
    // Co-organizers are always attendees too, so they see it and get every attendee notice.
    const coOrganizers = await cleanCoOrganizers(m.coOrganizerIds, organizer);
    attendeeIds = [...new Set([...attendeeIds, ...coOrganizers])];
    const linkError = await meetingLinkError(m.projectId || null, m.taskId || null);
    if (linkError) return res.status(400).json({ message: linkError });

    const id = newId('MEETING');
    const now = nowBangkokDateTime();
    // A repeating meeting starts on the first date that fits the rule (m.date is just "ตั้งแต่").
    const dates = rule ? occurrenceDates(m.date, rule) : [m.date];
    if (!dates.length) return res.status(400).json({ message: 'ไม่มีวันประชุมในช่วงวันที่ที่เลือก' });
    const seriesId = rule && dates.length > 1 ? newId('MSERIES') : null;
    await withTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO meeting
         (id, project_id, task_id, department, title, description, date, start_time, end_time, attendee_ids, location, location_link, meeting_link, created_by, co_organizer_ids, visibility, created_at, updated_at, series_id, recurrence, reminders)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, m.projectId || null, m.taskId || null, m.department?.trim() || null, m.title.trim(), m.description?.trim() || null, dates[0], m.startTime,
        m.endTime || null, attendeeIds.length ? JSON.stringify(attendeeIds) : null, m.location?.trim() || null,
        m.locationLink?.trim() || null, m.meetingLink?.trim() || null, organizer, coOrganizers.length ? JSON.stringify(coOrganizers) : null,
        // ส่วนตัว only for a meeting not tied to a project (ผู้ใช้เลือกแบบ ก 2569-12-01).
        !m.projectId && m.visibility === 'private' ? 'private' : 'public', now, now,
        seriesId, seriesId ? JSON.stringify(rule) : null, reminders.length ? JSON.stringify(reminders) : null,
      ]
    );
    if (seriesId) await fillSeries(conn, id, dates);
    });

    const [[row]] = await pool.query<MeetingRowDb[]>(`SELECT ${SELECT_FIELDS} FROM meeting WHERE id = ?`, [id]);
    // A series answers with every meeting it made (the first one first) so the calendar shows them at once.
    res.status(201).json({ ...toMeeting(row), ...(seriesId ? { seriesMeetings: (await seriesRows(seriesId)).map(toMeeting) } : {}) });
  } catch (err) {
    console.error('POST /api/meetings failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

meetingsRouter.put('/:id', async (req, res) => {
  const m = req.body ?? {};
  const fields: string[] = [];
  const values: unknown[] = [];

  if (typeof m.title === 'string' && m.title.trim()) { fields.push('title = ?'); values.push(m.title.trim()); }
  if ('description' in m) { fields.push('description = ?'); values.push(m.description?.trim() || null); }
  if ('projectId' in m) { fields.push('project_id = ?'); values.push(m.projectId || null); }
  if ('taskId' in m) { fields.push('task_id = ?'); values.push(m.taskId || null); }
  if ('department' in m) { fields.push('department = ?'); values.push(m.department?.trim() || null); }
  if (typeof m.date === 'string' && m.date) { fields.push('date = ?'); values.push(m.date); }
  if (typeof m.startTime === 'string' && m.startTime) { fields.push('start_time = ?'); values.push(m.startTime); }
  if ('endTime' in m) { fields.push('end_time = ?'); values.push(m.endTime || null); }
  if ('attendeeIds' in m) {
    const attendeeIds = sanitizeAttendeeIds(m.attendeeIds);
    fields.push('attendee_ids = ?');
    values.push(attendeeIds.length ? JSON.stringify(attendeeIds) : null);
  }
  if ('location' in m) { fields.push('location = ?'); values.push(m.location?.trim() || null); }
  if ('locationLink' in m) { fields.push('location_link = ?'); values.push(m.locationLink?.trim() || null); }
  if ('meetingLink' in m) { fields.push('meeting_link = ?'); values.push(m.meetingLink?.trim() || null); }
  if ('reminders' in m) { const r = sanitizeReminders(m.reminders); fields.push('reminders = ?'); values.push(r.length ? JSON.stringify(r) : null); }

  // Cancelling always requires a reason — set together in the same request so a meeting can
  // never end up cancelled with no explanation on record. cancelled_by is never taken from the
  // client — it's whoever is actually logged in (req.actorId), same rule as every other actor field.
  if (m.status === 'cancelled') {
    if (typeof m.cancellationReason !== 'string' || !m.cancellationReason.trim()) {
      return res.status(400).json({ message: 'กรุณาระบุเหตุผลที่ยกเลิกการประชุม' });
    }
    fields.push('status = ?', 'cancellation_reason = ?', 'cancelled_by = ?');
    values.push('cancelled', m.cancellationReason.trim(), req.actorId);
  } else if (m.status === 'scheduled') {
    fields.push('status = ?', 'cancellation_reason = ?', 'cancelled_by = ?');
    values.push('scheduled', null, null);
  }

  // scope 'following' (นัดนี้และครั้งถัดไปทั้งหมด) applies the change to this meeting and every later one of its series.
  // 'recurrence' in the body (null = stop repeating) rebuilds the series from this meeting on.
  const following = m.scope === 'following';
  const ruleChange = 'recurrence' in m;

  if (fields.length === 0 && !('visibility' in m) && !ruleChange && !m.createdBy && !Array.isArray(m.coOrganizerIds)) {
    return res.status(400).json({ message: 'ไม่มีข้อมูลที่จะอัปเดต' });
  }

  try {
    const [[existing]] = await pool.query<MeetingRowDb[]>('SELECT id, date, project_id, task_id, visibility, created_by, co_organizer_ids, attendee_ids, series_id, recurrence FROM meeting WHERE id = ?', [req.params.id]);
    if (!existing || !canSeeMeeting(existing, req.actorId)) return res.status(404).json({ message: 'ไม่พบการประชุมนี้' });
    if (!isOrganizer(existing, req.actorId) && !(await isSuperadminActor(req.actorId))) {
      return res.status(403).json({ message: 'แก้ไขหรือยกเลิกนัดได้เฉพาะผู้นัดประชุม' });
    }
    // ผู้นัดประชุม (ผู้ใช้ 29 ธ.ค.): the organizer (or Super Admin) hands the meeting to another active account.
    if (typeof m.createdBy === 'string' && m.createdBy && m.createdBy !== existing.created_by) {
      if (!(await isActiveAccount(m.createdBy))) return res.status(400).json({ message: 'บัญชีนี้ถูกปิดใช้งานแล้ว เลือกคนอื่น' });
      fields.push('created_by = ?'); values.push(m.createdBy);
    }
    if (Array.isArray(m.coOrganizerIds)) {
      const mainId = typeof m.createdBy === 'string' && m.createdBy ? m.createdBy : existing.created_by ?? '';
      const co = await cleanCoOrganizers(m.coOrganizerIds, mainId);
      fields.push('co_organizer_ids = ?'); values.push(co.length ? JSON.stringify(co) : null);
      // ...and keep every co-organizer on the attendee list.
      const at = fields.indexOf('attendee_ids = ?');
      const base: string[] = at >= 0 ? (values[at] ? JSON.parse(values[at] as string) as string[] : [])
        : existing.attendee_ids ? JSON.parse(existing.attendee_ids) as string[] : [];
      const merged = [...new Set([...base, ...co])];
      if (at >= 0) values[at] = merged.length ? JSON.stringify(merged) : null;
      else if (merged.length !== base.length) { fields.push('attendee_ids = ?'); values.push(JSON.stringify(merged)); }
    }
    // ส่วนตัว/สาธารณะ: the creator only · a meeting tied to a project is always public.
    const nextProject = 'projectId' in m ? m.projectId || null : existing.project_id;
    if ('visibility' in m) {
      if (!isOrganizer(existing, req.actorId)) return res.status(403).json({ message: 'เปลี่ยนเป็นส่วนตัว/สาธารณะได้เฉพาะผู้นัดประชุม' });
      if (m.visibility === 'private' && nextProject) return res.status(400).json({ message: 'ประชุมในโครงการตั้งเป็นส่วนตัวไม่ได้' });
      fields.push('visibility = ?'); values.push(m.visibility === 'private' ? 'private' : 'public');
    } else if (nextProject && existing.visibility === 'private') {
      fields.push('visibility = ?'); values.push('public');
    }
    // Re-check the project/task pairing against whatever the meeting will look like after this edit.
    if ('projectId' in m || 'taskId' in m) {
      const nextProjectId = 'projectId' in m ? m.projectId || null : existing.project_id;
      const nextTaskId = 'taskId' in m ? m.taskId || null : existing.task_id;
      const linkError = await meetingLinkError(nextProjectId, nextTaskId);
      if (linkError) return res.status(400).json({ message: linkError });
    }

    fields.push('updated_at = ?');
    values.push(nowBangkokDateTime());
    const newDate = typeof m.date === 'string' && m.date ? m.date : existing.date;
    const rebuild = ruleChange || (following && existing.series_id && newDate !== existing.date);
    let touchedSeries: string | null = null;

    await withTransaction(async (conn) => {
      await conn.query(`UPDATE meeting SET ${fields.join(', ')} WHERE id = ?`, [...values, existing.id]);
      if (following && existing.series_id && !rebuild) {
        // Same change on every later meeting of the series — never its date (each keeps its own day).
        const rest = fields.map((f, i) => [f, values[i]] as const).filter(([f]) => !f.startsWith('date ='));
        await conn.query(`UPDATE meeting SET ${rest.map(([f]) => f).join(', ')} WHERE series_id = ? AND date > ? AND status = 'scheduled'`,
          [...rest.map(([, v]) => v), existing.series_id, existing.date]);
        touchedSeries = existing.series_id;
      }
      if (rebuild) {
        const oldRule = existing.recurrence ? JSON.parse(existing.recurrence) as MeetingRecurrence : null;
        const rule = ruleChange ? sanitizeRecurrence(m.recurrence, newDate) : oldRule ? sanitizeRecurrence(oldRule, newDate) : null;
        if (existing.series_id) {
          // Later meetings of the old series go (kept if someone already wrote notes on one), and the earlier ones end the day before.
          await conn.query(`DELETE FROM meeting WHERE series_id = ? AND date > ? AND id <> ? AND notes IS NULL AND notes_file_ids IS NULL`, [existing.series_id, existing.date, existing.id]);
          const [earlier] = await conn.query<RowDataPacket[]>('SELECT id, recurrence FROM meeting WHERE series_id = ? AND date < ?', [existing.series_id, existing.date]);
          for (const e of earlier) {
            const r = e.recurrence ? { ...JSON.parse(e.recurrence), until: dayBefore(existing.date) } : null;
            await conn.query('UPDATE meeting SET recurrence = ? WHERE id = ?', [r ? JSON.stringify(r) : null, e.id]);
          }
          touchedSeries = existing.series_id;
        }
        const dates = rule ? occurrenceDates(newDate, rule) : [newDate];
        if (!dates.length) throw Object.assign(new Error('no dates'), { userMessage: 'ไม่มีวันประชุมในช่วงวันที่ที่เลือก' });
        const seriesId = rule && dates.length > 1 ? newId('MSERIES') : null;
        await conn.query('UPDATE meeting SET series_id = ?, recurrence = ?, date = ? WHERE id = ?', [seriesId, seriesId ? JSON.stringify(rule) : null, dates[0], existing.id]);
        if (seriesId) { await fillSeries(conn, existing.id, dates); touchedSeries = seriesId; }
      }
    });

    const [[row]] = await pool.query<MeetingRowDb[]>(`SELECT ${SELECT_FIELDS} FROM meeting WHERE id = ?`, [existing.id]);
    // When other meetings changed too, send the whole picture so the client can swap them in one go.
    if (touchedSeries || existing.series_id) {
      const ids = new Set([touchedSeries, existing.series_id, row.series_id].filter((x): x is string => !!x));
      const [all] = await pool.query<MeetingRowDb[]>(`SELECT ${SELECT_FIELDS} FROM meeting WHERE series_id IN (?)`, [[...ids]]);
      return res.json({ ...toMeeting(row), seriesMeetings: all.map(toMeeting), replacedSeriesIds: [...ids] });
    }
    res.json(toMeeting(row));
  } catch (err) {
    const userMessage = (err as { userMessage?: string }).userMessage;
    if (userMessage) return res.status(400).json({ message: userMessage });
    console.error('PUT /api/meetings/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ── บันทึกการประชุม (sql/061) — the creator and every attendee write it; "ส่งให้ผู้เข้าร่วม" notifies the rest. ──
const URL_RE = /^https?:\/\/\S+$/i;
meetingsRouter.put('/:id/notes', async (req, res) => {
  const me = req.actorId as string;
  const b = req.body ?? {};
  const notes = typeof b.notes === 'string' ? b.notes.trim() : '';
  const links = (Array.isArray(b.links) ? b.links : [])
    .map((l: unknown) => (typeof l === 'object' && l ? l as Record<string, unknown> : {}))
    .map((l: Record<string, unknown>) => ({ label: typeof l.label === 'string' ? l.label.trim().slice(0, 120) : '', url: typeof l.url === 'string' ? l.url.trim() : '' }))
    .filter((l: { url: string }) => l.url);
  const fileIds: string[] = Array.isArray(b.fileIds) ? b.fileIds.filter((x: unknown): x is string => typeof x === 'string') : [];
  if (notes.length > 20000) return res.status(400).json({ message: 'บันทึกยาวเกินไป' });
  if (links.length > 20 || fileIds.length > 20) return res.status(400).json({ message: 'แนบได้ไม่เกิน 20 รายการ' });
  if (links.some((l: { url: string }) => !URL_RE.test(l.url))) return res.status(400).json({ message: 'ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://' });
  try {
    const [[m]] = await pool.query<MeetingRowDb[]>('SELECT id, visibility, created_by, attendee_ids, status, notes_updated_by FROM meeting WHERE id = ?', [req.params.id]);
    if (!m || !canSeeMeeting(m, me)) return res.status(404).json({ message: 'ไม่พบการประชุมนี้' });
    if (!inMeeting(m, me) && !(await isSuperadminActor(me))) return res.status(403).json({ message: 'เขียนบันทึกได้เฉพาะคนนัดและผู้เข้าร่วม' });
    if (m.notes_updated_by && m.notes_updated_by !== me && !(await isSuperadminActor(me))) {
      return res.status(403).json({ message: 'แก้ไขได้เฉพาะผู้เขียนบันทึกนี้' });
    }
    if (m.status === 'cancelled') return res.status(409).json({ message: 'การประชุมนี้ถูกยกเลิกแล้ว' });
    if (fileIds.length) {
      const [docs] = await pool.query<RowDataPacket[]>('SELECT id FROM document WHERE id IN (?)', [fileIds]);
      if (docs.length !== new Set(fileIds).size) return res.status(400).json({ message: 'ไม่พบไฟล์บางไฟล์' });
    }
    await pool.query('UPDATE meeting SET notes = ?, notes_links = ?, notes_file_ids = ?, notes_updated_by = ?, notes_updated_at = ?, updated_at = ? WHERE id = ?',
      [notes || null, links.length ? JSON.stringify(links) : null, fileIds.length ? JSON.stringify([...new Set(fileIds)]) : null, me, nowBangkokDateTime(), nowBangkokDateTime(), m.id]);
    const [[row]] = await pool.query<MeetingRowDb[]>(`SELECT ${SELECT_FIELDS} FROM meeting WHERE id = ?`, [m.id]);
    res.json(toMeeting(row));
  } catch (err) {
    console.error('PUT /api/meetings/:id/notes failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

meetingsRouter.post('/:id/notes/send', async (req, res) => {
  const me = req.actorId as string;
  try {
    const [[m]] = await pool.query<MeetingRowDb[]>('SELECT id, title, project_id, visibility, created_by, attendee_ids, status, notes, notes_links, notes_file_ids FROM meeting WHERE id = ?', [req.params.id]);
    if (!m || !canSeeMeeting(m, me)) return res.status(404).json({ message: 'ไม่พบการประชุมนี้' });
    if (!inMeeting(m, me) && !(await isSuperadminActor(me))) return res.status(403).json({ message: 'ส่งบันทึกได้เฉพาะคนนัดและผู้เข้าร่วม' });
    if (m.status === 'cancelled') return res.status(409).json({ message: 'การประชุมนี้ถูกยกเลิกแล้ว' });
    if (!m.notes && !m.notes_links && !m.notes_file_ids) return res.status(409).json({ message: 'ยังไม่มีบันทึกการประชุม' });
    const now = nowBangkokDateTime();
    const memberPool = new Set([m.created_by, ...(m.attendee_ids ? JSON.parse(m.attendee_ids) as string[] : [])].filter((x): x is string => !!x));
    const rawTargets = (req.body as Record<string, unknown> | undefined)?.notifyEmployeeIds;
    const targets = Array.isArray(rawTargets)
      ? new Set(rawTargets.filter((x: unknown): x is string => typeof x === 'string' && memberPool.has(x)))
      : memberPool;
    for (const target of targets) {
      const nid = newId('notif');
      const message = `สรุปการประชุม "${m.title}" พร้อมแล้ว`;
      await pool.query(
        `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
         VALUES (?, ?, 'บันทึกการประชุม', ?, 'info', 'meeting', 'meeting', ?, FALSE, ?)`,
        [nid, target, message, m.id, now]);
      void sendLineForNotification({ id: nid, targetEmployeeId: target, title: 'บันทึกการประชุม', message, category: 'meeting', actorId: me });
    }
    await pool.query('UPDATE meeting SET notes_sent_at = ? WHERE id = ?', [now, m.id]);
    const [[row]] = await pool.query<MeetingRowDb[]>(`SELECT ${SELECT_FIELDS} FROM meeting WHERE id = ?`, [m.id]);
    res.json({ ...toMeeting(row), sentTo: targets.size });
  } catch (err) {
    console.error('POST /api/meetings/:id/notes/send failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ── บันทึกการประชุมแบบแยกตามผู้เขียน (sql/077) — add-only, 100% compatible with legacy meeting.notes ──
interface MeetingNoteEntryRowDb extends RowDataPacket {
  id: string;
  meeting_id: string;
  author_employee_id: string;
  body: string | null;
  links: string | null;
  file_ids: string | null;
  created_at: string;
  updated_at: string;
}

function toNoteEntry(r: MeetingNoteEntryRowDb) {
  return {
    id: r.id,
    meetingId: r.meeting_id,
    authorEmployeeId: r.author_employee_id,
    body: r.body ?? undefined,
    links: r.links ? JSON.parse(r.links) as { label: string; url: string }[] : [],
    fileIds: r.file_ids ? JSON.parse(r.file_ids) as string[] : [],
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function parseNoteEntryPayload(raw: Record<string, unknown>) {
  const body = typeof raw.body === 'string' ? raw.body.trim() : '';
  const links = (Array.isArray(raw.links) ? raw.links : [])
    .map((l: unknown) => (typeof l === 'object' && l ? l as Record<string, unknown> : {}))
    .map((l: Record<string, unknown>) => ({
      label: typeof l.label === 'string' ? l.label.trim().slice(0, 120) : '',
      url: typeof l.url === 'string' ? l.url.trim() : '',
    }))
    .filter((l) => l.url);
  const rawFileIds: string[] = Array.isArray(raw.fileIds)
    ? raw.fileIds.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0)
    : [];
  if (body.length > 20000) return { error: 'บันทึกยาวเกินไป' as const };
  if (links.length > 20 || rawFileIds.length > 20) return { error: 'แนบได้ไม่เกิน 20 รายการ' as const };
  if (links.some((l) => !URL_RE.test(l.url))) return { error: 'ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://' as const };
  const fileIds = [...new Set(rawFileIds)];
  if (!body && !links.length && !fileIds.length) {
    return { error: 'กรุณาใส่ข้อความ แนบลิงก์ หรือแนบไฟล์อย่างน้อย 1 รายการ' as const };
  }
  return { body, links, fileIds };
}

meetingsRouter.get('/:id/note-entries', async (req, res) => {
  try {
    const [[m]] = await pool.query<MeetingRowDb[]>(
      'SELECT id, visibility, created_by, attendee_ids FROM meeting WHERE id = ?',
      [req.params.id]
    );
    if (!m || !canSeeMeeting(m, req.actorId)) return res.status(404).json({ message: 'ไม่พบการประชุมนี้' });
    const [rows] = await pool.query<MeetingNoteEntryRowDb[]>(
      `SELECT id, meeting_id, author_employee_id, body, links, file_ids, created_at, updated_at
         FROM meeting_note_entry
        WHERE meeting_id = ?
        ORDER BY created_at ASC, id ASC`,
      [m.id]
    );
    // "เห็นแล้ว" under each note (sql/081) — missing table = no seen list, notes still load.
    const seen: { entry_id: string; employee_id: string; seen_at: string }[] = rows.length
      ? await pool.query<RowDataPacket[]>(
          'SELECT entry_id, employee_id, seen_at FROM meeting_note_seen WHERE entry_id IN (?) ORDER BY seen_at ASC', [rows.map((r) => r.id)],
        ).then(([s]) => s as { entry_id: string; employee_id: string; seen_at: string }[]).catch(() => [])
      : [];
    res.json(rows.map((r) => ({
      ...toNoteEntry(r),
      seenBy: seen.filter((s) => s.entry_id === r.id && String(s.employee_id) !== String(r.author_employee_id)).map((s) => ({ id: String(s.employee_id), at: s.seen_at })),
    })));
  } catch (err) {
    if (isMissingTableError(err)) return res.json([]);
    console.error('GET /api/meetings/:id/note-entries failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Opening the meeting: I've now seen every note in it (shown as "เห็นแล้ว" to everyone, like task updates).
meetingsRouter.post('/:id/note-entries/seen', async (req, res) => {
  try {
    const [[m]] = await pool.query<MeetingRowDb[]>('SELECT id, visibility, created_by, attendee_ids, notes, notes_links, notes_file_ids, notes_updated_by FROM meeting WHERE id = ?', [req.params.id]);
    if (!m || !canSeeMeeting(m, req.actorId)) return res.status(404).json({ message: 'ไม่พบการประชุมนี้' });
    await pool.query(
      `INSERT IGNORE INTO meeting_note_seen (entry_id, employee_id, seen_at)
         SELECT e.id, ?, NOW() FROM meeting_note_entry e WHERE e.meeting_id = ? AND e.author_employee_id <> ?`,
      [req.actorId, m.id, req.actorId],
    );
    // The old single note on the meeting row (before sql/077) — keyed "m:<meeting id>".
    const legacyKey = `m:${m.id}`;
    const hasLegacy = Boolean(m.notes || (m.notes_links && m.notes_links !== '[]') || (m.notes_file_ids && m.notes_file_ids !== '[]'));
    if (hasLegacy && m.notes_updated_by !== req.actorId) {
      await pool.query('INSERT IGNORE INTO meeting_note_seen (entry_id, employee_id, seen_at) VALUES (?, ?, NOW())', [legacyKey, req.actorId]);
    }
    const [legacy] = await pool.query<RowDataPacket[]>('SELECT employee_id, seen_at FROM meeting_note_seen WHERE entry_id = ? ORDER BY seen_at ASC', [legacyKey]);
    res.json({ ok: true, legacySeenBy: legacy.filter((s) => s.employee_id !== m.notes_updated_by).map((s) => ({ id: String(s.employee_id), at: s.seen_at })) });
  } catch (err) {
    if (isMissingTableError(err)) return res.json({ ok: true, legacySeenBy: [] });
    console.error('POST /api/meetings/:id/note-entries/seen failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

meetingsRouter.post('/:id/note-entries', async (req, res) => {
  const me = req.actorId as string;
  const b = (req.body ?? {}) as Record<string, unknown>;
  const parsed = parseNoteEntryPayload(b);
  if ('error' in parsed) return res.status(400).json({ message: parsed.error });
  const { body, links, fileIds } = parsed;
  const notify = b.notify === true;

  try {
    const [[m]] = await pool.query<MeetingRowDb[]>(
      'SELECT id, title, project_id, visibility, created_by, attendee_ids, status FROM meeting WHERE id = ?',
      [req.params.id]
    );
    if (!m || !canSeeMeeting(m, me)) return res.status(404).json({ message: 'ไม่พบการประชุมนี้' });
    if (!inMeeting(m, me) && !(await isSuperadminActor(me))) {
      return res.status(403).json({ message: 'เขียนบันทึกได้เฉพาะคนนัดและผู้เข้าร่วม' });
    }
    if (m.status === 'cancelled') return res.status(409).json({ message: 'การประชุมนี้ถูกยกเลิกแล้ว' });
    if (fileIds.length) {
      const [docs] = await pool.query<RowDataPacket[]>('SELECT id FROM document WHERE id IN (?)', [fileIds]);
      if (docs.length !== fileIds.length) return res.status(400).json({ message: 'ไม่พบไฟล์บางไฟล์' });
    }

    const id = newId('MNOTE');
    const now = nowBangkokDateTime();
    await pool.query(
      `INSERT INTO meeting_note_entry (id, meeting_id, author_employee_id, body, links, file_ids, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        m.id,
        me,
        body || null,
        links.length ? JSON.stringify(links) : null,
        fileIds.length ? JSON.stringify(fileIds) : null,
        now,
        now,
      ]
    );
    await pool.query(
      'UPDATE meeting SET notes_updated_by = ?, notes_updated_at = ?, updated_at = ? WHERE id = ?',
      [me, now, now, m.id]
    );

    let sentTo = 0;
    if (notify) {
      try {
        const [[actor]] = await pool.query<RowDataPacket[]>('SELECT name, nickname FROM employee WHERE id = ?', [me]);
        const actorLabel = actor?.nickname ? `${actor.name} (${actor.nickname})` : (actor?.name || me);
        const memberPool = new Set(
          [m.created_by, ...(m.attendee_ids ? JSON.parse(m.attendee_ids) as string[] : [])]
            .filter((x): x is string => !!x)
        );
        const targets = Array.isArray(b.notifyEmployeeIds)
          ? new Set(b.notifyEmployeeIds.filter((x: unknown): x is string => typeof x === 'string' && memberPool.has(x)))
          : memberPool;
        const message = `บันทึกการประชุม "${m.title}" เพิ่มเติมโดย ${actorLabel}`;
        for (const target of targets) {
          const nid = newId('notif');
          await pool.query(
            `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
             VALUES (?, ?, 'บันทึกการประชุม', ?, 'info', 'meeting', 'meeting', ?, FALSE, ?)`,
            [nid, target, message, m.id, now]
          );
          void sendLineForNotification({
            id: nid,
            targetEmployeeId: target,
            title: 'บันทึกการประชุม',
            message,
            category: 'meeting',
            actorId: me,
          });
        }
        sentTo = targets.size;
        await pool.query('UPDATE meeting SET notes_sent_at = ? WHERE id = ?', [now, m.id]);
      } catch (notifyErr) {
        console.error('POST /api/meetings/:id/note-entries notification failed:', notifyErr);
      }
    }

    // ผู้ใช้ 29 ธ.ค.: a project meeting's note also reaches the project's people who weren't in it — bell only, no LINE.
    if (m.project_id && m.visibility !== 'private') {
      try {
        const inIt = new Set([m.created_by, ...(m.attendee_ids ? JSON.parse(m.attendee_ids) as string[] : [])].filter(Boolean));
        const [[p]] = await pool.query<RowDataPacket[]>('SELECT title, owner_employee_ids, member_employee_ids FROM project WHERE id = ?', [m.project_id]);
        const parse = (v: unknown): string[] => { try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } };
        const team = [...new Set([...parse(p?.owner_employee_ids), ...parse(p?.member_employee_ids)])].filter((x) => x !== me && !inIt.has(x));
        if (team.length) {
          const [active] = await pool.query<RowDataPacket[]>(
            `SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.id IN (?) AND COALESCE(l.is_active, 1) = 1`, [team]);
          const [[actor]] = await pool.query<RowDataPacket[]>('SELECT name, nickname FROM employee WHERE id = ?', [me]);
          const who = actor?.nickname || actor?.name || me;
          const message = `"${m.title}"${p?.title ? ` · ${p.title}` : ''} · เขียนโดย ${who}`;
          for (const r of active) {
            await pool.query(
              `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
               VALUES (?, ?, 'มีบันทึกการประชุมในโครงการ', ?, 'info', 'meeting', 'meeting', ?, FALSE, ?)`,
              [newId('notif'), String(r.id), message, m.id, now]
            );
          }
        }
      } catch (teamErr) {
        console.error('POST /api/meetings/:id/note-entries project notice failed:', teamErr);
      }
    }

    const [[entryRow]] = await pool.query<MeetingNoteEntryRowDb[]>(
      'SELECT id, meeting_id, author_employee_id, body, links, file_ids, created_at, updated_at FROM meeting_note_entry WHERE id = ?',
      [id]
    );
    res.status(201).json({ entry: toNoteEntry(entryRow), sentTo });
  } catch (err) {
    console.error('POST /api/meetings/:id/note-entries failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

meetingsRouter.patch('/:id/note-entries/:entryId', async (req, res) => {
  const me = req.actorId as string;
  const parsed = parseNoteEntryPayload((req.body ?? {}) as Record<string, unknown>);
  if ('error' in parsed) return res.status(400).json({ message: parsed.error });
  const { body, links, fileIds } = parsed;

  try {
    const [[m]] = await pool.query<MeetingRowDb[]>(
      'SELECT id, visibility, created_by, attendee_ids, status FROM meeting WHERE id = ?',
      [req.params.id]
    );
    if (!m || !canSeeMeeting(m, me)) return res.status(404).json({ message: 'ไม่พบการประชุมนี้' });
    if (m.status === 'cancelled') return res.status(409).json({ message: 'การประชุมนี้ถูกยกเลิกแล้ว' });

    const [[existing]] = await pool.query<MeetingNoteEntryRowDb[]>(
      'SELECT id, meeting_id, author_employee_id FROM meeting_note_entry WHERE id = ? AND meeting_id = ?',
      [req.params.entryId, m.id]
    );
    if (!existing) return res.status(404).json({ message: 'ไม่พบบันทึกการประชุมนี้' });
    if (existing.author_employee_id !== me && !(await isSuperadminActor(me))) {
      return res.status(403).json({ message: 'แก้ไขได้เฉพาะผู้เขียนบันทึกนี้' });
    }
    if (fileIds.length) {
      const [docs] = await pool.query<RowDataPacket[]>('SELECT id FROM document WHERE id IN (?)', [fileIds]);
      if (docs.length !== fileIds.length) return res.status(400).json({ message: 'ไม่พบไฟล์บางไฟล์' });
    }

    const now = nowBangkokDateTime();
    await pool.query(
      'UPDATE meeting_note_entry SET body = ?, links = ?, file_ids = ?, updated_at = ? WHERE id = ? AND meeting_id = ?',
      [
        body || null,
        links.length ? JSON.stringify(links) : null,
        fileIds.length ? JSON.stringify(fileIds) : null,
        now,
        existing.id,
        m.id,
      ]
    );
    await pool.query(
      'UPDATE meeting SET notes_updated_by = ?, notes_updated_at = ?, updated_at = ? WHERE id = ?',
      [me, now, now, m.id]
    );

    const [[entryRow]] = await pool.query<MeetingNoteEntryRowDb[]>(
      'SELECT id, meeting_id, author_employee_id, body, links, file_ids, created_at, updated_at FROM meeting_note_entry WHERE id = ?',
      [existing.id]
    );
    res.json({ entry: toNoteEntry(entryRow) });
  } catch (err) {
    console.error('PATCH /api/meetings/:id/note-entries/:entryId failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

meetingsRouter.delete('/:id/note-entries/:entryId', async (req, res) => {
  const me = req.actorId as string;
  try {
    const [[m]] = await pool.query<MeetingRowDb[]>(
      'SELECT id, visibility, created_by, co_organizer_ids, attendee_ids FROM meeting WHERE id = ?',
      [req.params.id]
    );
    if (!m || !canSeeMeeting(m, me)) return res.status(404).json({ message: 'ไม่พบการประชุมนี้' });

    const [[existing]] = await pool.query<MeetingNoteEntryRowDb[]>(
      'SELECT id, meeting_id, author_employee_id FROM meeting_note_entry WHERE id = ? AND meeting_id = ?',
      [req.params.entryId, m.id]
    );
    if (!existing) return res.status(404).json({ message: 'ไม่พบบันทึกการประชุมนี้' });
    if (existing.author_employee_id !== me && !isOrganizer(m, me) && !(await isSuperadminActor(me))) {
      return res.status(403).json({ message: 'ลบได้เฉพาะผู้เขียนบันทึกหรือผู้สร้างนัด' });
    }

    await pool.query('DELETE FROM meeting_note_entry WHERE id = ? AND meeting_id = ?', [existing.id, m.id]);
    await pool.query('DELETE FROM meeting_note_seen WHERE entry_id = ?', [existing.id]).catch(() => {});
    res.json({ deleted: existing.id });
  } catch (err) {
    console.error('DELETE /api/meetings/:id/note-entries/:entryId failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

meetingsRouter.delete('/:id', async (req, res) => {
  try {
    // The app cancels a meeting by updating its status and never calls this route, so it can be strict:
    // only whoever created the meeting, or an admin / Super Admin / ผู้บริหาร, may remove one outright.
    const [[existing]] = await pool.query<RowDataPacket[]>('SELECT created_by, co_organizer_ids, visibility, attendee_ids FROM meeting WHERE id = ?', [req.params.id]);
    if (!existing || !canSeeMeeting(existing as unknown as SeeRow, req.actorId)) return res.status(404).json({ message: 'ไม่พบการประชุมนี้' });
    const isCreator = isOrganizer(existing as { created_by: string | null; co_organizer_ids?: string | null }, req.actorId);
    if (!isCreator && !(await isEmployeeManagerActor(req.actorId))) {
      return res.status(403).json({ message: 'ลบการประชุมได้เฉพาะผู้สร้างนัดหรือแอดมิน' });
    }
    await pool.query(
      'DELETE FROM meeting_note_seen WHERE entry_id = ? OR entry_id IN (SELECT id FROM meeting_note_entry WHERE meeting_id = ?)',
      [`m:${req.params.id}`, req.params.id],
    ).catch(() => {});
    await pool.query('DELETE FROM meeting_note_entry WHERE meeting_id = ?', [req.params.id]).catch((err) => {
      if (!isMissingTableError(err)) throw err;
    });
    await pool.query('DELETE FROM meeting WHERE id = ?', [req.params.id]);
    res.status(204).end();
  } catch (err) {
    console.error('DELETE /api/meetings/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});
