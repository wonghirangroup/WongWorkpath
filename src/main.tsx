import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import './index.css';

// LINE (LIFF) may open the site at its root — with ?liff.state=… on the first hop, or ?to=… after the LIFF SDK's own
// redirect — depending on the LIFF Endpoint URL set in LINE Developers. Either way, hand it to /liff, which signs in
// through LINE and then goes to `to` (e.g. the notification's reading page) instead of the home page.
{
  const { pathname, search } = window.location;
  const q = new URLSearchParams(search);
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
