import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import './index.css';

// LINE (LIFF) may open the site at its root — with ?liff.state=… on the first hop, or ?to=… after the LIFF SDK's own
// redirect — depending on the LIFF Endpoint URL set in LINE Developers. Either way, hand it to /liff, which signs in
// through LINE and then goes to `to` (e.g. the notification's reading page) instead of the home page.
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="app">
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
