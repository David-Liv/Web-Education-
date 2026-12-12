import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FOCUS_LOCK_KEYS, isBlockedFocusShortcut, isExternalNavigationLink, type FocusLeaveReason} from '../focus-core';

type FullscreenDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenEl = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type KeyboardLockNav = Navigator & {
  keyboard?: {
    lock?: (keyCodes?: string[]) => Promise<void>;
    unlock?: () => void;
  };
};

function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as FullscreenDoc;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export function isFullscreenActive(): boolean {
  return Boolean(getFullscreenElement());
}

export function isFullscreenApiSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDoc;
  const el = document.documentElement as FullscreenEl | null;
  return Boolean(
    (doc.fullscreenEnabled || doc.webkitFullscreenEnabled) &&
    el &&
    (typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function')
  );
}

export function isKeyboardLockSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as KeyboardLockNav;
  return typeof nav.keyboard?.lock === 'function';
}

async function lockFocusKeyboard(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as KeyboardLockNav;
  if (typeof nav.keyboard?.lock !== 'function') return false;
  try {
    await nav.keyboard.lock([...FOCUS_LOCK_KEYS]);
    return true;
  } catch {
    try {
      await nav.keyboard.lock(['Escape']);
      return true;
    } catch {
      return false;
    }
  }
}

function unlockFocusKeyboard() {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as KeyboardLockNav;
  try {
    nav.keyboard?.unlock?.();
  } catch {}
}

export function requestFocusFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false);
  if (getFullscreenElement()) return Promise.resolve(true);
  const el = document.documentElement as FullscreenEl;
  if (typeof el.requestFullscreen === 'function') {
    return el.requestFullscreen().then(() => true, () => false);
  }
  if (typeof el.webkitRequestFullscreen === 'function') {
    try {
      const maybePromise = el.webkitRequestFullscreen();
      if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
        return (maybePromise as Promise<void>).then(() => true, () => false);
      }
      return Promise.resolve(true);
    } catch {
      return Promise.resolve(false);
    }
  }
  return Promise.resolve(false);
}

export function exitFocusFullscreen() {
  unlockFocusKeyboard();
  if (typeof document === 'undefined' || !getFullscreenElement()) return;
  const doc = document as FullscreenDoc;
  if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
    void doc.exitFullscreen().catch(() => {});
  } else if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
    try {
      void doc.webkitExitFullscreen();
    } catch {}
  }
}

interface GuardOptions {
  isOpenActive: boolean;
  running: boolean;
  baseTitle: string;
  title: string;
  markAway: (reason: FocusLeaveReason) => void;
  flushAway: () => void;
  toast: (message: string, type: 'error', options: {duration: number}) => void;
}

