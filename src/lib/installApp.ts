import { useEffect, useState } from 'react';

// "ติดตั้งแอป" (PWA, ผู้ใช้ 2569-12-15). Chrome/Edge fire `beforeinstallprompt` once, early — this module is imported
// from main.tsx so the event is caught before any React component mounts, then handed out through useInstallApp().
//   prompt → the browser can install directly (Android Chrome, desktop Chrome/Edge)
//   ios    → iPhone/iPad: no install API, show the Share → "เพิ่มไปยังหน้าจอโฮม" steps
//   line   → LINE's in-app browser can't install: tell them to open in Safari/Chrome first
//   null   → already installed, or a browser that can't install (no button)
export type InstallMode = 'prompt' | 'ios' | 'line' | null;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

const standalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isLine = () => /\bLine\//i.test(navigator.userAgent);

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as BeforeInstallPromptEvent; notify(); });
  window.addEventListener('appinstalled', () => { installed = true; deferred = null; notify(); });
}

function currentMode(): InstallMode {
  if (installed || standalone()) return null;
  if (isLine()) return 'line';
  if (deferred) return 'prompt';
  if (isIOS()) return 'ios';
  return null;
}

export function useInstallApp() {
  const [mode, setMode] = useState<InstallMode>(currentMode);
  useEffect(() => {
    const update = () => setMode(currentMode());
    listeners.add(update);
    update();
    return () => { listeners.delete(update); };
  }, []);
  // Shows the browser's own install dialog. The event can only be used once, so it's cleared afterwards.
  const promptInstall = async () => {
    const e = deferred;
    if (!e) return;
    deferred = null;
    await e.prompt();
    const { outcome } = await e.userChoice;
    if (outcome === 'accepted') installed = true;
    notify();
  };
  return { mode, promptInstall };
}
