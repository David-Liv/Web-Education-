import { ApiError, api, clearPendingChat, realMode, streamChat } from './api/client';
import {
  clearMascotReactionForRoute,
  finishAiWork,
  getMascotSnapshot,
  isSameMascotRoute,
  markAiStreaming,
  startAiWork,
} from './mascot-events';
import type { Attachment, Chat, ChatMessage } from './types';

export interface ChatLessonOptions {
  questionId?: string;
  lessonAction?: 'next' | 'revise';
  sourceDocumentId?: string;
  documentId?: string;
}

export interface ChatGenerationState {
  chatId: string;
  sending: boolean;
  recovering: boolean;
  stream: string;
  liveMessageId: string | null;
  optimistic: {
    content: string;
    attachments: Attachment[];
  } | null;
}

export interface ChatBackgroundHost {
  applyChatMessage: (chatId: string, message: ChatMessage, user?: ChatMessage) => void;
  applyChatSnapshot: (chat: Chat) => void;
  refresh: () => Promise<void>;
  toast: (
    message: string,
    type?: 'success' | 'error',
    options?: { duration?: number; action?: { label: string; run: () => void } }
  ) => () => void;
  navigate: (to: string) => void;
  getCurrentPath: () => string;
  isQuietBlocked: () => boolean;
}

interface ChatRunnerEntry {
  state: ChatGenerationState;
  controller: AbortController | null;
  pollTimer: ReturnType<typeof setInterval> | null;
  recoveryJobId: string | null;
  trackedMessageId: string | null;
  runToken: number;
  stoppedByUser: boolean;
  cancelledSilently: boolean;
}

export interface ChatBackgroundDeps {
  streamChat: typeof streamChat;
  api: typeof api;
  clearPendingChat: typeof clearPendingChat;
  isRealMode: () => boolean;
  pollIntervalMs: number;
}

const DEFAULT_DEPS: ChatBackgroundDeps = {
  streamChat,
  api,
  clearPendingChat,
  isRealMode: () => realMode,
  pollIntervalMs: 2000,
};

export const IDLE_CHAT_GENERATION: ChatGenerationState = {
  chatId: '',
  sending: false,
  recovering: false,
  stream: '',
  liveMessageId: null,
  optimistic: null,
};

let deps: ChatBackgroundDeps = { ...DEFAULT_DEPS };
let host: ChatBackgroundHost | null = null;
let runCounter = 0;
const entries = new Map<string, ChatRunnerEntry>();
const listeners = new Set<() => void>();
let snapshotMap: ReadonlyMap<string, ChatGenerationState> = new Map();

function notify(): void {
  const next = new Map<string, ChatGenerationState>();
  for (const [id, entry] of entries) {
    next.set(id, { ...entry.state });
  }
  snapshotMap = next;
  for (const listener of listeners) listener();
}

