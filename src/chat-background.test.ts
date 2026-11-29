import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancelChatGeneration,
  configureChatBackgroundForTests,
  getChatBackgroundSnapshot,
  resetChatBackgroundForTests,
  setChatBackgroundHost,
  startChatGeneration,
  stopChatGeneration,
  syncStreamingChats,
} from './chat-background';
import type { ChatBackgroundHost } from './chat-background';
import {
  finishAiWork,
  getMascotSnapshot,
  markAiStreaming,
  resetMascotStoreForTests,
  resolveMascotVisual,
  startAiWork,
  updateStarBeanPrefs,
} from './mascot-events';
import type { Chat, ChatMessage } from './types';

function makeChat(id: string, messages: ChatMessage[]): Chat {
  return {
    id,
    title: `Chat ${id}`,
    subjectId: 'maths',
    topicId: 'maths-quadratic',
    mode: 'explain',
    year: 2028,
    teachingLanguage: 'zh-HK',
    createdAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
    messages,
  };
}

function createHost(initialPath = '/learn/c1') {
  let currentPath = initialPath;
  let quietBlocked = false;
  const appliedMessages: { chatId: string; message: ChatMessage }[] = [];
  const appliedSnapshots: Chat[] = [];
  const toasts: { message: string; type?: string; action?: { label: string; run: () => void } }[] = [];
  const navigated: string[] = [];
  let refreshCount = 0;

  const host: ChatBackgroundHost = {
    applyChatMessage: (chatId, message) => {
      appliedMessages.push({ chatId, message });
    },
    applyChatSnapshot: chat => {
      appliedSnapshots.push(chat);
    },
    refresh: async () => {
      refreshCount += 1;
    },
    toast: (message, type, options) => {
      toasts.push({ message, type, action: options?.action });
      return () => {};
    },
    navigate: to => {
      navigated.push(to);
      currentPath = to;
    },
    getCurrentPath: () => currentPath,
    isQuietBlocked: () => quietBlocked,
  };

  return {
    host,
    setPath: (p: string) => {
      currentPath = p;
    },
    setQuietBlocked: (v: boolean) => {
      quietBlocked = v;
    },
    appliedMessages,
    appliedSnapshots,
    toasts,
    navigated,
    getRefreshCount: () => refreshCount,
  };
}

