import { useEffect, useState } from 'react';
import type { StarBeanAccessory, StarBeanColor, StarBeanMood } from './mascot-events';
import {
  STARBEAN_ACCESSORY_ANCHORS,
  resolveStarBeanSpriteClip,
  shouldFlipStarBeanSprite,
} from './mascot-sprites';
import type { StarBeanSpriteClip } from './mascot-sprites';
import {
  ensureSpriteDecoded,
  isSpriteDecoded,
  preloadAllStarBeanSprites,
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
  onSpriteError: () => void;
}

function SpriteAccessoryOverlay({
  accessory,
  clip,
  mood,
}: {
  accessory: StarBeanAccessory;
  clip: StarBeanSpriteClip;
  mood: StarBeanMood;
}) {
  if (accessory === 'none' || mood === 'rolling' || clip.wide) return null;
  if (accessory === 'glasses' && clip.id === 'focus') return null;

  const anchor = STARBEAN_ACCESSORY_ANCHORS[clip.id];
  if (!anchor) return null;

  const { leftEyeX, rightEyeX, eyeY, lensR, templeLeftX, templeRightX, crownX, crownY, earX, earY } = anchor;
  const bridgeLeft = leftEyeX + lensR;
  const bridgeRight = rightEyeX - lensR;
  const leftRimOuter = leftEyeX - lensR;
  const rightRimOuter = rightEyeX + lensR;

  return (
    <svg className="sb-sprite-acc" viewBox="0 0 192 192" fill="none" aria-hidden="true">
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
    </svg>
  );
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
  // Double-buffered clip state: never apply targetClip's width/frames until its WebP bitmap is decoded!
  const [displayedClip, setDisplayedClip] = useState<StarBeanSpriteClip>(targetClip);
  const [internalFrame, setInternalFrame] = useState(0);

  // Sync targetClip -> displayedClip atomically after offscreen decode (0ms when preloaded)
  useEffect(() => {
    preloadAllStarBeanSprites();
    if (displayedClip.src === targetClip.src) return;
    if (isSpriteDecoded(targetClip.src)) {
      setDisplayedClip(targetClip);
      setInternalFrame(0);
      return;
    }
    let cancelled = false;
    void ensureSpriteDecoded(targetClip.src).then(ok => {
      if (cancelled) return;
      if (ok) {
        setDisplayedClip(targetClip);
        setInternalFrame(0);
      } else {
        onSpriteError();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [targetClip, displayedClip.src, onSpriteError]);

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

  const spriteClasses = [
    'starbean-sprite',
    `sb-mood-${mood}`,
    `sb-clip-${displayedClip.id}`,
    displayedClip.wide ? 'sb-wide-scene' : '',
    animated ? 'sb-animated' : '',
    color !== 'amber' ? `sb-skin-${color}` : '',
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
    >
      {showShadow && (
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
              <img
                key={displayedClip.src}
                className="sb-sprite-sheet"
                src={displayedClip.src}
                alt=""
                draggable={false}
                decoding="async"
                style={{
                  width: `${displayedClip.frames * 100}%`,
                  transform: `translate3d(-${(activeFrame / displayedClip.frames) * 100}%, 0, 0)`,
                }}
                onError={onSpriteError}
              />
            </span>
            <SpriteAccessoryOverlay accessory={accessory} clip={displayedClip} mood={mood} />
          </span>
        </span>
      </span>
    </span>
  );
}