export function useFocusPlatformGuard({
  isOpenActive, running, baseTitle, title, markAway, flushAway, toast,
}: GuardOptions) {
  const [isFullscreen, setIsFullscreen] = useState(isFullscreenActive);
  const [enteringFullscreen, setEnteringFullscreen] = useState(false);
  const [fullscreenFallback, setFullscreenFallback] = useState(false);
  const [keyboardLocked, setKeyboardLocked] = useState(false);
  const fullscreenSupported = useMemo(() => isFullscreenApiSupported(), []);
  const keyboardLockSupported = useMemo(() => isKeyboardLockSupported(), []);
  const wasFullscreenRef = useRef(isFullscreen);
  const suppressBlurUntilRef = useRef(0);
  const lastShortcutToastRef = useRef(0);
  const isFullscreenShieldOpen = Boolean(
    isOpenActive &&
    running &&
    fullscreenSupported &&
    !fullscreenFallback &&
    !enteringFullscreen &&
    !isFullscreen
  );

  const resetFallback = useCallback(() => setFullscreenFallback(false), []);

  const requestEntry = useCallback((starting: boolean) => {
    if (starting) resetFallback();
    if (!fullscreenSupported) return;
    suppressBlurUntilRef.current = Date.now() + 650;
    setEnteringFullscreen(true);
    void requestFocusFullscreen().then(ok => {
      setEnteringFullscreen(false);
      if (ok) {
        resetFallback();
        setIsFullscreen(true);
        wasFullscreenRef.current = true;
        if (!starting && document.visibilityState === 'visible') flushAway();
      } else {
        setFullscreenFallback(true);
        toast('目前瀏覽器未能開啟全屏，已改用頁內專注監測模式。', 'error', {duration: 4500});
      }
    });
  }, [flushAway, fullscreenSupported, resetFallback, toast]);

  const startFullscreen = useCallback(() => requestEntry(true), [requestEntry]);
  const enterFullscreen = useCallback(() => requestEntry(false), [requestEntry]);
  const resumeFullscreen = useCallback(() => {
    if (!fullscreenFallback && !isFullscreenActive()) enterFullscreen();
  }, [enterFullscreen, fullscreenFallback]);

  // Sync fullscreen state and detect active fullscreen exits during running Open Focus.
  useEffect(() => {
    const syncFs = () => {
      const nowFs = isFullscreenActive();
      setIsFullscreen(nowFs);
      if (isOpenActive && running) {
        if (wasFullscreenRef.current && !nowFs) {
          markAway('fullscreen');
        } else if (nowFs && !wasFullscreenRef.current && document.visibilityState === 'visible') {
          flushAway();
        }
      }
      wasFullscreenRef.current = nowFs;
    };
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
    };
  }, [flushAway, isOpenActive, markAway, running]);

  // Detect tab switches and window focus losses during running Open Focus.
  useEffect(() => {
    if (!isOpenActive || !running) return;
    const canResumeWithoutFs = () =>
      !fullscreenSupported || fullscreenFallback || isFullscreenActive();

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        markAway('tab');
      } else if (document.hasFocus() && canResumeWithoutFs()) {
        flushAway();
      }
    };
    const onBlur = () => {
      if (Date.now() >= suppressBlurUntilRef.current) markAway('window');
    };
    const onFocus = () => {
      if (document.visibilityState === 'visible' && canResumeWithoutFs()) {
        flushAway();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, [flushAway, fullscreenFallback, fullscreenSupported, isOpenActive, markAway, running]);

  // Progressive enhancement: Keyboard Lock API in Chromium fullscreen so single-tap Esc
  // and browser tab-escape shortcuts require deliberate effort.
  useEffect(() => {
    if (!isOpenActive || !running || !isFullscreen) {
      unlockFocusKeyboard();
      setKeyboardLocked(false);
      return;
    }
    let active = true;
    void lockFocusKeyboard().then(locked => {
      if (active) setKeyboardLocked(locked);
    });
    return () => {
      active = false;
      unlockFocusKeyboard();
      setKeyboardLocked(false);
    };
  }, [isFullscreen, isOpenActive, running]);

  // Intercept external links & browser-escape shortcuts while running Open Focus.
  useEffect(() => {
    if (!isOpenActive || !running) return;

    const onDocumentClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      if (isExternalNavigationLink(anchor.getAttribute('href'), window.location.origin)) {
        e.preventDefault();
        e.stopPropagation();
        toast('自由專注中只限站內學習，已暫時攔截站外連結。', 'error', {duration: 3800});
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isBlockedFocusShortcut(e)) return;
      e.preventDefault();
      const t = Date.now();
      if (t - lastShortcutToastRef.current > 3000) {
        lastShortcutToastRef.current = t;
        toast('自由專注鎖屏中，已暫時攔截開關分頁與全屏快捷鍵。', 'error', {duration: 3200});
      }
    };

    document.addEventListener('click', onDocumentClick, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('click', onDocumentClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isOpenActive, running, toast]);

  // Warn before accidental reload / tab close while Open Focus is active.
  useEffect(() => {
    if (!isOpenActive) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isOpenActive]);

  // Keep screen awake during running Open Focus on supported devices.
  useEffect(() => {
    if (!isOpenActive || !running) return;
    const nav = navigator as Navigator & {
      wakeLock?: {request: (type: 'screen') => Promise<{release: () => Promise<void>}>};
    };
    if (!nav.wakeLock?.request) return;
    let sentinel: {release: () => Promise<void>} | null = null;
    let cancelled = false;
    const acquire = () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      void nav.wakeLock!.request('screen').then(lock => {
        if (cancelled) void lock.release().catch(() => {});
        else sentinel = lock;
      }).catch(() => {});
    };
    acquire();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel) void sentinel.release().catch(() => {});
    };
  }, [isOpenActive, running]);

  useEffect(() => {
    document.title = title;
    return () => {
      document.title = baseTitle;
    };
  }, [baseTitle, title]);

  return {
    isFullscreenShieldOpen, isFullscreen, fullscreenSupported, fullscreenFallback,
    keyboardLocked, keyboardLockSupported, startFullscreen, enterFullscreen, resumeFullscreen, resetFallback,
  };
}
