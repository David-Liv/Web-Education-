import {
  STARBEAN_PALETTES,
  isSameMascotRoute,
} from './mascot-visual';
import type {
  ActiveAiJob,
  AiWorkKind,
  MascotReaction,
  MascotSnapshot,
  StarBeanAccessory,
  StarBeanColor,
  StarBeanDockSide,
  StarBeanMood,
  StarBeanPreferences,
} from './mascot-visual';

export {
  STARBEAN_ACCESSORIES,
  STARBEAN_PALETTES,
  classifyApiAiWork,
  isSameMascotRoute,
  isWideStarBeanMood,
  resolveMascotVisual,
} from './mascot-visual';
export type {
  ActiveAiJob,
  AiWorkKind,
  IdlePhase,
  MascotReaction,
  MascotSnapshot,
  ResolvedMascotVisual,
  StarBeanAccessory,
  StarBeanColor,
  StarBeanDockSide,
  StarBeanMood,
  StarBeanPreferences,
} from './mascot-visual';

const STORAGE_KEY = 'hokse.starbean.v1';

export const DEFAULT_STARBEAN_PREFS: StarBeanPreferences = {
  color: 'amber',
  accessory: 'none',
  hidden: false,
  dockedSide: 'none',
  x: null,
  y: null,
};

function isColor(v: unknown): v is StarBeanColor {
  return typeof v === 'string' && v in STARBEAN_PALETTES;
}

function isAccessory(v: unknown): v is StarBeanAccessory {
  return v === 'none' || v === 'glasses' || v === 'sprout' || v === 'starclip' || v === 'book';
}

function isDockSide(v: unknown): v is StarBeanDockSide {
  return v === 'none' || v === 'left' || v === 'right';
}

export function loadStarBeanPrefs(): StarBeanPreferences {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return { ...DEFAULT_STARBEAN_PREFS };
    const parsed = JSON.parse(raw) as Partial<StarBeanPreferences>;
    return {
      color: isColor(parsed.color) ? parsed.color : DEFAULT_STARBEAN_PREFS.color,
      accessory: isAccessory(parsed.accessory) ? parsed.accessory : DEFAULT_STARBEAN_PREFS.accessory,
      hidden: Boolean(parsed.hidden),
      dockedSide: isDockSide(parsed.dockedSide) ? parsed.dockedSide : 'none',
      x: typeof parsed.x === 'number' && Number.isFinite(parsed.x) ? parsed.x : null,
      y: typeof parsed.y === 'number' && Number.isFinite(parsed.y) ? parsed.y : null,
    };
  } catch {
    return { ...DEFAULT_STARBEAN_PREFS };
  }
}

export function saveStarBeanPrefs(prefs: StarBeanPreferences): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

let jobsMap = new Map<string, ActiveAiJob>();
let currentReaction: MascotReaction | null = null;
let currentPrefs: StarBeanPreferences = loadStarBeanPrefs();
let versionCounter = 0;
let reactionCounter = 0;
let sequenceCounter = 0;
let reactionTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

let cachedSnapshot: MascotSnapshot = {
  jobs: [],
  reaction: null,
  prefs: currentPrefs,
  version: 0,
};

function notify(): void {
  versionCounter += 1;
  cachedSnapshot = {
    jobs: [...jobsMap.values()],
    reaction: currentReaction,
    prefs: { ...currentPrefs },
    version: versionCounter,
  };
  for (const listener of listeners) listener();
}

