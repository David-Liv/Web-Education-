import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { realMode } from './api/client';
import { useApp } from './state';
import { useFocus } from './focus';
import {
  IDLE_CHAT_GENERATION,
  getChatBackgroundSnapshot,
  setChatBackgroundHost,
  subscribeChatBackground,
  syncStreamingChats,
} from './chat-background';
import type { ChatGenerationState } from './chat-background';

export function useChatGeneration(chatId?: string): ChatGenerationState {
  const snap = useSyncExternalStore(
    subscribeChatBackground,
    getChatBackgroundSnapshot,
    getChatBackgroundSnapshot
  );
  if (!chatId) return IDLE_CHAT_GENERATION;
  return snap.get(chatId) ?? IDLE_CHAT_GENERATION;
}

export function ChatBackgroundHost() {
  const { db, applyChatMessage, applyChatSnapshot, refresh, toast } = useApp();
  const focus = useFocus();
  const location = useLocation();
  const navigate = useNavigate();

  const onQuizSession = /^\/quizzes\/[^/]+/.test(location.pathname);
  const activeTimedQuiz =
    onQuizSession &&
    db.quizzes.some(
      q => location.pathname.endsWith('/' + q.id) && !q.submittedAt && q.kind === 'timed'
    );

  const hostRef = useRef({
    applyChatMessage,
    applyChatSnapshot,
    refresh,
    toast,
    navigate,
    pathname: location.pathname,
    quietBlocked: activeTimedQuiz || focus.isLocked,
  });
  hostRef.current = {
    applyChatMessage,
    applyChatSnapshot,
    refresh,
    toast,
    navigate,
    pathname: location.pathname,
    quietBlocked: activeTimedQuiz || focus.isLocked,
  };

  useEffect(() => {
    setChatBackgroundHost({
      applyChatMessage: (chatId, message, user) =>
        hostRef.current.applyChatMessage(chatId, message, user),
      applyChatSnapshot: chat => hostRef.current.applyChatSnapshot(chat),
      refresh: () => hostRef.current.refresh(),
      toast: (message, type, options) => hostRef.current.toast(message, type, options),
      navigate: to => hostRef.current.navigate(to),
      getCurrentPath: () => hostRef.current.pathname,
      isQuietBlocked: () => hostRef.current.quietBlocked,
    });
    return () => setChatBackgroundHost(null);
  }, []);

  useEffect(() => {
    if (realMode) syncStreamingChats(db.chats);
  }, [db.chats]);

  return null;
}