describe('Background AI chat generation manager', () => {
  beforeEach(() => {
    resetChatBackgroundForTests();
    resetMascotStoreForTests();
  });

  afterEach(() => {
    resetChatBackgroundForTests();
    resetMascotStoreForTests();
    vi.useRealTimers();
  });

  it('continues generating after leaving the chat, reattaches live stream state, and finishes with clickable mascot bubble', async () => {
    const h = createHost('/learn/c1');
    setChatBackgroundHost(h.host);

    let finishStream!: () => void;
    let emitDelta!: (text: string) => void;
    let streamSignal!: AbortSignal;

    configureChatBackgroundForTests({
      streamChat: async (id, _content, _attachments, signal, onDelta) => {
        streamSignal = signal;
        emitDelta = text => {
          markAiStreaming(`chat:${id}`);
          onDelta(text);
        };
        startAiWork(`chat:${id}`, 'chat', `/learn/${id}`);
        await new Promise<void>(resolve => {
          finishStream = resolve;
        });
        finishAiWork(`chat:${id}`, 'done', { route: `/learn/${id}`, currentPath: h.host.getCurrentPath() });
        return 'done';
      },
      api: vi.fn().mockResolvedValue({ ok: true }) as any,
      clearPendingChat: vi.fn(),
    });

    const run = startChatGeneration({ chatId: 'c1', content: '給我一題二次方程練習', attachments: [] });

    // User leaves /learn/c1 to /overview while generating.
    h.setPath('/overview');
    expect(streamSignal.aborted).toBe(false);

    emitDelta('第一題：');
    emitDelta('解 x^2 - 5x + 6 = 0');
    expect(getChatBackgroundSnapshot().get('c1')?.stream).toBe('第一題：解 x^2 - 5x + 6 = 0');

    // While away, Starbean shows streaming and clickable route back to /learn/c1.
    let visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/overview',
    });
    expect(visual.mood).toBe('streaming');
    expect(visual.actionRoute).toBe('/learn/c1');

    // Background completes while user is still on /overview.
    finishStream();
    await run;

    expect(getChatBackgroundSnapshot().has('c1')).toBe(false);
    expect(h.getRefreshCount()).toBe(1);
    visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/overview',
    });
    expect(visual.mood).toBe('celebrate');
    expect(visual.bubbleKey).toBe('生成完成！點我回到對話');
    expect(visual.actionRoute).toBe('/learn/c1');
  });

  it('supports concurrent generation in two chats and explicit stop only aborts the targeted chat', async () => {
    const h = createHost('/learn/c1');
    setChatBackgroundHost(h.host);

    const stopCalls: string[] = [];
    const resolvers = new Map<string, () => void>();
    const signals = new Map<string, AbortSignal>();

    configureChatBackgroundForTests({
      streamChat: async (id, _content, _attachments, signal) => {
        signals.set(id, signal);
        startAiWork(`chat:${id}`, 'chat', `/learn/${id}`);
        try {
          await new Promise<void>((resolve, reject) => {
            resolvers.set(id, resolve);
            signal.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          });
          finishAiWork(`chat:${id}`, 'done', { route: `/learn/${id}`, currentPath: h.host.getCurrentPath() });
          return 'done';
        } catch (e) {
          finishAiWork(`chat:${id}`, 'aborted', { route: `/learn/${id}`, currentPath: h.host.getCurrentPath() });
          throw e;
        }
      },
      api: (async (path: string) => {
        stopCalls.push(path);
        return { ok: true };
      }) as any,
      clearPendingChat: vi.fn(),
    });

    const run1 = startChatGeneration({ chatId: 'c1', content: 'Q1', attachments: [] });
    h.setPath('/learn/c2');
    const run2 = startChatGeneration({ chatId: 'c2', content: 'Q2', attachments: [] });

    expect(getChatBackgroundSnapshot().get('c1')?.sending).toBe(true);
    expect(getChatBackgroundSnapshot().get('c2')?.sending).toBe(true);

    // Stop c2 explicitly -> c2 aborts, c1 keeps running!
    stopChatGeneration('c2');
    await run2;

    expect(signals.get('c2')?.aborted).toBe(true);
    expect(signals.get('c1')?.aborted).toBe(false);
    expect(stopCalls).toContain('/chats/c2/stop');
    expect(h.toasts.some(t => t.message === '已停止生成，對話與目前回覆會保留')).toBe(true);
    expect(getMascotSnapshot().reaction).toBeNull();

    // Finish c1 in background while user is still on /learn/c2.
    resolvers.get('c1')?.();
    await run1;

    expect(getMascotSnapshot().reaction?.mood).toBe('celebrate');
    expect(getMascotSnapshot().reaction?.actionRoute).toBe('/learn/c1');
  });

  it('cancels silently when deleting a generating chat without stop or error toast', async () => {
    const h = createHost('/learn/c1');
    setChatBackgroundHost(h.host);

    configureChatBackgroundForTests({
      streamChat: async (id, _c, _a, signal) => {
        startAiWork(`chat:${id}`, 'chat', `/learn/${id}`);
        try {
          await new Promise<void>((_, reject) => {
            signal.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          });
          return 'aborted';
        } catch (e) {
          finishAiWork(`chat:${id}`, 'aborted', { route: `/learn/${id}`, currentPath: h.host.getCurrentPath() });
          throw e;
        }
      },
      api: vi.fn().mockResolvedValue({ ok: true }) as any,
      clearPendingChat: vi.fn(),
    });

    const run = startChatGeneration({ chatId: 'c1', content: 'Q', attachments: [] });
    cancelChatGeneration('c1');
    await run;

    expect(h.toasts).toHaveLength(0);
    expect(getMascotSnapshot().jobs).toHaveLength(0);
    expect(getMascotSnapshot().reaction).toBeNull();
  });

  it('falls back to a clickable toast when Starbean is hidden (unless quiet-blocked by timed quiz)', async () => {
    const h = createHost('/overview');
    setChatBackgroundHost(h.host);
    updateStarBeanPrefs({ hidden: true });

    configureChatBackgroundForTests({
      streamChat: async id => {
        startAiWork(`chat:${id}`, 'chat', `/learn/${id}`);
        finishAiWork(`chat:${id}`, 'done', { route: `/learn/${id}`, currentPath: '/overview' });
        return 'done';
      },
      api: vi.fn().mockResolvedValue({ ok: true }) as any,
      clearPendingChat: vi.fn(),
    });

    await startChatGeneration({ chatId: 'c1', content: 'Q', attachments: [] });
    expect(h.toasts).toHaveLength(1);
    expect(h.toasts[0].message).toBe('生成完成！');
    expect(h.toasts[0].action?.label).toBe('回到對話');
    h.toasts[0].action?.run();
    expect(h.navigated).toEqual(['/learn/c1']);

    // Quiet-blocked (e.g. timed quiz) suppresses fallback toast.
    h.toasts.length = 0;
    h.setPath('/quizzes/q1');
    h.setQuietBlocked(true);
    await startChatGeneration({ chatId: 'c2', content: 'Q2', attachments: [] });
    expect(h.toasts).toHaveLength(0);
  });

  it('recovers streaming chats after page reload in real mode and alerts Starbean on completion', async () => {
    vi.useFakeTimers();
    const h = createHost('/overview');
    setChatBackgroundHost(h.host);

    let pollCount = 0;
    const clearPending = vi.fn();
    configureChatBackgroundForTests({
      isRealMode: () => true,
      pollIntervalMs: 1000,
      clearPendingChat: clearPending,
      api: (async (path: string) => {
        if (path === '/chats/c9') {
          pollCount += 1;
          if (pollCount === 1) {
            return makeChat('c9', [
              { id: 'u1', role: 'user', content: 'hi', status: 'complete' },
              { id: 'a1', role: 'assistant', content: '部分草稿…', status: 'streaming' },
            ]);
          }
          return makeChat('c9', [
            { id: 'u1', role: 'user', content: 'hi', status: 'complete' },
            { id: 'a1', role: 'assistant', content: '完整題目與解析', status: 'complete' },
          ]);
        }
        return { ok: true };
      }) as any,
    });

    const initialStreamingChat = makeChat('c9', [
      { id: 'u1', role: 'user', content: 'hi', status: 'complete' },
      { id: 'a1', role: 'assistant', content: '', status: 'streaming' },
    ]);

    syncStreamingChats([initialStreamingChat]);
    expect(getChatBackgroundSnapshot().get('c9')?.recovering).toBe(true);
    expect(getMascotSnapshot().jobs).toHaveLength(1);

    // Flush immediate first poll (still streaming with partial content -> streaming phase).
    await vi.advanceTimersByTimeAsync(10);
    expect(getMascotSnapshot().jobs[0]?.phase).toBe('streaming');

    // Second poll finishes!
    await vi.advanceTimersByTimeAsync(1000);
    expect(clearPending).toHaveBeenCalledWith('c9');
    expect(getChatBackgroundSnapshot().has('c9')).toBe(false);
    expect(getMascotSnapshot().jobs).toHaveLength(0);
    expect(getMascotSnapshot().reaction?.mood).toBe('celebrate');
    expect(getMascotSnapshot().reaction?.messageKey).toBe('生成完成！點我回到對話');
    expect(getMascotSnapshot().reaction?.actionRoute).toBe('/learn/c9');
  });
});