export function subscribeMascot(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getMascotSnapshot(): MascotSnapshot {
  return cachedSnapshot;
}

export function updateStarBeanPrefs(patch: Partial<StarBeanPreferences>): StarBeanPreferences {
  currentPrefs = {
    ...currentPrefs,
    ...patch,
  };
  saveStarBeanPrefs(currentPrefs);
  notify();
  return currentPrefs;
}

export function emitMascotReaction(input: {
  mood: StarBeanMood;
  messageKey?: string;
  messageArgs?: unknown[];
  actionRoute?: string;
  actionEvent?: string;
  actionDetail?: unknown;
  actionLabelKey?: string;
  durationMs?: number;
  priority?: number;
}): void {
  const now = Date.now();
  const priority = input.priority ?? 2;
  if (currentReaction && currentReaction.expiresAt > now && currentReaction.priority > priority) {
    return;
  }
  if (reactionTimer) {
    clearTimeout(reactionTimer);
    reactionTimer = null;
  }
  const durationMs = input.durationMs ?? 4800;
  reactionCounter += 1;
  sequenceCounter += 1;
  const next: MascotReaction = {
    id: reactionCounter,
    mood: input.mood,
    messageKey: input.messageKey,
    messageArgs: input.messageArgs,
    actionRoute: input.actionRoute,
    actionEvent: input.actionEvent,
    actionDetail: input.actionDetail,
    actionLabelKey: input.actionLabelKey,
    createdAt: now,
    seq: sequenceCounter,
    expiresAt: now + durationMs,
    priority,
  };
  currentReaction = next;
  notify();
  reactionTimer = setTimeout(() => {
    if (currentReaction?.id === next.id) {
      currentReaction = null;
      reactionTimer = null;
      notify();
    }
  }, durationMs);
}

export function clearMascotReaction(): void {
  if (reactionTimer) {
    clearTimeout(reactionTimer);
    reactionTimer = null;
  }
  if (currentReaction) {
    currentReaction = null;
    notify();
  }
}

export function clearMascotReactionForRoute(currentPath: string): void {
  if (currentReaction?.actionRoute && isSameMascotRoute(currentPath, currentReaction.actionRoute)) {
    clearMascotReaction();
  }
}

export function startAiWork(id: string, kind: AiWorkKind, route?: string): void {
  sequenceCounter += 1;
  jobsMap.set(id, {
    id,
    kind,
    phase: 'thinking',
    startedAt: Date.now(),
    seq: sequenceCounter,
    route,
  });
  notify();
}

export function markAiStreaming(id: string): void {
  const job = jobsMap.get(id);
  if (!job || job.phase === 'streaming') return;
  jobsMap.set(id, { ...job, phase: 'streaming' });
  notify();
}

export function finishAiWork(
  id: string,
  outcome: 'done' | 'error' | 'aborted',
  options?: { route?: string; currentPath?: string }
): void {
  const job = jobsMap.get(id);
  if (!job) return;
  jobsMap.delete(id);
  const currentPath =
    options?.currentPath ?? (typeof window !== 'undefined' ? window.location.pathname : '');
  const targetRoute = options?.route ?? job.route;
  const isAway = Boolean(targetRoute && currentPath && !isSameMascotRoute(currentPath, targetRoute));

  if (outcome === 'error') {
    if (job.kind === 'chat' && isAway) {
      emitMascotReaction({
        mood: 'error',
        messageKey: 'AI 生成失敗，點我回到對話重試',
        actionRoute: targetRoute,
        durationMs: 7500,
        priority: 3,
      });
      return;
    }
    emitMascotReaction({
      mood: 'error',
      messageKey: 'AI 剛才卡住了，可以重試一下',
      durationMs: 5200,
      priority: 3,
    });
    return;
  }

  if (outcome === 'done') {
    if (job.kind === 'quiz') {
      emitMascotReaction({
        mood: 'exhausted',
        messageKey: isAway ? '呼…新題出好，累成狗了！' : '呼…題目搞掂，累成狗了！',
        actionRoute: isAway ? targetRoute : undefined,
        actionLabelKey: isAway ? '前往查看' : undefined,
        durationMs: isAway ? 7500 : 5200,
        priority: 3,
      });
      return;
    }
    if (job.kind === 'grading') {
      emitMascotReaction({
        mood: 'exhausted',
        messageKey: '呼…批改搞掂，累成狗了！',
        durationMs: 4800,
        priority: 2,
      });
      return;
    }
    if (job.kind === 'chat') {
      emitMascotReaction({
        mood: 'celebrate',
        messageKey: isAway ? '生成完成！點我回到對話' : '生成完成！',
        actionRoute: isAway ? targetRoute : undefined,
        durationMs: isAway ? 7500 : 5000,
        priority: isAway ? 3 : 2,
      });
      return;
    }
  }
  notify();
}

export function resetMascotStoreForTests(): void {
  if (reactionTimer) {
    clearTimeout(reactionTimer);
    reactionTimer = null;
  }
  jobsMap = new Map();
  currentReaction = null;
  currentPrefs = { ...DEFAULT_STARBEAN_PREFS };
  versionCounter = 0;
  reactionCounter = 0;
  sequenceCounter = 0;
  cachedSnapshot = {
    jobs: [],
    reaction: null,
    prefs: { ...currentPrefs },
    version: 0,
  };
}
