import {createContext, useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState} from 'react';
import type {ReactNode} from 'react';
import {ui, useInterfaceLanguage} from './i18n';
import {useApp} from './state';
import {api} from './api/client';
import {persistentStorage} from './platform/storage';
import type {Task} from './types';
import {
  FOCUS_STORAGE_KEYS, applyFocusReturn, buildCompletedFocus, clock, createOpenFocusSession,
  createTaskFocusSession, parseStoredCompletedFocus, parseStoredDailyMinutes, parseStoredFocusSession,
  pauseFocusSession, recordFocusDeparture, remainingFocusSeconds, resumeFocusSession, splitAwayDuration,
  type CompletedFocus, type FocusLeaveReason, type FocusSession,
} from './focus-core';
import {exitFocusFullscreen, useFocusPlatformGuard} from './platform/focus-guard';
import {createFocusViews} from './FocusViews';

export {
  FOCUS_LOCK_KEYS, applyFocusReturn, clock, isBlockedFocusShortcut, isExternalNavigationLink, recordFocusDeparture,
  type CompletedFocus, type FocusLeaveReason, type FocusMode, type FocusSession,
} from './focus-core';
export {isKeyboardLockSupported, requestFocusFullscreen} from './platform/focus-guard';

interface FocusValue {
  session: FocusSession | null;
  completed: CompletedFocus | null;
  remaining: number;
  running: boolean;
  isOpenActive: boolean;
  isFullscreenShieldOpen: boolean;
  isLocked: boolean;
  isFullscreen: boolean;
  fullscreenSupported: boolean;
  fullscreenFallback: boolean;
  keyboardLocked: boolean;
  keyboardLockSupported: boolean;
  todayOpenMinutes: number;
  scratch: string;
  launcherOpen: boolean;
  cancelConfirmOpen: boolean;
  start: (minutes: number, label: string, taskId?: string) => void;
  startOpen: (minutes: number, label?: string) => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  cancelOpen: () => void;
  setImmersive: (value: boolean) => void;
  setScratch: (value: string) => void;
  openLauncher: () => void;
  closeLauncher: () => void;
  openCancelConfirm: () => void;
  closeCancelConfirm: () => void;
  enterFullscreen: () => void;
  dismissCompleted: () => void;
}

const FocusContext = createContext<FocusValue | null>(null);

export function formatAwayDuration(seconds: number): string {
  const {minutes: mins, seconds: rem} = splitAwayDuration(seconds);
  if (mins === 0) return ui('{0} 秒', [rem]);
  return rem > 0 ? ui('{0} 分 {1} 秒', [mins, rem]) : ui('{0} 分鐘', [mins]);
}

// Browser events can arrive in the same React batch. Publish the next snapshot
// to the ref and storage synchronously, without side effects in React updaters.
function useStoredFocusValue<T extends object | null>(key: string, parse: (raw: string | null) => T) {
  const [value, setValue] = useState(() => parse(persistentStorage.get(key)));
  const latest = useRef(value);
  const persist = useCallback(() => {
    if (latest.current === null) persistentStorage.remove(key);
    else persistentStorage.set(key, JSON.stringify(latest.current));
  }, [key]);
  const update = useCallback((next: T) => {
    latest.current = next;
    persist();
    setValue(next);
  }, [persist]);
  return [value, update, latest, persist] as const;
}

