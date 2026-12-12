import { useEffect, useRef, useState } from 'react';
import type { StarBeanAccessory, StarBeanColor, StarBeanMood } from './mascot-events';
import {
  STARBEAN_ACCESSORY_ANCHORS,
  getStarBeanAccessoryOffset,
  hasDedicatedStarBeanSkin,
  resolveStarBeanSpriteClip,
  resolveStarBeanSpriteSrc,
  shouldFlipStarBeanSprite,
} from './mascot-sprites';
import type { StarBeanSpriteClip } from './mascot-sprites';
import {
  ensureSpriteDecoded,
  getDecodedSpriteImage,
  preloadAllStarBeanSprites,
  useStarBeanCanvasBlit,
} from './platform/starbean-motion';

const INK = '#18201C';

export interface StarBeanSpriteProps {
  mood: StarBeanMood;
  color: StarBeanColor;
  accessory: StarBeanAccessory;
  size: number;
  className: string;
  facing: 'right' | 'left';
  animated: boolean;
  showShadow: boolean;
  compact: boolean;
  lookX: number;
  lookY: number;
  frameIndex?: number;
  shadowScale: number;
  label?: string;
  onSpriteError: (src: string) => void;
}

function SpriteAccessoryOverlay({
  accessory,
  clip,
  activeFrame,
}: {
  accessory: StarBeanAccessory;
  clip: StarBeanSpriteClip;
  activeFrame: number;
}) {
  if (accessory === 'none' || clip.id === 'rolling') return null;
  if (accessory === 'glasses' && (clip.id === 'focus' || clip.id === 'nap')) return null;

  const anchor = STARBEAN_ACCESSORY_ANCHORS[clip.id];
  if (!anchor) return null;

  const { leftEyeX, rightEyeX, eyeY, lensR, templeLeftX, templeRightX, crownX, crownY, earX, earY } = anchor;
  const { dx, dy } = getStarBeanAccessoryOffset(clip.id, activeFrame);
  const trackTransform = dx !== 0 || dy !== 0 ? `translate(${dx}, ${dy})` : undefined;
  const bridgeLeft = leftEyeX + lensR;
  const bridgeRight = rightEyeX - lensR;
  const leftRimOuter = leftEyeX - lensR;
  const rightRimOuter = rightEyeX + lensR;

  return (
    <svg
      className="sb-sprite-acc"
      viewBox={`0 0 ${clip.frameWidth} ${clip.frameHeight}`}
      fill="none"
      aria-hidden="true"
    >
      <g className="sb-accessory-track" transform={trackTransform}>
        {accessory === 'sprout' && (
          <g className="sb-accessory-sprout" transform={`translate(${crownX - 97}, ${crownY - 36})`}>
            <path d="M97 36 C97 25 97 19 97 14" stroke={INK} strokeWidth="5" strokeLinecap="round" />
            <path
              d="M97 18 C87 7 74 9 74 17 C74 23 87 26 97 20 Z"
              fill="#46B978"
              stroke={INK}
              strokeWidth="4"
              strokeLinejoin="round"
            />
            <path
              d="M97 17 C107 6 120 7 120 15 C120 22 107 25 97 19 Z"
              fill="#5FD08E"
              stroke={INK}
              strokeWidth="4"
              strokeLinejoin="round"
            />
          </g>
        )}
        {accessory === 'book' && (
          <g className="sb-accessory-book" transform={`translate(${crownX - 97}, ${crownY - 37})`}>
            <path d="M74 26 L120 21 L125 34 L79 39 Z" fill="#1E6048" stroke={INK} strokeWidth="4.2" strokeLinejoin="round" />
            <path d="M77 38 L123 33 L123 40 L78 45 Z" fill="#F7EEDB" stroke={INK} strokeWidth="3.4" strokeLinejoin="round" />
            <path d="M110 35 L111.5 46 L106 42.5 L102 46.5 L102 35.5 Z" fill="#F5B72F" stroke={INK} strokeWidth="2.1" />
          </g>
        )}
        {accessory === 'starclip' && (
          <path
            className="sb-accessory-starclip"
            transform={`translate(${earX - 126}, ${earY - 37})`}
            d="M126 24 L130 33 L140 34.4 L132.8 41.2 L134.5 51 L126 46.4 L117.5 51 L119.2 41.2 L112 34.4 L122 33 Z"
            fill="#F7CC45"
            stroke={INK}
            strokeWidth="3.4"
            strokeLinejoin="round"
          />
        )}
        {accessory === 'glasses' && (
          <g className="sb-accessory-glasses">
            <circle cx={leftEyeX} cy={eyeY} r={lensR} stroke={INK} strokeWidth="3.1" fill="rgba(255,255,255,0.16)" />
            <circle cx={rightEyeX} cy={eyeY} r={lensR} stroke={INK} strokeWidth="3.1" fill="rgba(255,255,255,0.16)" />
            {bridgeRight > bridgeLeft && (
              <path
                d={`M${bridgeLeft} ${eyeY - 1} Q${(bridgeLeft + bridgeRight) / 2} ${eyeY - 3.5} ${bridgeRight} ${eyeY - 1}`}
                stroke={INK}
                strokeWidth="3"
                strokeLinecap="round"
              />
            )}
            {templeLeftX < leftRimOuter && (
              <path d={`M${templeLeftX} ${eyeY - 2} L${leftRimOuter} ${eyeY - 0.5}`} stroke={INK} strokeWidth="3" strokeLinecap="round" />
            )}
            {templeRightX > rightRimOuter && (
              <path d={`M${rightRimOuter} ${eyeY - 0.5} L${templeRightX} ${eyeY - 2}`} stroke={INK} strokeWidth="3" strokeLinecap="round" />
            )}
          </g>
        )}
      </g>
    </svg>
  );
}

