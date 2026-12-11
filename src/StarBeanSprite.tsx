import { useEffect, useState } from 'react';
import type { StarBeanAccessory, StarBeanColor, StarBeanMood } from './mascot-events';
import { resolveStarBeanSpriteClip, shouldFlipStarBeanSprite } from './mascot-sprites';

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
  mood,
  wide,
}: {
  accessory: StarBeanAccessory;
  mood: StarBeanMood;
  wide: boolean;
}) {
  if (accessory === 'none' || mood === 'rolling' || wide) return null;
  if (accessory === 'glasses' && mood === 'focus') return null;

  return (
    <svg className="sb-sprite-acc" viewBox="0 0 192 192" fill="none" aria-hidden="true">
      {accessory === 'sprout' && (
        <g className="sb-accessory-sprout">
          <path d="M97 36 C97 25 97 19 97 14" stroke={INK} strokeWidth="5.2" strokeLinecap="round" />
          <path
            d="M97 18 C87 7 74 9 74 17 C74 23 87 26 97 20 Z"
            fill="#46B978"
            stroke={INK}
            strokeWidth="4.2"
            strokeLinejoin="round"
          />
          <path
            d="M97 17 C107 6 120 7 120 15 C120 22 107 25 97 19 Z"
            fill="#5FD08E"
            stroke={INK}
            strokeWidth="4.2"
            strokeLinejoin="round"
          />
        </g>
      )}
      {accessory === 'book' && (
        <g className="sb-accessory-book">
          <path d="M74 26 L120 21 L125 34 L79 39 Z" fill="#1E6048" stroke={INK} strokeWidth="4.4" strokeLinejoin="round" />
          <path d="M77 38 L123 33 L123 40 L78 45 Z" fill="#F7EEDB" stroke={INK} strokeWidth="3.6" strokeLinejoin="round" />
          <path d="M110 35 L111.5 46 L106 42.5 L102 46.5 L102 35.5 Z" fill="#F5B72F" stroke={INK} strokeWidth="2.2" />
        </g>
      )}
      {accessory === 'starclip' && (
        <path
          className="sb-accessory-starclip"
          d="M126 24 L130 33 L140 34.4 L132.8 41.2 L134.5 51 L126 46.4 L117.5 51 L119.2 41.2 L112 34.4 L122 33 Z"
          fill="#F7CC45"
          stroke={INK}
          strokeWidth="3.6"
          strokeLinejoin="round"
        />
      )}
      {accessory === 'glasses' && (
        <g className="sb-accessory-glasses">
          <circle cx="94" cy="79" r="14.5" stroke={INK} strokeWidth="4.2" fill="rgba(255,255,255,0.18)" />
          <circle cx="126" cy="79" r="14.5" stroke={INK} strokeWidth="4.2" fill="rgba(255,255,255,0.18)" />
          <path d="M108.5 79 L111.5 79 M71 76 L79.5 78 M140.5 78 L147 76" stroke={INK} strokeWidth="3.8" strokeLinecap="round" />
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
  const clip = resolveStarBeanSpriteClip(mood, compact);
  const [internalFrame, setInternalFrame] = useState(0);

  useEffect(() => {
    setInternalFrame(0);
    if (frameIndex !== undefined || !animated || clip.frames <= 1 || clip.fps <= 0) {
      return;
    }
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const timeline = clip.timeline ?? Array.from({ length: clip.frames }, (_, i) => i);
    const frameMs = 1000 / clip.fps;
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
  }, [clip, frameIndex, animated]);

  const activeFrame =
    frameIndex !== undefined
      ? ((frameIndex % clip.frames) + clip.frames) % clip.frames
      : internalFrame % clip.frames;
  const width = clip.wide ? Math.round(size * 1.56) : size;
  const height = clip.wide ? Math.round(size * 1.04) : size;
  const flipped = shouldFlipStarBeanSprite(clip, facing);

  const spriteClasses = [
    'starbean-sprite',
    `sb-mood-${mood}`,
    `sb-clip-${clip.id}`,
    clip.wide ? 'sb-wide-scene' : '',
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
      data-clip={clip.id}
      data-frame={activeFrame}
      data-frames={clip.frames}
    >
      {showShadow && (
        <span
          className="sb-sprite-shadow"
          style={{ transform: `translateX(-50%) scaleX(${shadowScale})` }}
          aria-hidden="true"
        />
      )}
      <span
        className={`sb-sprite-stage ${flipped ? 'is-flipped' : ''}`}
        style={sittingGazeTransform ? { transform: sittingGazeTransform } : undefined}
      >
        <span className="sb-sprite-viewport">
          <img
            className="sb-sprite-sheet"
            src={clip.src}
            alt=""
            draggable={false}
            decoding="async"
            style={{
              width: `${clip.frames * 100}%`,
              transform: `translate3d(-${(activeFrame / clip.frames) * 100}%, 0, 0)`,
            }}
            onError={onSpriteError}
          />
        </span>
        <SpriteAccessoryOverlay accessory={accessory} mood={mood} wide={clip.wide} />
      </span>
    </span>
  );
}
