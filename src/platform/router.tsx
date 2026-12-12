import type { ReactNode } from 'react';
import { BrowserRouter, HashRouter } from 'react-router-dom';

export type RouterMode = 'browser' | 'hash';

export function resolveRouterMode(envMode?: string, protocol?: string): RouterMode {
  const env = (envMode ?? '').trim().toLowerCase();
  if (env === 'hash' || env === 'browser') return env;
  return protocol === 'file:' ? 'hash' : 'browser';
}

export function AppRouter({ children, mode }: { children: ReactNode; mode?: RouterMode }) {
  const resolved = mode ?? resolveRouterMode(
    import.meta.env.VITE_ROUTER_MODE,
    typeof window !== 'undefined' ? window.location.protocol : undefined,
  );
  return resolved === 'hash' ? <HashRouter>{children}</HashRouter> : <BrowserRouter>{children}</BrowserRouter>;
}
