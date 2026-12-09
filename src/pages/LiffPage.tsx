import { FormEvent, useEffect, useState } from 'react';
import { getAuthToken, linkLineFromLiff, liffLoginRequest, loginRequest, setAuthToken } from '../lib/api';
import mark from '../assets/synczag-mark.png';

// เปิดจาก rich menu ของ LINE OA (3 ธ.ค. 2569): https://liff.line.me/<LIFF_ID>?to=/tasks → here, inside LINE.
// 1) LINE vouches for who this is (LIFF ID token) → the server signs in whoever linked that LINE account — no password.
// 2) Not linked yet → sign in with username/password ONCE → this LINE account gets linked → next time it's instant.
// The LIFF ID isn't a secret (it's in every rich-menu link); the server checks every token with LINE itself.

const LIFF_ID = '2012959175-JJGhiVzA';
const SDK = 'https://static.line-scdn.net/liff/edge/2/sdk.js';

interface Liff {
  init(o: { liffId: string }): Promise<void>;
  isLoggedIn(): boolean;
  login(o?: { redirectUri?: string }): void;
  getIDToken(): string | null;
  logout(): void;
}
declare global { interface Window { liff?: Liff } }

function loadSdk(): Promise<Liff> {
  if (window.liff) return Promise.resolve(window.liff);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SDK; s.async = true;
    s.onload = () => (window.liff ? resolve(window.liff) : reject(new Error('no liff')));
    s.onerror = () => reject(new Error('load failed'));
    document.head.appendChild(s);
  });
}
// Only paths inside this site (never //other-site or https://…).
// LINE may hand the query over as liff.state ("?to=…") on the first load, before the SDK rewrites the URL.
const target = () => {
  const q = new URLSearchParams(window.location.search);
  const state = q.get('liff.state') ?? '';
  let saved: string | null = null;
  try { saved = sessionStorage.getItem('liff_to'); } catch { /* ignore */ }
  // Remembered by main.tsx on the first load — phones' LIFF redirects may have dropped it from the URL since.
  const to = q.get('to') ?? new URLSearchParams(state.slice(state.indexOf('?') + 1)).get('to') ?? saved ?? '/';
  return to.startsWith('/') && !to.startsWith('//') ? to : '/';
};
// LINE keeps the LIFF login between visits but its ID token expires (~1 hour) — reopening the page later hands over
// a stale one and LINE's own check says no (the red "ยืนยันตัวตนกับ LINE ไม่สำเร็จ"). Log out of LIFF and in again ONCE
// to get a fresh token; the flag stops a loop if LINE keeps refusing.
const RELOGIN = 'liff_relogin';
function tokenExpired(token: string): boolean {
  try {
    const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
    return typeof p.exp === 'number' && p.exp * 1000 < Date.now() + 60_000;
  } catch { return false; }
}
function reloginOnce(liff: Liff): boolean {
  try { if (sessionStorage.getItem(RELOGIN)) return false; sessionStorage.setItem(RELOGIN, '1'); } catch { return false; }
  liff.logout();
  liff.login({ redirectUri: window.location.href });
  return true;
}
const go = () => {
  try { sessionStorage.removeItem(RELOGIN); } catch { /* ignore */ }
  const to = target();
  try { sessionStorage.removeItem('liff_to'); } catch { /* ignore */ }
  window.location.replace(to);
};

export default function LiffPage() {
  const [stage, setStage] = useState<'loading' | 'form' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [idToken, setIdToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const liff = await loadSdk();
        await liff.init({ liffId: LIFF_ID });
        if (!liff.isLoggedIn()) { liff.login({ redirectUri: window.location.href }); return; }
        const token = liff.getIDToken();
        if (!token || tokenExpired(token)) { if (reloginOnce(liff)) return; }
        if (!token) throw new Error('no id token');
        setIdToken(token);
        const r = await liffLoginRequest(token);
        if ('result' in r) { setAuthToken(r.result.token); go(); return; }
        if (!r.notLinked) {
          if (reloginOnce(liff)) return; // LINE refused the token — fetch a fresh one and try again
          // Still refused, but this browser is already signed in to the site → just carry on to the page.
          if (getAuthToken()) { go(); return; }
          setMessage(r.message); setStage('error'); return;
        }
        // Already signed in on this browser (but LINE not linked yet) → link it and carry on.
        if (getAuthToken()) {
          try { await linkLineFromLiff(token); go(); return; } catch { /* session expired — fall through to the form */ }
        }
        setStage('form');
      } catch {
        setMessage('เปิดผ่าน LINE ไม่สำเร็จ กรุณาลองใหม่ หรือเปิดเว็บ workpath.wonghiran.com โดยตรง');
        setStage('error');
      }
    })();
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setMessage('');
    try {
      const res = await loginRequest(username.trim(), password);
      setAuthToken(res.token);
      await linkLineFromLiff(idToken);
      go();
    } catch (err) {
      setMessage(err instanceof Error && err.message ? err.message : 'เข้าสู่ระบบไม่สำเร็จ');
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh bg-canvas flex items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm bg-white rounded-2xl border border-line shadow-card p-6 text-center">
        <img src={mark} alt="" className="w-14 h-14 mx-auto mb-3 object-contain" />
        <h1 className="text-[19px] font-bold text-ink">Wong Workpath</h1>
        {stage === 'loading' && <p className="mt-2 text-[13.5px] text-ink-3">กำลังเข้าสู่ระบบผ่าน LINE…</p>}
        {stage === 'error' && <p role="alert" className="mt-3 text-[13.5px] text-[#B42318]">{message}</p>}
        {stage === 'form' && (
          <form onSubmit={submit} className="mt-3 text-left space-y-3">
            <p className="text-[13px] text-ink-2 text-center">ครั้งแรกเท่านั้น: เข้าสู่ระบบเพื่อเชื่อม LINE ครั้งต่อไปกดเมนูแล้วเข้าได้เลย</p>
            <input id="liff-username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ชื่อผู้ใช้"
              className="w-full h-11 px-3.5 rounded-xl border border-line-2 text-[16px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
            <input id="liff-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="รหัสผ่าน"
              className="w-full h-11 px-3.5 rounded-xl border border-line-2 text-[16px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
            {message && <p role="alert" className="text-[13px] text-[#B42318]">{message}</p>}
            <button type="submit" disabled={busy || !username.trim() || !password}
              className="w-full h-11 rounded-xl bg-[#06C755] hover:bg-[#05B34C] text-white text-[15px] font-semibold cursor-pointer disabled:opacity-60">
              {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบและเชื่อม LINE'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
