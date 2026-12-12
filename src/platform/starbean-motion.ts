import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import {
  STARBEAN_SPRITE_CLIPS,
  computeRollingPhysics,
  resolveStarBeanSpriteSrc,
} from '../mascot-sprites';
import type { StarBeanColor } from '../mascot-visual';

const decodedSpriteSrcs = new Set<string>();
const pendingDecodes = new Map<string, Promise<boolean>>();
const preloadedSkins = new Set<StarBeanColor>();

export function isSpriteDecoded(src: string): boolean {
  return decodedSpriteSrcs.has(src);
}

/**
 * Loads and decodes a WebP sprite image offscreen so switching between 1-frame and 8-frame
 * clips never flashes a mismatched bitmap width/transform.
 */
export function ensureSpriteDecoded(src: string): Promise<boolean> {
  if (decodedSpriteSrcs.has(src)) return Promise.resolve(true);
  const existing = pendingDecodes.get(src);
  if (existing) return existing;
  if (typeof Image === 'undefined') {
    decodedSpriteSrcs.add(src);
    return Promise.resolve(true);
  }
  const promise = new Promise<boolean>(resolve => {
    const img = new Image();
    img.decoding = 'async';
    const done = (ok: boolean) => {
      pendingDecodes.delete(src);
      if (ok) decodedSpriteSrcs.add(src);
      resolve(ok);
    };
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(() => done(true), () => done(true));
      } else {
        done(true);
      }
    };
    img.onerror = () => done(false);
    img.src = src;
  });
  pendingDecodes.set(src, promise);
  return promise;
}

/** Silently pre-decodes all 10 Starbean WebP clips for the active skin after initial paint or skin switch. */
export function preloadAllStarBeanSprites(color: StarBeanColor = 'amber'): void {
  if (preloadedSkins.has(color) || typeof window === 'undefined') return;
  preloadedSkins.add(color);
  const run = () => {
    for (const clip of Object.values(STARBEAN_SPRITE_CLIPS)) {
      void ensureSpriteDecoded(resolveStarBeanSpriteSrc(clip, color));
    }
  };
  const win = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(run, { timeout: 900 });
  } else {
    setTimeout(run, 250);
  }
}

export interface StarBeanRollingState {
  rollFrame: number;
  rollDir: 'left' | 'right';
  rollShadowScale: number;
}

/**
 * Browser rAF adapter driving 60fps GPU-composited `translate3d` no-slip rolling physics
 * directly on the pet shell DOM element, updating React state only when the 8-frame sprite
 * index or travel direction changes, and auto-pausing when the tab is hidden.
 */
export function useStarBeanRolling(opts: {
  active: boolean;
  shellRef: RefObject<HTMLDivElement | null>;
  posRef: RefObject<{ x: number; y: number }>;
  petWidth: number;
}): StarBeanRollingState {
  const { active, shellRef, posRef, petWidth } = opts;
  const [rollFrame, setRollFrame] = useState(0);
  const [rollDir, setRollDir] = useState<'left' | 'right'>('left');
  const [rollShadowScale, setRollShadowScale] = useState(1);

  useEffect(() => {
    const resetShell = () => {
      if (shellRef.current) shellRef.current.style.transform = '';
      setRollFrame(0);
      setRollShadowScale(1);
    };
    if (!active) {
      resetShell();
      return;
    }
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      resetShell();
      return;
    }

    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const xPos = posRef.current?.x ?? vw - petWidth - 24;
    const inwardSign: -1 | 1 = xPos > vw / 2 ? -1 : 1;
    const desiredRun = vw <= 900 ? 72 : 108;
    const availableRoom =
      inwardSign < 0
        ? Math.max(24, xPos - 16)
        : Math.max(24, vw - xPos - petWidth - 16);
    const maxRun = Math.min(desiredRun, availableRoom);

    let rafId = 0;
    let startTs = 0;
    let pausedElapsed = 0;
    let lastFrame = -1;
    let lastDir: 'left' | 'right' = inwardSign < 0 ? 'left' : 'right';
    setRollDir(lastDir);

    const step = (now: number) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        rafId = 0;
        return;
      }
      if (!startTs) startTs = now - pausedElapsed;
      const elapsed = now - startTs;
      pausedElapsed = elapsed;

      const phys = computeRollingPhysics(elapsed, inwardSign, maxRun);
      if (shellRef.current) {
        shellRef.current.style.transform = `translate3d(${phys.offsetX}px, ${phys.bounceY}px, 0)`;
      }
      if (phys.frameIndex !== lastFrame) {
        lastFrame = phys.frameIndex;
        setRollFrame(phys.frameIndex);
        setRollShadowScale(phys.shadowScale);
      }
      if (phys.direction !== lastDir) {
        lastDir = phys.direction;
        setRollDir(phys.direction);
      }
      rafId = requestAnimationFrame(step);
    };

    const start = () => {
      if (!rafId && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
        startTs = 0;
        rafId = requestAnimationFrame(step);
      }
    };

    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        start();
      }
    };

    start();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
      resetShell();
    };
  }, [active, shellRef, posRef, petWidth]);

  return { rollFrame, rollDir, rollShadowScale };
}
