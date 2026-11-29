export type StarBeanColor = 'amber' | 'coral' | 'emerald' | 'cobalt';
export type StarBeanAccessory = 'none' | 'glasses' | 'sprout' | 'starclip' | 'book';
export type StarBeanDockSide = 'none' | 'left' | 'right';

export type StarBeanMood =
  | 'idle'
  | 'happy'
  | 'thinking'
  | 'streaming'
  | 'quizGenerating'
  | 'grading'
  | 'exhausted'
  | 'celebrate'
  | 'comfort'
  | 'focus'
  | 'sus'
  | 'sitting'
  | 'rolling'
  | 'nap'
  | 'sleepy'
  | 'dragged'
  | 'error'
  | 'patrol';

export type IdlePhase = 'active' | 'sitting' | 'rolling' | 'nap';
export type AiWorkKind = 'chat' | 'quiz' | 'grading';

export interface ActiveAiJob {
  id: string;
  kind: AiWorkKind;
  phase: 'thinking' | 'streaming';
  startedAt: number;
  seq?: number;
  route?: string;
}

export interface MascotReaction {
  id: number;
  mood: StarBeanMood;
  messageKey?: string;
  messageArgs?: unknown[];
  actionRoute?: string;
  actionEvent?: string;
  actionDetail?: unknown;
  actionLabelKey?: string;
  createdAt: number;
  seq?: number;
  expiresAt: number;
  priority: number;
}

export interface StarBeanPreferences {
  color: StarBeanColor;
  accessory: StarBeanAccessory;
  hidden: boolean;
  dockedSide: StarBeanDockSide;
  x: number | null;
  y: number | null;
}

export interface MascotSnapshot {
  jobs: ActiveAiJob[];
  reaction: MascotReaction | null;
  prefs: StarBeanPreferences;
  version: number;
}

export interface ResolvedMascotVisual {
  mood: StarBeanMood;
  statusKey: string;
  bubbleKey?: string;
  bubbleArgs?: unknown[];
  actionRoute?: string;
  actionEvent?: string;
  actionDetail?: unknown;
  actionLabelKey?: string;
  autoGlasses: boolean;
  aiBusy: boolean;
  wideCanvas: boolean;
}

export const STARBEAN_PALETTES: Record<
  StarBeanColor,
  { labelKey: string; body: string; shadow: string; highlight: string; earInner: string }
> = {
  amber: {
    labelKey: '亮琥珀黃',
    body: '#F5B72F',
    shadow: '#C97B18',
    highlight: '#FCD673',
    earInner: '#DDA01F',
  },
  coral: {
    labelKey: '朱砂橙',
    body: '#E85D3F',
    shadow: '#B53B24',
    highlight: '#F5937B',
    earInner: '#CC4A2F',
  },
  emerald: {
    labelKey: '薄荷翠綠',
    body: '#28A87B',
    shadow: '#176E4F',
    highlight: '#63CFA8',
    earInner: '#1E8A64',
  },
  cobalt: {
    labelKey: '原子筆藍',
    body: '#3B6FE0',
    shadow: '#2247A3',
    highlight: '#79A1F5',
    earInner: '#2C58BF',
  },
};

export const STARBEAN_ACCESSORIES: { id: StarBeanAccessory; labelKey: string }[] = [
  { id: 'none', labelKey: '無掛件' },
  { id: 'glasses', labelKey: '小圓眼鏡' },
  { id: 'sprout', labelKey: '小綠芽' },
  { id: 'starclip', labelKey: '金星耳夾' },
  { id: 'book', labelKey: '迷你書' },
];

export function isWideStarBeanMood(mood: StarBeanMood): boolean {
  return (
    mood === 'thinking' ||
    mood === 'streaming' ||
    mood === 'quizGenerating' ||
    mood === 'grading' ||
    mood === 'exhausted' ||
    mood === 'nap'
  );
}

export function isSameMascotRoute(currentPath: string, targetRoute: string): boolean {
  if (!currentPath || !targetRoute) return false;
  const normCurrent = currentPath.length > 1 ? currentPath.replace(/\/+$/, '') : currentPath;
  const normTarget = targetRoute.length > 1 ? targetRoute.replace(/\/+$/, '') : targetRoute;
  if (normCurrent === normTarget) return true;
  return normCurrent.startsWith(`${normTarget}/`);
}

export function classifyApiAiWork(path: string, method: string): AiWorkKind | null {
  if (method.toUpperCase() !== 'POST') return null;
  if (path === '/studio/quizzes' || path === '/quizzes') return 'quiz';
  if (/\/(submit|analyse|explain|review-feedback)$/.test(path) || /\/attempts$/.test(path)) {
    return 'grading';
  }
  return null;
}

function buildReactionVisual(
  activeReaction: MascotReaction,
  focusRunning: boolean,
  aiBusy: boolean
): ResolvedMascotVisual {
  const statusMap: Partial<Record<StarBeanMood, string>> = {
    celebrate: '太棒了，繼續保持節奏！',
    exhausted: '剛剛幫你做完，累成狗了…',
    comfort: '沒關係，錯題就是提分線索',
    error: '連線或 AI 暫時卡住了',
    happy: '星豆正在陪你溫習中',
    sitting: '坐喺度望住你做嘢～',
    rolling: '碌嚟碌去解壓中～',
    nap: '戴上眼罩午睡一下…',
  };
  return {
    mood: activeReaction.mood,
    statusKey: statusMap[activeReaction.mood] ?? '星豆正在陪你溫習中',
    bubbleKey: activeReaction.messageKey,
    bubbleArgs: activeReaction.messageArgs,
    actionRoute: activeReaction.actionRoute,
    actionEvent: activeReaction.actionEvent,
    actionDetail: activeReaction.actionDetail,
    actionLabelKey: activeReaction.actionLabelKey,
    autoGlasses: focusRunning && activeReaction.mood === 'happy',
    aiBusy,
    wideCanvas: isWideStarBeanMood(activeReaction.mood),
  };
}

