import { Router, type Request, type Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { signLineState, verifyLineState } from '../lib/auth.ts';
import { LINE_TOPICS, isLineTopic, lineConfigured, parseMutedTopics, pushLineText, verifyLineIdToken, webBase } from '../lib/line.ts';

// เชื่อม LINE (Settings → การแจ้งเตือน): LINE Login gives us the person's LINE user id (bot_prompt=aggressive also
// offers to add the company OA as a friend, which the bot needs to reach them). Everything is the caller's own.

export const lineRouter = Router();
const SERVER_ERROR = { message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' };
const loginConfigured = () => !!(process.env.LINE_LOGIN_CHANNEL_ID && process.env.LINE_LOGIN_CHANNEL_SECRET && process.env.LINE_LOGIN_CALLBACK_URL);

lineRouter.get('/status', async (req, res) => {
  try {
    const [[e]] = await pool.query<RowDataPacket[]>('SELECT line_user_id, line_linked_at, line_muted_topics FROM employee WHERE id = ?', [req.actorId]);
    res.json({
      available: lineConfigured() && loginConfigured(),
      linked: !!e?.line_user_id,
      linkedAt: e?.line_linked_at ?? null,
      topics: LINE_TOPICS,
      mutedTopics: parseMutedTopics(e?.line_muted_topics),
    });
  } catch (err) {
    console.error('GET /api/line/status failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

// Where the browser goes to start linking.
lineRouter.get('/login-url', (req, res) => {
  if (!loginConfigured()) return res.status(503).json({ message: 'ยังไม่ได้ตั้งค่า LINE Login บนเซิร์ฟเวอร์' });
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.LINE_LOGIN_CHANNEL_ID!,
    redirect_uri: process.env.LINE_LOGIN_CALLBACK_URL!,
    state: signLineState(req.actorId as string),
    scope: 'profile openid',
    bot_prompt: 'aggressive',
  });
  res.json({ url: `https://access.line.me/oauth2/v2.1/authorize?${q}` });
});

lineRouter.delete('/link', async (req, res) => {
  try {
    await pool.query('UPDATE employee SET line_user_id = NULL, line_linked_at = NULL WHERE id = ?', [req.actorId]);
    res.json({ linked: false });
  } catch (err) {
    console.error('DELETE /api/line/link failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

lineRouter.put('/topics', async (req, res) => {
  const raw: unknown[] = Array.isArray(req.body?.mutedTopics) ? req.body.mutedTopics : [];
  const muted = [...new Set(raw.filter(isLineTopic))];
  try {
    await pool.query('UPDATE employee SET line_muted_topics = ? WHERE id = ?', [muted.length ? JSON.stringify(muted) : null, req.actorId]);
    res.json({ mutedTopics: muted });
  } catch (err) {
    console.error('PUT /api/line/topics failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

// First time from the rich menu: the person signed in with their password inside LIFF — link the LINE account the LIFF
// page vouches for, so next time the rich menu signs them in straight away.
lineRouter.post('/link-liff', async (req, res) => {
  const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken : '';
  try {
    const lineUserId = await verifyLineIdToken(idToken);
    if (!lineUserId) return res.status(401).json({ message: 'ยืนยันตัวตนกับ LINE ไม่สำเร็จ' });
    await pool.query('UPDATE employee SET line_user_id = NULL, line_linked_at = NULL WHERE line_user_id = ? AND id <> ?', [lineUserId, req.actorId]);
    await pool.query('UPDATE employee SET line_user_id = ?, line_linked_at = ? WHERE id = ?', [lineUserId, nowBangkokDateTime(), req.actorId]);
    res.json({ linked: true });
  } catch (err) {
    console.error('POST /api/line/link-liff failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

// "ส่งข้อความทดสอบ" — proves the link works end to end.
lineRouter.post('/test', async (req, res) => {
  try {
    const [[e]] = await pool.query<RowDataPacket[]>('SELECT line_user_id FROM employee WHERE id = ?', [req.actorId]);
    if (!e?.line_user_id) return res.status(409).json({ message: 'ยังไม่ได้เชื่อม LINE' });
    const ok = await pushLineText(e.line_user_id, `ทดสอบการแจ้งเตือนจาก Wong Workpath\nเชื่อม LINE สำเร็จแล้ว จะได้รับแจ้งเตือนงานทางนี้\n\n${webBase()}`);
    if (!ok) return res.status(502).json({ message: 'ส่งไม่สำเร็จ · ตรวจว่าแอดเพื่อน LINE OA ของบริษัทแล้ว' });
    res.json({ sent: true });
  } catch (err) {
    console.error('POST /api/line/test failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

// Public (mounted before requireAuth): LINE sends the browser back here with ?code&state.
export async function lineCallback(req: Request, res: Response) {
  const back = (result: string) => res.redirect(`${webBase()}/settings?line=${result}`);
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  if (req.query.error) return back('cancelled');
  const employeeId = verifyLineState(state);
  if (!code || !employeeId || !loginConfigured()) return back('error');
  try {
    const tokenRes = await fetch('https://api.line.me/oauth2/v2.1/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: process.env.LINE_LOGIN_CALLBACK_URL!, client_id: process.env.LINE_LOGIN_CHANNEL_ID!, client_secret: process.env.LINE_LOGIN_CHANNEL_SECRET! }),
    });
    const token = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !token.id_token) { console.error('LINE token exchange failed:', tokenRes.status); return back('error'); }
    // LINE verifies the id token for us (signature, audience, expiry) and hands back the user id in `sub`.
    const verifyRes = await fetch('https://api.line.me/oauth2/v2.1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token: token.id_token, client_id: process.env.LINE_LOGIN_CHANNEL_ID! }),
    });
    const idt = await verifyRes.json().catch(() => ({}));
    const lineUserId = typeof idt.sub === 'string' ? idt.sub : '';
    if (!verifyRes.ok || !lineUserId) { console.error('LINE id token verify failed:', verifyRes.status); return back('error'); }
    // One LINE account ↔ one employee: linking it here releases it from anyone else first.
    await pool.query('UPDATE employee SET line_user_id = NULL, line_linked_at = NULL WHERE line_user_id = ? AND id <> ?', [lineUserId, employeeId]);
    await pool.query('UPDATE employee SET line_user_id = ?, line_linked_at = ? WHERE id = ?', [lineUserId, nowBangkokDateTime(), employeeId]);
    return back('linked');
  } catch (err) {
    console.error('LINE callback failed:', err);
    return back('error');
  }
}
