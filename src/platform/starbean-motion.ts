import { useEffect, useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
import {
  STARBEAN_SPRITE_CLIPS,
  computeRollingPhysics,
  resolveStarBeanSpriteSrc,
} from '../mascot-sprites';
import type { StarBeanSpriteClip } from '../mascot-sprites';
import type { StarBeanColor } from '../mascot-visual';

/**
 * Strongly retained decoded HTMLImageElement cache (keyed by sprite URL).
 * Keeping the Image instances pinned in memory prevents Chromium GC from evicting
 * decoded bitmaps and prevents `Cache-Control: no-cache` from triggering a 304 round-trip
 * (and blank frames!) every time Starbean switches actions.
 */
const decodedSpriteImages = new Map<string, HTMLImageElement>();
const pendingDecodes = new Map<string, Promise<HTMLImageElement | null>>();
const preloadedSkins = new Set<StarBeanColor>();

export function getDecodedSpriteImage(src: string): HTMLImageElement | null {
  const img = decodedSpriteImages.get(src) ?? null;
  if (img && img.complete && img.naturalWidth > 0) return img;
  return null;
}

export function isSpriteDecoded(src: string): boolean {
  return getDecodedSpriteImage(src) !== null;
}

/**
 * Loads, decodes, and retains an HTMLImageElement offscreen so switching actions or skins
 * blits synchronously to canvas in < 0.1ms with zero network revalidation and zero blank frames.
 */
export function ensureSpriteDecoded(src: string): Promise<HTMLImageElement | null> {
  const cached = getDecodedSpriteImage(src);
  if (cached) return Promise.resolve(cached);
  const existing = pendingDecodes.get(src);
  if (existing) return existing;
  if (typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  const promise = new Promise<HTMLImageElement | null>(resolve => {
    const img = new Image();
    img.decoding = 'async';
    const done = (ok: boolean) => {
      pendingDecodes.delete(src);
      if (ok && img.complete && img.naturalWidth > 0) {
        decodedSpriteImages.set(src, img);
        resolve(img);
      } else {
        resolve(null);
      }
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

/** Silently pre-decodes and pins all 10 Starbean WebP clips for the active skin in RAM. */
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

/**
 * Synchronously blits a single frame from a retained decoded HTMLImageElement onto a high-DPI
 * `<canvas>` with exact source cropping — mathematically impossible to squish 8 frames into 1
 * or flash blank during action transitions.
 */
export function useStarBeanCanvasBlit(opts: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  image: HTMLImageElement | null;
  clip: StarBeanSpriteClip;
  frameIndex: number;
  width: number;
  height: number;
}): void {
  const { canvasRef, image, clip, frameIndex, width, height } = opts;

  useIsomorphicLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image || !image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      return;
    }
    const dpr = typeof window !== 'undefined' ? Math.min(3, Math.max(1, window.devicePixelRatio || 1)) : 1;
    const pixelW = Math.max(1, Math.round(width * dpr));
    const pixelH = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const safeFrames = Math.max(1, clip.frames);
    const frame = ((frameIndex % safeFrames) + safeFrames) % safeFrames;
    // Derive cell dimensions directly from natural bitmap size so custom/updated packs never crop wrong
    const cellW = image.naturalWidth / safeFrames;
    const cellH = image.naturalHeight;
    const sx = frame * cellW;

    ctx.clearRect(0, 0, pixelW, pixelH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, sx, 0, cellW, cellH, 0, 0, pixelW, pixelH);
  }, [canvasRef, image, clip, frameIndex, width, height]);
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
