import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { computeRollingPhysics } from '../mascot-sprites';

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
