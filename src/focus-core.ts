// Two distinct client-side focus modes:
// - 'task' (Guided Task Focus): compact topbar FocusPill so the student can navigate
//   lessons, quizzes and AI study while a scheduled task timer runs.
// - 'open' (Open Focus — Web Plan A guard): browser fullscreen + optional Keyboard Lock
//   + external-link guard + departure tracking while letting the
//   student freely explore every in-app page; requires explicit cancel confirmation to
//   leave early. Neither mode ever writes db.events or mastery evidence.
export type FocusMode = 'task' | 'open';
export type FocusLeaveReason = 'tab' | 'window' | 'fullscreen';

export const FOCUS_LOCK_KEYS = ['Escape', 'F11', 'KeyT', 'KeyW', 'KeyN'] as const;

export interface FocusSession {
  mode?: FocusMode;
  label: string;
  totalSeconds: number;
  endsAt: number | null;
  remaining: number;
  immersive: boolean;
  taskId?: string;
  leaveCount?: number;
  awaySeconds?: number;
  lastLeaveReason?: FocusLeaveReason | null;
}

export interface CompletedFocus {
  mode?: FocusMode;
  label: string;
  minutes?: number;
  taskId?: string;
  leaveCount?: number;
  awaySeconds?: number;
}

export const FOCUS_STORAGE_KEYS = {
  session: 'hokse.focus-session',
  completed: 'hokse.focus-completed',
  daily: 'hokse.focus-daily',
  scratch: 'hokse.focus-scratch',
} as const;

export const OPEN_FOCUS_PRESETS: {minutes: number; hint: string}[] = [
  {minutes: 15, hint: '短重溫 · 單一概念'},
  {minutes: 25, hint: '標準番茄鐘'},
  {minutes: 45, hint: '長題目 · 半份卷'},
  {minutes: 75, hint: 'Past Paper 操卷'},
];

export function isExternalNavigationLink(href: string | null | undefined, currentOrigin: string): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#')) return false;
  try {
    const url = new URL(trimmed, currentOrigin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return url.origin !== currentOrigin;
  } catch {
    return false;
  }
}

export function isBlockedFocusShortcut(e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}): boolean {
  const key = e.key.toLowerCase();
  if (key === 'f11') return true;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === 't' || key === 'w' || key === 'n')) {
    return true;
  }
  return false;
}

export function recordFocusDeparture(session: FocusSession, reason: FocusLeaveReason): FocusSession {
  return {
    ...session,
    leaveCount: (session.leaveCount ?? 0) + 1,
    lastLeaveReason: reason,
  };
}

export function applyFocusReturn(session: FocusSession, elapsedSeconds: number): FocusSession {
  const delta = Math.max(1, Math.round(elapsedSeconds));
  return {
    ...session,
    awaySeconds: (session.awaySeconds ?? 0) + delta,
  };
}

export function splitAwayDuration(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  return {minutes: Math.floor(safe / 60), seconds: safe % 60};
}

export const remainingFocusSeconds = (session: FocusSession, now: number) =>
  session.endsAt ? Math.max(0, Math.ceil((session.endsAt - now) / 1000)) : session.remaining;

export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;

function focusTimer(minutes: number, startedAt: number) {
  const totalSeconds = Math.max(1, Math.round(minutes)) * 60;
  return {totalSeconds, endsAt: startedAt + totalSeconds * 1000, remaining: totalSeconds};
}

export function createTaskFocusSession(minutes: number, label: string, startedAt: number, taskId?: string): FocusSession {
  return {mode: 'task', label, ...focusTimer(minutes, startedAt), immersive: true, taskId};
}

export function createOpenFocusSession(minutes: number, label: string | undefined, startedAt: number): FocusSession {
  return {
    mode: 'open',
    label: label?.trim() || '自由專注溫習',
    ...focusTimer(minutes, startedAt),
    immersive: false,
    leaveCount: 0,
    awaySeconds: 0,
    lastLeaveReason: null,
  };
}

export function pauseFocusSession(session: FocusSession, now: number): FocusSession {
  return session.endsAt ? {...session, remaining: remainingFocusSeconds(session, now), endsAt: null} : session;
}

export function resumeFocusSession(session: FocusSession, now: number): FocusSession {
  return session.endsAt ? session : {...session, endsAt: now + session.remaining * 1000};
}

export function buildCompletedFocus(session: FocusSession, awaySince: number | null, now: number) {
  const mode = session.mode ?? 'task';
  const totalAway = awaySince === null ? session.awaySeconds : applyFocusReturn(session, (now - awaySince) / 1000).awaySeconds;
  return {
    mode,
    label: session.label,
    minutes: Math.max(1, Math.round(session.totalSeconds / 60)),
    taskId: session.taskId,
    leaveCount: mode === 'open' ? (session.leaveCount ?? 0) : undefined,
    awaySeconds: mode === 'open' ? (totalAway ?? 0) : undefined,
  } satisfies CompletedFocus;
}

export function parseStoredFocusSession(raw: string | null, now: number): FocusSession | null {
  try {
    const value = JSON.parse(raw ?? 'null') as FocusSession | null;
    if (!value || typeof value.totalSeconds !== 'number') return null;
    // Recent deadlines still need to settle. Paused sessions have no deadline.
    if (value.endsAt && now - value.endsAt >= 3_600_000) return null;
    return value;
  } catch {
    return null;
  }
}

export function parseStoredCompletedFocus(raw: string | null): CompletedFocus | null {
  try {
    const value = JSON.parse(raw ?? 'null') as CompletedFocus | null;
    return value && typeof value.label === 'string' ? value : null;
  } catch {
    return null;
  }
}

export function parseStoredDailyMinutes(raw: string | null): Record<string, number> {
  try {
    const parsed = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = Math.round(v);
    }
    return out;
  } catch {
    return {};
  }
}
