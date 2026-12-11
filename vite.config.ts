import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import {defineConfig, type Plugin} from 'vite';

// One id per build: baked into the page (__APP_VERSION__) and written to /version.json, so an open page can tell
// that a newer version was deployed and reload itself (components/layout/VersionWatcher.tsx, 2569-12-09).
const BUILD_ID = Date.now().toString(36);
// The release people see ("เวอร์ชัน 1.3.0") = package.json version — bump it + CHANGELOG.md + a git tag on each release.
const RELEASE = (JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as { version: string }).version;
const versionFile = (): Plugin => ({
  name: 'workpath-version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ v: BUILD_ID }) });
  },
});

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), versionFile()],
    define: { __APP_VERSION__: JSON.stringify(BUILD_ID), __APP_RELEASE__: JSON.stringify(RELEASE) },
    build: {
      rollupOptions: {
        output: {
          // Libraries in their own files (2569-12-03): they rarely change, so after a deploy browsers keep them
          // cached and only fetch our own code again. react-dom/server stays out — it loads only for PDF export.
          manualChunks(id: string) {
            if (!id.includes('node_modules') || /react-dom[\\/].*server/.test(id)) return undefined;
            if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom)[\\/]/.test(id)) return 'vendor-react';
            if (/[\\/]node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/.test(id)) return 'vendor-motion';
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
