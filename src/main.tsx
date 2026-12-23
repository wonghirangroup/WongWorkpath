import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import './index.css';
import './lib/installApp'; // catches the browser's install offer before React mounts
import { installTaskPrefetch } from './lib/taskDetailCache';
installTaskPrefetch(); // point at a task row → its popup starts loading before the click

// LINE (LIFF) may open the site at its root — with ?liff.state=… on the first hop, or ?to=… after the LIFF SDK's own
// redirect — depending on the LIFF Endpoint URL set in LINE Developers. Either way, hand it to /liff, which signs in
// through LINE and then goes to `to` (e.g. the notification's reading page) instead of the home page.
// iPhone/iPad zoom the page in when a field with text under 16px is tapped (comment box, popups) and leave it zoomed
// (ผู้ใช้ 2569-12-08: ไม่อยากให้ขยายเองตอนพิมพ์). maximum-scale=1 stops that auto-zoom; iOS still allows pinch-zoom with
// it, so only iOS gets it — on Android it would block pinch-zoom, and Android doesn't auto-zoom anyway.
// Android (ผู้ใช้ 23 ธ.ค. 2569: หน่วงกว่า iPhone): live blur under fixed glass bars is heavy for many Android GPUs while
// the page scrolls — index.css swaps it for a near-solid white there (html.lite-glass). iPhone keeps the glass.
if (/Android/i.test(navigator.userAgent)) document.documentElement.classList.add('lite-glass');
if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1');
}

// The LIFF SDK's own redirects on phones can drop the query, so the destination is also remembered for this tab
// (sessionStorage 'liff_to') the moment it is first seen — LiffPage falls back to it.
{
  const { pathname, search } = window.location;
  const q = new URLSearchParams(search);
  const state = q.get('liff.state') ?? '';
  const to = q.get('to') ?? (state ? new URLSearchParams(state.slice(state.indexOf('?') + 1)).get('to') : null);
  if (to && (pathname === '/liff' || pathname === '/' || q.has('liff.state'))) {
    try { sessionStorage.setItem('liff_to', to); } catch { /* private mode — the URL still carries it */ }
  }
  if (pathname !== '/liff' && (q.has('liff.state') || (pathname === '/' && q.has('to')))) {
    window.history.replaceState(null, '', `/liff${search}`);
  }
}

// PWA: lets phones/computers install the site as an app (public/sw.js). Production only — in dev it would cache Vite files.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* not installable here — the site still works */ });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="app">
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