interface DisplayedSprite {
  clip: StarBeanSpriteClip;
  src: string;
  image: HTMLImageElement | null;
  color: StarBeanColor;
  useCssFilter: boolean;
}

export function StarBeanSprite({
  mood,
  color,
  accessory,
  size,
  className,
  facing,
  animated,
  showShadow,
  compact,
  lookX,
  lookY,
  frameIndex,
  shadowScale,
  label,
  onSpriteError,
}: StarBeanSpriteProps) {
  const targetClip = resolveStarBeanSpriteClip(mood, compact);
  const targetDedicatedSkin = hasDedicatedStarBeanSkin(color);
  const targetSrc = resolveStarBeanSpriteSrc(targetClip, color);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onErrorRef = useRef(onSpriteError);
  onErrorRef.current = onSpriteError;

  // Double-buffered state holding a strongly retained HTMLImageElement so switching actions
  // NEVER unmounts DOM, NEVER triggers no-cache 304 round-trips, and NEVER paints a blank frame.
  const [displayed, setDisplayed] = useState<DisplayedSprite>(() => ({
    clip: targetClip,
    src: targetSrc,
    image: getDecodedSpriteImage(targetSrc),
    color,
    useCssFilter: !targetDedicatedSkin,
  }));
  const displayedClip = displayed.clip;
  const [internalFrame, setInternalFrame] = useState(0);

  // Sync (targetClip, targetSrc) -> displayed atomically only once a live decoded HTMLImageElement is pinned in RAM
  useEffect(() => {
    preloadAllStarBeanSprites(color);
    const nextFilter = !targetDedicatedSkin;
    const cached = getDecodedSpriteImage(targetSrc);
    if (
      displayed.src === targetSrc &&
      displayed.clip.id === targetClip.id &&
      displayed.color === color &&
      displayed.useCssFilter === nextFilter &&
      displayed.image !== null
    ) {
      return;
    }
    const clipChanged = displayed.clip.id !== targetClip.id;
    if (cached) {
      setDisplayed({ clip: targetClip, src: targetSrc, image: cached, color, useCssFilter: nextFilter });
      if (clipChanged) setInternalFrame(0);
      return;
    }
    let cancelled = false;
    void ensureSpriteDecoded(targetSrc).then(async img => {
      if (cancelled) return;
      if (img) {
        setDisplayed({ clip: targetClip, src: targetSrc, image: img, color, useCssFilter: nextFilter });
        if (clipChanged) setInternalFrame(0);
        return;
      }
      if (targetSrc !== targetClip.src) {
        const baseImg = await ensureSpriteDecoded(targetClip.src);
        if (cancelled) return;
        if (baseImg) {
          setDisplayed({ clip: targetClip, src: targetClip.src, image: baseImg, color, useCssFilter: true });
          if (clipChanged) setInternalFrame(0);
          return;
        }
      }
      onErrorRef.current(targetClip.src);
    });
    return () => {
      cancelled = true;
    };
  }, [
    targetClip,
    targetSrc,
    targetDedicatedSkin,
    color,
    displayed.src,
    displayed.clip.id,
    displayed.color,
    displayed.useCssFilter,
    displayed.image,
  ]);

  // Animated sprite strip ticker (auto-pauses on hidden tab or reduced motion)
  useEffect(() => {
    setInternalFrame(0);
    if (frameIndex !== undefined || !animated || displayedClip.frames <= 1 || displayedClip.fps <= 0) {
      return;
    }
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const timeline = displayedClip.timeline ?? Array.from({ length: displayedClip.frames }, (_, i) => i);
    const frameMs = 1000 / displayedClip.fps;
    let rafId = 0;
    let startTs = 0;
    let lastFrame = -1;

    const tick = (now: number) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        rafId = 0;
        return;
      }
      if (!startTs) startTs = now;
      const step = Math.floor((now - startTs) / frameMs) % timeline.length;
      const nextFrame = timeline[step] ?? 0;
      if (nextFrame !== lastFrame) {
        lastFrame = nextFrame;
        setInternalFrame(nextFrame);
      }
      rafId = requestAnimationFrame(tick);
    };

    const start = () => {
      if (!rafId && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
        startTs = 0;
        rafId = requestAnimationFrame(tick);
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
    };
  }, [displayedClip, frameIndex, animated]);

  const activeFrame =
    frameIndex !== undefined && displayedClip.id === 'rolling'
      ? ((frameIndex % displayedClip.frames) + displayedClip.frames) % displayedClip.frames
      : internalFrame % displayedClip.frames;
  const width = displayedClip.wide ? Math.round(size * 1.56) : size;
  const height = displayedClip.wide ? Math.round(size * 1.04) : size;
  const flipped = shouldFlipStarBeanSprite(displayedClip, facing);
  const hasBitmap = displayed.image !== null;

  useStarBeanCanvasBlit({
    canvasRef,
    image: displayed.image,
    clip: displayedClip,
    frameIndex: activeFrame,
    width,
    height,
  });

  const spriteClasses = [
    'starbean-sprite',
    `sb-mood-${mood}`,
    `sb-clip-${displayedClip.id}`,
    displayedClip.wide ? 'sb-wide-scene' : '',
    animated ? 'sb-animated' : '',
    displayed.color !== 'amber' ? `sb-skin-${displayed.color}` : '',
    displayed.useCssFilter && displayed.color !== 'amber' ? 'sb-skin-filter' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const sittingGazeTransform =
    mood === 'sitting' && (lookX !== 0 || lookY !== 0)
      ? `translate3d(${(lookX * 3.2).toFixed(2)}px, ${(lookY * 2).toFixed(2)}px, 0) rotate(${(
          lookX * 3.4
        ).toFixed(2)}deg)`
      : undefined;

  return (
    <span
      className={spriteClasses}
      style={{ width: `${width}px`, height: `${height}px` }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-renderer="sprite"
      data-clip={displayedClip.id}
      data-frame={activeFrame}
      data-frames={displayedClip.frames}
      data-skin={displayed.color}
      data-skin-mode={displayed.useCssFilter ? 'filter' : 'palette'}
      data-bitmap-ready={hasBitmap ? 'true' : 'false'}
    >
      {showShadow && hasBitmap && (
        <span
          className="sb-sprite-shadow"
          style={{ transform: `translateX(-50%) scaleX(${shadowScale})` }}
          aria-hidden="true"
        />
      )}
      <span
        className="sb-sprite-stage"
        style={sittingGazeTransform ? { transform: sittingGazeTransform } : undefined}
      >
        <span className="sb-sprite-motion">
          <span className={`sb-sprite-flip ${flipped ? 'is-flipped' : ''}`}>
            <span className="sb-sprite-viewport">
              <canvas
                ref={canvasRef}
                className="sb-sprite-canvas"
                aria-hidden="true"
              />
            </span>
            {hasBitmap && (
              <SpriteAccessoryOverlay
                accessory={accessory}
                clip={displayedClip}
                activeFrame={activeFrame}
              />
            )}
          </span>
        </span>
      </span>
    </span>
  );
}