export function resolveMascotVisual(input: {
  dragging: boolean;
  jobs: ActiveAiJob[];
  reaction: MascotReaction | null;
  focusRunning: boolean;
  idlePhase: IdlePhase;
  currentPath?: string;
  now?: number;
}): ResolvedMascotVisual {
  const now = input.now ?? Date.now();
  const currentPath = input.currentPath ?? '';
  const activeReaction =
    input.reaction && input.reaction.expiresAt > now ? input.reaction : null;
  const aiBusy = input.jobs.length > 0;

  if (input.dragging) {
    return {
      mood: 'dragged',
      statusKey: '哇！輕一點拎我呀',
      bubbleKey: '哇！要帶我去哪裡？',
      autoGlasses: input.focusRunning,
      aiBusy,
      wideCanvas: false,
    };
  }

  if (activeReaction && activeReaction.mood === 'sus') {
    return {
      mood: 'sus',
      statusKey: activeReaction.actionEvent ? '發現待補強的薄弱環節' : '專注防分心提醒中',
      bubbleKey: activeReaction.messageKey ?? '剛切走囉，回來繼續？',
      bubbleArgs: activeReaction.messageArgs,
      actionRoute: activeReaction.actionRoute,
      actionEvent: activeReaction.actionEvent,
      actionDetail: activeReaction.actionDetail,
      actionLabelKey: activeReaction.actionLabelKey,
      autoGlasses: false,
      aiBusy,
      wideCanvas: false,
    };
  }

  if (input.jobs.length > 0) {
    const newestJobSeq = Math.max(...input.jobs.map(j => j.seq ?? 0));
    const hasFreshAwayCompletion = Boolean(
      activeReaction &&
        activeReaction.actionRoute &&
        activeReaction.priority >= 3 &&
        (activeReaction.seq ?? 0) > newestJobSeq &&
        (!currentPath || !isSameMascotRoute(currentPath, activeReaction.actionRoute))
    );
    if (hasFreshAwayCompletion && activeReaction) {
      return buildReactionVisual(activeReaction, input.focusRunning, true);
    }

    const quizJob = input.jobs.find(j => j.kind === 'quiz');
    if (quizJob) {
      return {
        mood: 'quizGenerating',
        statusKey: 'AI 正在為你出題…',
        bubbleKey: 'AI 正在出題與檢查中…',
        autoGlasses: true,
        aiBusy: true,
        wideCanvas: true,
      };
    }
    const gradingJob = input.jobs.find(j => j.kind === 'grading');
    if (gradingJob) {
      return {
        mood: 'grading',
        statusKey: 'AI 正在批改分析…',
        bubbleKey: '正在細看你的作答…',
        autoGlasses: true,
        aiBusy: true,
        wideCanvas: true,
      };
    }
    const chatJobs = input.jobs.filter(j => j.kind === 'chat');
    const currentChatJob = currentPath
      ? chatJobs.find(j => j.route && isSameMascotRoute(currentPath, j.route))
      : undefined;
    const latestChatJob = [...chatJobs].sort(
      (a, b) => (b.seq ?? 0) - (a.seq ?? 0) || b.startedAt - a.startedAt
    )[0];
    const chatJob = currentChatJob ?? latestChatJob ?? input.jobs[0];
    const chatActionRoute =
      chatJob.route && (!currentPath || !isSameMascotRoute(currentPath, chatJob.route))
        ? chatJob.route
        : undefined;

    if (chatJob.phase === 'streaming') {
      return {
        mood: 'streaming',
        statusKey: 'AI 正在整理回覆…',
        bubbleKey: 'AI 正在邊寫邊講解…',
        actionRoute: chatActionRoute,
        autoGlasses: input.focusRunning,
        aiBusy: true,
        wideCanvas: true,
      };
    }
    return {
      mood: 'thinking',
      statusKey: 'AI 正在思考中…',
      bubbleKey: 'AI 正在想這題…',
      actionRoute: chatActionRoute,
      autoGlasses: input.focusRunning,
      aiBusy: true,
      wideCanvas: true,
    };
  }

  if (activeReaction) {
    return buildReactionVisual(activeReaction, input.focusRunning, false);
  }

  if (input.focusRunning) {
    return {
      mood: 'focus',
      statusKey: '專注陪讀中',
      autoGlasses: true,
      aiBusy: false,
      wideCanvas: false,
    };
  }

  if (input.idlePhase === 'nap') {
    return {
      mood: 'nap',
      statusKey: '戴上眼罩午睡一下…',
      autoGlasses: false,
      aiBusy: false,
      wideCanvas: true,
    };
  }

  if (input.idlePhase === 'rolling') {
    return {
      mood: 'rolling',
      statusKey: '碌嚟碌去解壓中～',
      autoGlasses: false,
      aiBusy: false,
      wideCanvas: false,
    };
  }

  if (input.idlePhase === 'sitting') {
    return {
      mood: 'sitting',
      statusKey: '坐喺度望住你做嘢～',
      autoGlasses: false,
      aiBusy: false,
      wideCanvas: false,
    };
  }

  return {
    mood: 'idle',
    statusKey: '隨時陪你整理今天的學習',
    autoGlasses: false,
    aiBusy: false,
    wideCanvas: false,
  };
}
