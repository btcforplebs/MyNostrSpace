import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** The dev server injects an inline React-refresh preamble and uses eval for HMR, which the production CSP (meta tag,
 *  security.js) forbids: in `vite` dev only, the meta tag's script-src is widened. The built index.html keeps it. */
const devCsp = (): Plugin => ({
  name: 'dev-csp',
  apply: 'serve',
  transformIndexHtml: (html) =>
    html
      .replace("script-src 'self'", "script-src 'self' 'unsafe-inline' 'unsafe-eval'")
      .replace('connect-src', 'connect-src ws:'),
});

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), devCsp()],
  resolve: {
    // NDK's event emitter (tseep) compiles its emit functions with eval, which the CSP forbids (no 'unsafe-eval'):
    // with two listeners on one event it threw EvalError. tseep ships an eval-free build with the same API.
    alias: [{ find: /^tseep$/, replacement: 'tseep/lib/ee-safe' }],
  },
  build: {
    rollupOptions: {
      output: {
        // Split stable, rarely-changing vendors into their own cacheable chunks
        // so first paint (esp. the logged-out Landing page) doesn't ship the
        // whole Nostr stack in one ~780 kB entry bundle.
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom', 'react-helmet-async'],
          'nostr-vendor': [
            '@nostr-dev-kit/ndk',
            '@nostr-dev-kit/ndk-cache-dexie',
            'dexie',
            'nostr-tools',
          ],
        },
      },
    },
  },
});
