import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { NostrProvider } from './context/NostrContext';
import App, { preloadRoute } from './App';
import './styles/design-tokens.css';
import './index.css';
import './styles/mobile.css';
import { trackVisualViewport } from './lib/mobile/viewport';

// The first route's chunk is loaded before the first render, so it paints without a Suspense fallback and without
// React 19's 300 ms fallback throttle (lib/routeChunks.ts). index.html's placeholder shows meanwhile. Capped: a slow
// or failed chunk still renders, and then suspends or reaches the ErrorBoundary as before.
trackVisualViewport(window.visualViewport, document.documentElement, (fn) =>
  requestAnimationFrame(fn)
);

const root = ReactDOM.createRoot(document.getElementById('root')!);
const signedIn = !!localStorage.getItem('mynostrspace_pubkey');
Promise.race([
  preloadRoute(window.location.pathname, signedIn),
  new Promise((r) => setTimeout(r, 3000)),
]).then(() =>
  root.render(
    <React.StrictMode>
      <NostrProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/*" element={<App />} />
          </Routes>
        </BrowserRouter>
      </NostrProvider>
    </React.StrictMode>
  )
);