export function subscribeChatBackground(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getChatBackgroundSnapshot(): ReadonlyMap<string, ChatGenerationState> {
  return snapshotMap;
}

export function setChatBackgroundHost(nextHost: ChatBackgroundHost | null): void {
  host = nextHost;
}

function getCurrentPath(): string {
  return host ? host.getCurrentPath() : '';
}

function isAwayFromChat(chatId: string): boolean {
  const currentPath = getCurrentPath();
  if (!currentPath) return false;
  return !isSameMascotRoute(currentPath, `/learn/${chatId}`);
}

function notifyHiddenMascotToast(chatId: string, outcome: 'done' | 'error'): void {
  if (!host) return;
  if (!isAwayFromChat(chatId)) return;
  if (!getMascotSnapshot().prefs.hidden) return;
  if (host.isQuietBlocked()) return;
  const route = `/learn/${chatId}`;
  if (outcome === 'done') {
    host.toast('生成完成！', 'success', {
      duration: 7500,
      action: { label: '回到對話', run: () => host?.navigate(route) },
    });
  } else {
    host.toast('AI 生成失敗，點我回到對話重試', 'error', {
      duration: 7500,
      action: { label: '回到對話', run: () => host?.navigate(route) },
    });
  }
}

function clearEntryResources(entry: ChatRunnerEntry): void {
  if (entry.pollTimer) {
    clearInterval(entry.pollTimer);
    entry.pollTimer = null;
  }
}

export async function startChatGeneration(input: {
  chatId: string;
  content: string;
  attachments: Attachment[];
  lesson?: ChatLessonOptions;
}): Promise<void> {
  const { chatId, content, attachments, lesson } = input;
  if (entries.has(chatId)) return;

  runCounter += 1;
  const runToken = runCounter;
  const controller = new AbortController();
  const entry: ChatRunnerEntry = {
    state: {
      chatId,
      sending: true,
      recovering: false,
      stream: '',
      liveMessageId: null,
      optimistic: { content, attachments },
    },
    controller,
    pollTimer: null,
    recoveryJobId: null,
    trackedMessageId: null,
    runToken,
    stoppedByUser: false,
    cancelledSilently: false,
  };
  entries.set(chatId, entry);
  notify();

  try {
    const outcome = await deps.streamChat(
      chatId,
      content,
      attachments.map(a => a.id),
      controller.signal,
      text => {
        const active = entries.get(chatId);
        if (!active || active.runToken !== runToken) return;
        active.state = { ...active.state, stream: active.state.stream + text };
        notify();
      },
      (message, user) => {
        host?.applyChatMessage(chatId, message, user);
        const active = entries.get(chatId);
        if (!active || active.runToken !== runToken) return;
        active.state = {
          ...active.state,
          liveMessageId: message.id,
          optimistic: null,
        };
        notify();
      },
      undefined,
      lesson
    );
    if (!entry.cancelledSilently && (outcome === 'done' || outcome === 'error')) {
      notifyHiddenMascotToast(chatId, outcome);
    }
  } catch (e) {
    if (!entry.cancelledSilently) {
      if ((e as Error).name === 'AbortError') {
        if (entry.stoppedByUser) {
          host?.toast('已停止生成，對話與目前回覆會保留');
        }
      } else if (!isAwayFromChat(chatId)) {
        host?.toast((e as Error).message, 'error');
      } else {
        notifyHiddenMascotToast(chatId, 'error');
      }
    }
  } finally {
    if (!entry.cancelledSilently) {
      await host?.refresh().catch(() => {});
    }
    if (entries.get(chatId)?.runToken === runToken) {
      clearEntryResources(entry);
      entries.delete(chatId);
      notify();
    }
  }
}

export async function retryChatGeneration(chatId: string, messageId: string): Promise<void> {
  if (entries.has(chatId)) return;

  runCounter += 1;
  const runToken = runCounter;
  const controller = new AbortController();
  const entry: ChatRunnerEntry = {
    state: {
      chatId,
      sending: true,
      recovering: false,
      stream: '',
      liveMessageId: messageId,
      optimistic: null,
    },
    controller,
    pollTimer: null,
    recoveryJobId: null,
    trackedMessageId: messageId,
    runToken,
    stoppedByUser: false,
    cancelledSilently: false,
  };
  entries.set(chatId, entry);
  notify();

  try {
    const outcome = await deps.streamChat(
      chatId,
      '',
      [],
      controller.signal,
      text => {
        const active = entries.get(chatId);
        if (!active || active.runToken !== runToken) return;
        active.state = { ...active.state, stream: active.state.stream + text };
        notify();
      },
      (message, user) => {
        host?.applyChatMessage(chatId, message, user);
      },
      messageId
    );
    if (!entry.cancelledSilently && (outcome === 'done' || outcome === 'error')) {
      notifyHiddenMascotToast(chatId, outcome);
    }
  } catch (e) {
    if (!entry.cancelledSilently) {
      if ((e as Error).name === 'AbortError') {
        if (entry.stoppedByUser) {
          host?.toast('已停止生成，對話與目前回覆會保留');
        }
      } else if (!isAwayFromChat(chatId)) {
        host?.toast((e as Error).message, 'error');
      } else {
        notifyHiddenMascotToast(chatId, 'error');
      }
    }
  } finally {
    if (!entry.cancelledSilently) {
      await host?.refresh().catch(() => {});
    }
    if (entries.get(chatId)?.runToken === runToken) {
      clearEntryResources(entry);
      entries.delete(chatId);
      notify();
    }
  }
}

export function stopChatGeneration(chatId: string): void {
  const entry = entries.get(chatId);
  if (entry) {
    entry.stoppedByUser = true;
    if (entry.controller) {
      entry.controller.abort();
    } else if (entry.recoveryJobId) {
      clearEntryResources(entry);
      finishAiWork(entry.recoveryJobId, 'aborted', {
        route: `/learn/${chatId}`,
        currentPath: getCurrentPath(),
      });
      entries.delete(chatId);
      notify();
      host?.toast('已停止生成，對話與目前回覆會保留');
    }
  }
  deps.clearPendingChat(chatId);
  void deps
    .api(`/chats/${chatId}/stop`, 'POST')
    .then(() => host?.refresh())
    .catch(() => {});
}

export function cancelChatGeneration(chatId: string): void {
  const entry = entries.get(chatId);
  if (entry) {
    entry.cancelledSilently = true;
    clearEntryResources(entry);
    if (entry.controller) {
      entry.controller.abort();
    }
    if (entry.recoveryJobId) {
      finishAiWork(entry.recoveryJobId, 'aborted', {
        route: `/learn/${chatId}`,
        currentPath: getCurrentPath(),
      });
    }
    entries.delete(chatId);
    notify();
  }
  deps.clearPendingChat(chatId);
  clearMascotReactionForRoute(`/learn/${chatId}`);
}

export function cancelAllChatGenerations(): void {
  for (const chatId of [...entries.keys()]) {
    cancelChatGeneration(chatId);
  }
}

function startRecoveryPolling(chat: Chat, streamingMessage: ChatMessage): void {
  if (entries.has(chat.id)) return;
  runCounter += 1;
  const runToken = runCounter;
  const chatId = chat.id;
  const chatRoute = `/learn/${chatId}`;
  const recoveryJobId = `chat-recover:${chatId}:${runToken}`;

  startAiWork(recoveryJobId, 'chat', chatRoute);
  if (streamingMessage.content.trim()) {
    markAiStreaming(recoveryJobId);
  }

  let polling = false;
  const entry: ChatRunnerEntry = {
    state: {
      chatId,
      sending: false,
      recovering: true,
      stream: '',
      liveMessageId: streamingMessage.id,
      optimistic: null,
    },
    controller: null,
    pollTimer: null,
    recoveryJobId,
    trackedMessageId: streamingMessage.id,
    runToken,
    stoppedByUser: false,
    cancelledSilently: false,
  };

  const poll = async () => {
    if (polling) return;
    const active = entries.get(chatId);
    if (!active || active.runToken !== runToken || active.cancelledSilently) return;
    polling = true;
    try {
      const value = await deps.api<Chat>(`/chats/${chatId}`);
      const current = entries.get(chatId);
      if (!current || current.runToken !== runToken || current.cancelledSilently) return;
      host?.applyChatSnapshot(value);
      const stillStreaming = value.messages.find(
        m => m.role === 'assistant' && m.status === 'streaming'
      );
      if (stillStreaming) {
        if (stillStreaming.content.trim()) {
          markAiStreaming(recoveryJobId);
        }
        return;
      }

      clearEntryResources(current);
      entries.delete(chatId);
      notify();
      deps.clearPendingChat(chatId);

      const tracked =
        value.messages.find(m => m.id === current.trackedMessageId) ??
        [...value.messages].reverse().find(m => m.role === 'assistant');
      const outcome: 'done' | 'error' | 'aborted' = tracked?.practice?.failed
        ? 'error'
        : tracked?.status === 'interrupted'
          ? 'aborted'
          : 'done';

      finishAiWork(recoveryJobId, outcome, {
        route: chatRoute,
        currentPath: getCurrentPath(),
      });
      if (outcome === 'done' || outcome === 'error') {
        notifyHiddenMascotToast(chatId, outcome);
      }
      void host?.refresh().catch(() => {});
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        const current = entries.get(chatId);
        if (current && current.runToken === runToken) {
          clearEntryResources(current);
          entries.delete(chatId);
          notify();
          deps.clearPendingChat(chatId);
          finishAiWork(recoveryJobId, 'aborted', {
            route: chatRoute,
            currentPath: getCurrentPath(),
          });
        }
      }
      // Transient read failures never trigger another AI call.
    } finally {
      polling = false;
    }
  };

  entry.pollTimer = setInterval(() => {
    void poll();
  }, deps.pollIntervalMs);
  entries.set(chatId, entry);
  notify();
  void poll();
}

export function syncStreamingChats(chats: Chat[]): void {
  if (!deps.isRealMode()) return;
  const existingIds = new Set(chats.map(c => c.id));
  for (const [chatId, entry] of [...entries]) {
    if (entry.state.recovering && !existingIds.has(chatId)) {
      cancelChatGeneration(chatId);
    }
  }
  for (const chat of chats) {
    const streamingMsg = chat.messages.find(
      m => m.role === 'assistant' && m.status === 'streaming'
    );
    if (streamingMsg && !entries.has(chat.id)) {
      startRecoveryPolling(chat, streamingMsg);
    }
  }
}

export function configureChatBackgroundForTests(overrides?: Partial<ChatBackgroundDeps>): void {
  deps = { ...DEFAULT_DEPS, ...overrides };
}

export function resetChatBackgroundForTests(): void {
  cancelAllChatGenerations();
  host = null;
  runCounter = 0;
  deps = { ...DEFAULT_DEPS };
}
