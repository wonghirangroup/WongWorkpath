import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool, withTransaction } from '../db.ts';
import { sendLineForNotification } from '../lib/line.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { newId } from '../lib/ids.ts';
import { isExecutiveActor, canOverrideActor } from '../lib/ownership.ts';
import { isApprovalGated } from '../lib/projectApproval.ts';
import { cleanRequirement, parseRequirement, richTextToPlain } from '../../src/data/requirementContent.ts';

// Phase ของโครงการ (ข้อ 5, sql/060) — mounted on /api/projects next to projectsRouter.
//  · ปิด Phase: the owner (or an executive), no approval. Done/deleted tasks are filed under that phase
//    (phase_no), unfinished ones carry on into the next one by themselves.
//  · จด requirement: anyone on the team (or an executive) — the owner picks which ones start the next phase.
//  · เริ่ม Phase ถัดไป: the picked requirements become tasks.
// Ending the whole project still goes to an executive (project-approvals close_request).
export const projectPhasesRouter = Router();

const SERVER_ERROR = { message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' };

interface PhaseProject { id: string; title: string; status: string; start_date: string | null; created_at: string; owners: string[]; members: string[] }
async function loadProject(id: string): Promise<PhaseProject | null> {
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT id, title, status, owner_employee_ids, member_employee_ids, start_date, created_at FROM project WHERE id = ?', [id]);
  if (!p) return null;
  return {
    id: p.id, title: p.title, status: p.status, start_date: p.start_date ?? null, created_at: p.created_at,
    owners: p.owner_employee_ids ? JSON.parse(p.owner_employee_ids) : [],
    members: p.member_employee_ids ? JSON.parse(p.member_employee_ids) : [],
  };
}

// Where the project is: the phase now running (open) or, after a close, the one waiting to start.
async function phaseState(projectId: string) {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM project_phase WHERE project_id = ? ORDER BY phase_no', [projectId]);
  const last = rows[rows.length - 1];
  if (!last) return { rows, current: 1, open: true };
  return last.closed_at ? { rows, current: Number(last.phase_no) + 1, open: false } : { rows, current: Number(last.phase_no), open: true };
}

async function notifyTeam(p: { id: string; owners: string[]; members: string[] }, me: string, title: string, message: string) {
  const now = nowBangkokDateTime();
  for (const target of new Set([...p.owners, ...p.members].filter((x) => x && x !== me))) {
    const nid = newId('notif');
    await pool.query(
      `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
       VALUES (?, ?, ?, ?, 'info', 'assignment', 'project', ?, FALSE, ?)`,
      [nid, target, title, message, p.id, now]);
    void sendLineForNotification({ id: nid, targetEmployeeId: target, title, message, category: 'assignment', actorId: me });
  }
}

projectPhasesRouter.get('/:id/phases', async (req, res) => {
  try {
    const p = await loadProject(req.params.id);
    if (!p) return res.status(404).json({ message: 'ไม่พบโครงการ' });
    const st = await phaseState(p.id);
    const [reqs] = await pool.query<RowDataPacket[]>('SELECT * FROM project_requirement WHERE project_id = ? ORDER BY created_at', [p.id]);
    const [counts] = await pool.query<RowDataPacket[]>(
      `SELECT phase_no, COUNT(*) n, SUM(status = 'done') d FROM project_task WHERE project_id = ? AND parent_task_id IS NULL AND phase_no IS NOT NULL GROUP BY phase_no`, [p.id]);
    const countOf = new Map(counts.map((c) => [Number(c.phase_no), { tasks: Number(c.n), done: Number(c.d) }]));
    const phases = st.rows.map((r) => ({
      no: Number(r.phase_no), startedAt: r.started_at, closedAt: r.closed_at ?? undefined, closedBy: r.closed_by ?? undefined,
      summary: r.summary ?? undefined, carriedOver: r.carried_over ?? undefined,
      requirements: reqs.filter((q) => Number(q.used_phase_no) === Number(r.phase_no)).map((q) => parseRequirement(q.text).title),
      ...(countOf.get(Number(r.phase_no)) ?? { tasks: 0, done: 0 }),
    }));
    // Phase 1 before anything was saved: it started with the project.
    if (phases.length === 0) phases.push({ no: 1, startedAt: p.start_date ?? p.created_at, closedAt: undefined, closedBy: undefined, summary: undefined, carriedOver: undefined, requirements: [], tasks: 0, done: 0 });
    res.json({
      current: st.current, open: st.open, phases,
      // text = the title (older pages) · title/body/links/fileIds = the full requirement (แบบ e-Learning, 2569-12-09)
      requirements: reqs.map((q) => { const c = parseRequirement(q.text); return { id: q.id, text: c.title, ...c, createdBy: q.created_by ?? undefined, createdAt: q.created_at, usedPhaseNo: q.used_phase_no ?? undefined }; }),
    });
  } catch (err) {
    console.error('GET /api/projects/:id/phases failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

projectPhasesRouter.post('/:id/phases/close', async (req, res) => {
  const me = req.actorId as string;
  const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
  try {
    const p = await loadProject(req.params.id);
    if (!p) return res.status(404).json({ message: 'ไม่พบโครงการ' });
    if (!p.owners.includes(me) && !(await isExecutiveActor(me))) return res.status(403).json({ message: 'เฉพาะเจ้าของโครงการหรือผู้บริหาร' });
    if (isApprovalGated(p.status) || ['completed', 'cancelled', 'pending_close'].includes(p.status)) return res.status(409).json({ message: 'ปิด Phase ได้เฉพาะโครงการที่กำลังดำเนินการ' });
    if (!summary) return res.status(400).json({ message: 'กรุณาเขียนสรุป Phase' });
    const st = await phaseState(p.id);
    if (!st.open) return res.status(409).json({ message: `ปิด Phase ${st.current - 1} ไปแล้ว · เริ่ม Phase ${st.current} ก่อน` });
    const now = nowBangkokDateTime();
    let carried = 0;
    await withTransaction(async (conn) => {
      if (st.rows.length === 0) {
        await conn.query('INSERT INTO project_phase (id, project_id, phase_no, started_at) VALUES (?, ?, 1, ?)', [newId('PHASE'), p.id, p.start_date ? `${String(p.start_date).slice(0, 10)} 00:00:00` : p.created_at]);
      }
      // Finished (or deleted) work is filed under this phase · the rest carries on.
      await conn.query(`UPDATE project_task SET phase_no = ? WHERE project_id = ? AND phase_no IS NULL AND status IN ('done', 'cancelled')`, [st.current, p.id]);
      const [[open]] = await conn.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM project_task WHERE project_id = ? AND phase_no IS NULL AND parent_task_id IS NULL`, [p.id]);
      carried = Number(open.n);
      await conn.query('UPDATE project_phase SET closed_at = ?, closed_by = ?, summary = ?, carried_over = ? WHERE project_id = ? AND phase_no = ?', [now, me, summary, carried, p.id, st.current]);
    });
    await notifyTeam(p, me, `ปิด Phase ${st.current} แล้ว`, `โครงการ "${p.title}"${carried ? ` · ยก ${carried} งานไป Phase ถัดไป` : ''}`);
    res.json({ closed: st.current, carriedOver: carried });
  } catch (err) {
    console.error('POST /api/projects/:id/phases/close failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

projectPhasesRouter.post('/:id/phases/start', async (req, res) => {
  const me = req.actorId as string;
  const ids: string[] = Array.isArray(req.body?.requirementIds) ? req.body.requirementIds.filter((x: unknown): x is string => typeof x === 'string') : [];
  try {
    const p = await loadProject(req.params.id);
    if (!p) return res.status(404).json({ message: 'ไม่พบโครงการ' });
    if (!p.owners.includes(me) && !(await isExecutiveActor(me))) return res.status(403).json({ message: 'เฉพาะเจ้าของโครงการหรือผู้บริหาร' });
    if (isApprovalGated(p.status) || ['completed', 'cancelled', 'pending_close'].includes(p.status)) return res.status(409).json({ message: 'เริ่ม Phase ได้เฉพาะโครงการที่กำลังดำเนินการ' });
    const st = await phaseState(p.id);
    if (st.open) return res.status(409).json({ message: `Phase ${st.current} ยังไม่ได้ปิด` });
    const [picked] = ids.length
      ? await pool.query<RowDataPacket[]>('SELECT id, text FROM project_requirement WHERE project_id = ? AND used_phase_no IS NULL AND id IN (?)', [p.id, ids])
      : [[] as RowDataPacket[]];
    if (picked.length !== ids.length) return res.status(400).json({ message: 'requirement บางรายการถูกใช้ไปแล้วหรือไม่มีอยู่' });
    const now = nowBangkokDateTime();
    await withTransaction(async (conn) => {
      await conn.query('INSERT INTO project_phase (id, project_id, phase_no, started_at) VALUES (?, ?, ?, ?)', [newId('PHASE'), p.id, st.current, now]);
      for (const q of picked) {
        // A requirement becomes a task with nobody on it yet — the owner assigns it from the task list.
        // Its details (and links) become the task's description; the files stay in the project's Drive.
        const tid = newId('PTASK');
        const c = parseRequirement(q.text);
        const desc = [richTextToPlain(c.body), ...c.links.map((l) => (l.label ? `${l.label}: ${l.url}` : l.url))].filter(Boolean).join(String.fromCharCode(10)) || null;
        await conn.query(
          `INSERT INTO project_task (id, project_id, title, description, status, creator_employee_id, progress, visibility, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'todo', ?, 0, 'public', ?, ?)`, [tid, p.id, c.title.slice(0, 255), desc, me, now, now]);
        await conn.query('INSERT INTO task_event (id, task_id, actor_id, kind, note, data, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?)', [newId('TEV'), tid, me, 'created', JSON.stringify({ ids: [] }), now]);
      }
      if (picked.length) await conn.query('UPDATE project_requirement SET used_phase_no = ? WHERE id IN (?)', [st.current, picked.map((q) => q.id)]);
    });
    await notifyTeam(p, me, `เริ่ม Phase ${st.current} แล้ว`, `โครงการ "${p.title}"${picked.length ? ` · งานใหม่จาก requirement ${picked.length} งาน` : ''}`);
    res.json({ started: st.current, tasksCreated: picked.length });
  } catch (err) {
    console.error('POST /api/projects/:id/phases/start failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

projectPhasesRouter.post('/:id/requirements', async (req, res) => {
  const me = req.actorId as string;
  const cleaned = cleanRequirement(req.body);
  try {
    const p = await loadProject(req.params.id);
    if (!p) return res.status(404).json({ message: 'ไม่พบโครงการ' });
    if (![...p.owners, ...p.members].includes(me) && !(await isExecutiveActor(me))) return res.status(403).json({ message: 'เฉพาะทีมโครงการ' });
    if (!cleaned.ok) return res.status(400).json({ message: (cleaned as { message: string }).message });
    const id = newId('PREQ');
    const now = nowBangkokDateTime();
    await pool.query('INSERT INTO project_requirement (id, project_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)', [id, p.id, cleaned.stored, me, now]);
    res.status(201).json({ id, text: cleaned.value.title, ...cleaned.value, createdBy: me, createdAt: now });
  } catch (err) {
    console.error('POST /api/projects/:id/requirements failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

// Removing a note that hasn't been used yet: whoever wrote it, an owner, or an executive.
projectPhasesRouter.delete('/:id/requirements/:reqId', async (req, res) => {
  const me = req.actorId as string;
  try {
    const p = await loadProject(req.params.id);
    if (!p) return res.status(404).json({ message: 'ไม่พบโครงการ' });
    const [[q]] = await pool.query<RowDataPacket[]>('SELECT created_by, used_phase_no FROM project_requirement WHERE id = ? AND project_id = ?', [req.params.reqId, p.id]);
    if (!q) return res.status(404).json({ message: 'ไม่พบ requirement' });
    if (q.created_by !== me && !p.owners.includes(me) && !(await canOverrideActor(me))) return res.status(403).json({ message: 'ลบได้เฉพาะคนจดหรือเจ้าของโครงการ' });
    if (q.used_phase_no !== null) return res.status(409).json({ message: 'requirement นี้ถูกใช้ไปแล้ว' });
    await pool.query('DELETE FROM project_requirement WHERE id = ?', [req.params.reqId]);
    res.status(204).end();
  } catch (err) {
    console.error('DELETE /api/projects/:id/requirements/:reqId failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});