export function FocusProvider({children}: {children: ReactNode}) {
  const lang = useInterfaceLanguage();
  const {db, applyTask, refreshStudent, toast} = useApp();
  const [now, setNow] = useState(() => Date.now());
  const [session, setSession, sessionRef, syncSession] = useStoredFocusValue(
    FOCUS_STORAGE_KEYS.session, raw => parseStoredFocusSession(raw, now)
  );
  const [completed, setCompleted, , syncCompleted] = useStoredFocusValue(FOCUS_STORAGE_KEYS.completed, parseStoredCompletedFocus);
  const [dailyMap, setDailyMap, dailyRef, syncDaily] = useStoredFocusValue(FOCUS_STORAGE_KEYS.daily, parseStoredDailyMinutes);
  const [scratch, setScratchState] = useState(() => persistentStorage.get(FOCUS_STORAGE_KEYS.scratch) ?? '');
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const completedTokenRef = useRef<string | null>(null);
  const awayStartRef = useRef<number | null>(null);

  const today = db.profile.date;
  const todayOpenMinutes = dailyMap[today] ?? 0;
  const running = !!session?.endsAt;
  const isOpenActive = session?.mode === 'open';
  const remaining = session ? remainingFocusSeconds(session, now) : 0;

  // Normalize initial storage once, including expired sessions and invalid records.
  useEffect(() => {
    syncSession();
    syncCompleted();
    syncDaily();
  }, [syncSession, syncCompleted, syncDaily]);

  const setScratch = useCallback((value: string) => {
    const trimmed = value.slice(0, 240);
    setScratchState(trimmed);
    trimmed ? persistentStorage.set(FOCUS_STORAGE_KEYS.scratch, trimmed) : persistentStorage.remove(FOCUS_STORAGE_KEYS.scratch);
  }, []);

  const markAway = useCallback((reason: FocusLeaveReason) => {
    const current = sessionRef.current;
    if (!current || current.mode !== 'open' || !current.endsAt) return;
    if (awayStartRef.current === null) {
      awayStartRef.current = Date.now();
      setSession(recordFocusDeparture(current, reason));
    } else if (reason === 'fullscreen') {
      setSession({...current, lastLeaveReason: reason});
    }
  }, [sessionRef, setSession]);

  const flushAway = useCallback((notifyReturn = true) => {
    if (awayStartRef.current === null) return;
    const elapsed = (Date.now() - awayStartRef.current) / 1000;
    awayStartRef.current = null;
    const current = sessionRef.current;
    if (!current || current.mode !== 'open') return;
    const next = applyFocusReturn(current, elapsed);
    setSession(next);
    if (notifyReturn) {
      toast(
        ui('偵測到離開專注畫面（第 {0} 次，累計 {1}），已回到站內繼續學習。', [
          next.leaveCount ?? 1,
          formatAwayDuration(next.awaySeconds ?? 0),
        ]),
        'error',
        {duration: 5000}
      );
    }
  }, [sessionRef, setSession, toast]);

  const baseTitle = lang === 'en' ? 'HOKSE · DSE Study Studio' : '學序 · DSE 學習工作室';
  const prefix = running ? clock(remaining) : `${clock(remaining)} · ${ui('已暫停')}`;
  const title = session ? `${prefix} · ${ui(session.label)} — ${lang === 'en' ? 'HOKSE' : '學序'}` : baseTitle;
  const {
    isFullscreenShieldOpen, isFullscreen, fullscreenSupported, fullscreenFallback, keyboardLocked,
    keyboardLockSupported, startFullscreen, enterFullscreen, resumeFullscreen, resetFallback,
  } = useFocusPlatformGuard({isOpenActive, running, baseTitle, title, markAway, flushAway, toast});
  // Only block background site interaction when a full-viewport overlay (re-entry shield
  // or completion summary) is covering the screen. Normal Open Focus allows free in-site exploration.
  const isLocked = Boolean(isFullscreenShieldOpen || completed?.mode === 'open');

  const finishTask = useCallback(async (taskId: string) => {
    const task = db.tasks.find(t => t.id === taskId);
    setCompleted(null);
    if (!task || task.status === 'done') return;
    applyTask({...task, status: 'done'});
    try {
      const saved = await api<Task>(`/tasks/${task.id}`, 'PATCH', {status: 'done'});
      applyTask(saved);
      void refreshStudent().catch(() => {});
      toast('又完成了一小步！', 'success', {
        duration: 4000,
        action: {
          label: '撤銷',
          run: () => {
            applyTask({...saved, status: 'pending'});
            void api<Task>(`/tasks/${saved.id}`, 'PATCH', {status: 'pending'}).then(reverted => {
              applyTask(reverted);
              void refreshStudent().catch(() => {});
              toast('已恢復任務');
            }).catch(err => {
              applyTask(saved);
              toast((err as Error).message, 'error');
            });
          },
        },
      });
    } catch (err) {
      applyTask(task);
      toast((err as Error).message, 'error');
    }
  }, [applyTask, db.tasks, refreshStudent, setCompleted, toast]);

  const settle = useEffectEvent((deadline: number) => {
    // A departure can update the session between the final tick and settlement.
    const session = sessionRef.current;
    if (session?.endsAt !== deadline) return;
    const token = `${session.mode ?? 'task'}:${session.label}:${session.endsAt}:${session.totalSeconds}`;
    if (completedTokenRef.current === token) return;
    completedTokenRef.current = token;
    const doneInfo = buildCompletedFocus(session, awayStartRef.current, Date.now());
    awayStartRef.current = null;
    const hasPendingTask = !!session.taskId && db.tasks.some(t => t.id === session.taskId && t.status !== 'done');
    setCancelConfirmOpen(false);
    setSession(null);
    setCompleted(doneInfo);
    if (doneInfo.mode === 'open') {
      exitFocusFullscreen();
      const daily = dailyRef.current;
      setDailyMap({...daily, [today]: (daily[today] ?? 0) + doneInfo.minutes});
    } else {
      toast('這一段專注完成了，休息一下。', 'success', hasPendingTask ? {
        duration: 8000,
        action: {label: '標記任務完成', run: () => void finishTask(session.taskId!)},
      } : undefined);
    }
  });

  const deadline = session?.endsAt;
  const expired = remaining <= 0;
  useEffect(() => {
    if (!deadline) return;
    if (expired) {
      settle(deadline);
      return;
    }
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [deadline, expired]);

  const begin = useCallback((next: FocusSession, startedAt: number) => {
    awayStartRef.current = null;
    setCancelConfirmOpen(false);
    setNow(startedAt);
    setCompleted(null);
    setLauncherOpen(false);
    setSession(next);
  }, [setCompleted, setSession]);

  const start = useCallback((minutes: number, label: string, taskId?: string) => {
    const startedAt = Date.now();
    begin(createTaskFocusSession(minutes, label, startedAt, taskId), startedAt);
  }, [begin]);

  const startOpen = useCallback((minutes: number, label?: string) => {
    const startedAt = Date.now();
    begin(createOpenFocusSession(minutes, label, startedAt), startedAt);
    startFullscreen();
  }, [begin, startFullscreen]);

  const pause = useCallback(() => {
    flushAway(false);
    const current = sessionRef.current;
    if (current) setSession(pauseFocusSession(current, Date.now()));
  }, [flushAway, sessionRef, setSession]);

  const resume = useCallback(() => {
    const resumedAt = Date.now();
    setNow(resumedAt);
    const current = sessionRef.current;
    if (current) setSession(resumeFocusSession(current, resumedAt));
    if (current?.mode === 'open') resumeFullscreen();
  }, [resumeFullscreen, sessionRef, setSession]);

  const stop = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    const paused = pauseFocusSession(current, Date.now());
    setSession(null);
    if (current.mode === 'open') {
      awayStartRef.current = null;
      exitFocusFullscreen();
    } else if (paused.remaining > 0) {
      toast('已結束這段專注', 'success', {
        duration: 5000,
        action: {
          label: '撤銷',
          run: () => {
            const restoredAt = Date.now();
            setNow(restoredAt);
            setSession(current.endsAt ? resumeFocusSession(paused, restoredAt) : paused);
          },
        },
      });
    }
  }, [sessionRef, setSession, toast]);

  const cancelOpen = useCallback(() => {
    awayStartRef.current = null;
    setCancelConfirmOpen(false);
    resetFallback();
    exitFocusFullscreen();
    setSession(null);
    toast('已取消這段自由專注');
  }, [resetFallback, setSession, toast]);

  const setImmersive = useCallback((immersive: boolean) => {
    const current = sessionRef.current;
    if (current) setSession({...current, immersive});
  }, [sessionRef, setSession]);
  const openLauncher = useCallback(() => setLauncherOpen(true), []);
  const closeLauncher = useCallback(() => setLauncherOpen(false), []);
  const openCancelConfirm = useCallback(() => setCancelConfirmOpen(true), []);
  const closeCancelConfirm = useCallback(() => setCancelConfirmOpen(false), []);
  const dismissCompleted = useCallback(() => {
    exitFocusFullscreen();
    setCompleted(null);
  }, [setCompleted]);

  const value = useMemo<FocusValue>(() => ({
    session,
    completed,
    remaining,
    running,
    isOpenActive,
    isFullscreenShieldOpen,
    isLocked,
    isFullscreen,
    fullscreenSupported,
    fullscreenFallback,
    keyboardLocked,
    keyboardLockSupported,
    todayOpenMinutes,
    scratch,
    launcherOpen,
    cancelConfirmOpen,
    start,
    startOpen,
    pause,
    resume,
    stop,
    cancelOpen,
    setImmersive,
    setScratch,
    openLauncher,
    closeLauncher,
    openCancelConfirm,
    closeCancelConfirm,
    enterFullscreen,
    dismissCompleted,
  }), [
    session,
    completed,
    remaining,
    running,
    isOpenActive,
    isFullscreenShieldOpen,
    isLocked,
    isFullscreen,
    fullscreenSupported,
    fullscreenFallback,
    keyboardLocked,
    keyboardLockSupported,
    todayOpenMinutes,
    scratch,
    launcherOpen,
    cancelConfirmOpen,
    start,
    startOpen,
    pause,
    resume,
    stop,
    cancelOpen,
    setImmersive,
    setScratch,
    openLauncher,
    closeLauncher,
    openCancelConfirm,
    closeCancelConfirm,
    enterFullscreen,
    dismissCompleted,
  ]);

  return <FocusContext.Provider value={value}>{children}</FocusContext.Provider>;
}

export function useFocus() {
  const value = useContext(FocusContext);
  if (!value) throw new Error('useFocus must be used inside FocusProvider');
  return value;
}

export const {FocusPill, FocusGuardBar, OpenFocusModal, FocusDeskOverlay} = createFocusViews(useFocus, formatAwayDuration);
