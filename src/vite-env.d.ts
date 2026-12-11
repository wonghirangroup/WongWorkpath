/// <reference types="vite/client" />

// Build id from vite.config.ts (VersionWatcher compares it with /version.json).
declare const __APP_VERSION__: string;
/** The release number people see, from package.json (e.g. "1.3.0"). */
declare const __APP_RELEASE__: string;
