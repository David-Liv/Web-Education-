import type { StarBeanMood } from './mascot-visual';

export type StarBeanSpriteClipId =
  | 'idle'
  | 'working'
  | 'rolling'
  | 'hero_wave'
  | 'celebrate'
  | 'focus'
  | 'sus'
  | 'sitting'
  | 'exhausted'
  | 'nap';

export interface StarBeanSpriteClip {
  id: StarBeanSpriteClipId;
  src: string;
  frames: number;
  frameWidth: number;
  frameHeight: number;
  fps: number;
  wide: boolean;
  /** Optional custom playback frame sequence (indices into 0..frames-1) for natural pacing */
  timeline?: readonly number[];
  /** Native facing direction of the artwork ('right' | 'left' | 'locked') */
  nativeFacing: 'right' | 'left' | 'locked';
}

export const STARBEAN_SPRITE_CLIPS: Record<StarBeanSpriteClipId, StarBeanSpriteClip> = {
  idle: {
    id: 'idle',
    src: '/mascot/starbean/idle.webp',
    frames: 8,
    frameWidth: 192,
    frameHeight: 192,
    fps: 7.5,
    wide: false,
    // Gentle breathing hold -> curious eyes -> soft blink -> cheerful bounce back
    timeline: [0, 0, 1, 2, 1, 0, 0, 0, 3, 4, 5, 6, 7, 0],
    nativeFacing: 'right',
  },
  working: {
    id: 'working',
    src: '/mascot/starbean/working.webp',
    frames: 8,
    frameWidth: 288,
    frameHeight: 192,
    fps: 10,
    wide: true,
    // Energetic paw typing + gentle back-foot kicks + periodic focus blink
    timeline: [0, 1, 2, 0, 1, 2, 3, 4, 5, 6, 7],
    nativeFacing: 'locked',
  },
  rolling: {
    id: 'rolling',
    src: '/mascot/starbean/rolling.webp',
    frames: 8,
    frameWidth: 192,
    frameHeight: 192,
    fps: 12,
    wide: false,
    timeline: [0, 1, 2, 3, 4, 5, 6, 7],
    nativeFacing: 'locked',
  },
  hero_wave: {
    id: 'hero_wave',
    src: '/mascot/starbean/hero_wave.webp',
    frames: 1,
    frameWidth: 192,
    frameHeight: 192,
    fps: 0,
    wide: false,
    nativeFacing: 'right',
  },
  celebrate: {
    id: 'celebrate',
    src: '/mascot/starbean/celebrate.webp',
    frames: 1,
    frameWidth: 192,
    frameHeight: 192,
    fps: 0,
    wide: false,
    nativeFacing: 'right',
  },
  focus: {
    id: 'focus',
    src: '/mascot/starbean/focus.webp',
    frames: 1,
    frameWidth: 192,
    frameHeight: 192,
    fps: 0,
    wide: false,
    nativeFacing: 'right',
  },
  sus: {
    id: 'sus',
    src: '/mascot/starbean/sus.webp',
    frames: 1,
    frameWidth: 192,
    frameHeight: 192,
    fps: 0,
    wide: false,
    // Artwork naturally points accusingly to the left!
    nativeFacing: 'left',
  },
  sitting: {
    id: 'sitting',
    src: '/mascot/starbean/sitting.webp',
    frames: 1,
    frameWidth: 192,
    frameHeight: 192,
    fps: 0,
    wide: false,
    nativeFacing: 'right',
  },
  exhausted: {
    id: 'exhausted',
    src: '/mascot/starbean/exhausted.webp',
    frames: 1,
    frameWidth: 288,
    frameHeight: 192,
    fps: 0,
    wide: true,
    nativeFacing: 'locked',
  },
  nap: {
    id: 'nap',
    src: '/mascot/starbean/nap.webp',
    frames: 1,
    frameWidth: 288,
    frameHeight: 192,
    fps: 0,
    wide: true,
    nativeFacing: 'locked',
  },
};

export function resolveStarBeanSpriteClip(
  mood: StarBeanMood,
  compact = false
): StarBeanSpriteClip {
  switch (mood) {
    case 'thinking':
    case 'streaming':
    case 'quizGenerating':
    case 'grading':
      return compact ? STARBEAN_SPRITE_CLIPS.focus : STARBEAN_SPRITE_CLIPS.working;
    case 'exhausted':
    case 'error':
      return compact ? STARBEAN_SPRITE_CLIPS.sitting : STARBEAN_SPRITE_CLIPS.exhausted;
    case 'nap':
    case 'sleepy':
      return compact ? STARBEAN_SPRITE_CLIPS.sitting : STARBEAN_SPRITE_CLIPS.nap;
    case 'rolling':
      return STARBEAN_SPRITE_CLIPS.rolling;
    case 'sitting':
      return STARBEAN_SPRITE_CLIPS.sitting;
    case 'celebrate':
      return STARBEAN_SPRITE_CLIPS.celebrate;
    case 'focus':
      return STARBEAN_SPRITE_CLIPS.focus;
    case 'sus':
      return STARBEAN_SPRITE_CLIPS.sus;
    case 'happy':
    case 'patrol':
    case 'dragged':
    case 'comfort':
      return STARBEAN_SPRITE_CLIPS.hero_wave;
    case 'idle':
    default:
      return STARBEAN_SPRITE_CLIPS.idle;
  }
}

export interface StarBeanAccessoryAnchor {
  /** Left & right eye centers + lens radius + temple ends in 192x192 sprite coordinates */
  leftEyeX: number;
  rightEyeX: number;
  eyeY: number;
  lensR: number;
  templeLeftX: number;
  templeRightX: number;
  /** Head crown anchor between twin ears for sprout / mini book */
  crownX: number;
  crownY: number;
  /** Front-facing ear tip anchor for star hairclip */
  earX: number;
  earY: number;
}

/** Pixel-calibrated 192x192 overlay anchors measured directly from each WebP clip */
export const STARBEAN_ACCESSORY_ANCHORS: Partial<Record<StarBeanSpriteClipId, StarBeanAccessoryAnchor>> = {
  idle: {
    leftEyeX: 103,
    rightEyeX: 133,
    eyeY: 80,
    lensR: 13,
    templeLeftX: 78,
    templeRightX: 147,
    crownX: 98,
    crownY: 39,
    earX: 123,
    earY: 33,
  },
  hero_wave: {
    leftEyeX: 90,
    rightEyeX: 120,
    eyeY: 77,
    lensR: 13,
    templeLeftX: 65,
    templeRightX: 135,
    crownX: 84,
    crownY: 37,
    earX: 109,
    earY: 31,
  },
  celebrate: {
    leftEyeX: 92,
    rightEyeX: 122,
    eyeY: 76,
    lensR: 13.5,
    templeLeftX: 67,
    templeRightX: 137,
    crownX: 88,
    crownY: 35,
    earX: 112,
    earY: 31,
  },
  sitting: {
    leftEyeX: 102,
    rightEyeX: 129,
    eyeY: 81,
    lensR: 12.5,
    templeLeftX: 77,
    templeRightX: 143,
    crownX: 96,
    crownY: 39,
    earX: 120,
    earY: 33,
  },
  sus: {
    leftEyeX: 71,
    rightEyeX: 104,
    eyeY: 80,
    lensR: 13,
    templeLeftX: 56,
    templeRightX: 128,
    crownX: 104,
    crownY: 37,
    earX: 79,
    earY: 32,
  },
  focus: {
    leftEyeX: 91,
    rightEyeX: 121,
    eyeY: 78,
    lensR: 13,
    templeLeftX: 66,
    templeRightX: 135,
    crownX: 84,
    crownY: 35,
    earX: 109,
    earY: 29,
  },
};

export function shouldFlipStarBeanSprite(
  clip: StarBeanSpriteClip,
  facing: 'right' | 'left'
): boolean {
  if (clip.nativeFacing === 'locked') return false;
  return clip.nativeFacing !== facing;
}

export interface RollingPhysicsFrame {
  /** GPU horizontal offset from anchor in px (always stays safely inside viewport) */
  offsetX: number;
  /** Subtle ground-contact vertical lift in px (<= 0) */
  bounceY: number;
  /** Exact 0..7 sprite frame locked mathematically to roll progress (zero slip / zero snap!) */
  frameIndex: number;
  /** Current rolling travel direction */
  direction: 'left' | 'right';
  /** Ground shadow width scale (0.86..1.0) synced with roll bounce */
  shadowScale: number;
  /** True during the brief upright settle cushion at each end of the runway */
  resting: boolean;
}

const ROLL_TRAVEL_MS = 1800;
const ROLL_PAUSE_MS = 320;
const ROLL_HALF_MS = ROLL_TRAVEL_MS + ROLL_PAUSE_MS;
const ROLL_CYCLE_MS = ROLL_HALF_MS * 2;

/**
 * Pure deterministic no-slip rolling kinematics for the 8-frame CCW `rolling.webp` sprite strip.
 * Guarantees:
 * - Zero timer desync or frame snapping between outbound and return legs
 * - Both endpoints land dead-upright on Frame 0 before gently cushioning & reversing
 * - Rolling left advances frames CCW (0->1->...->7->0); rolling right advances CW (0->7->...->1->0)
 */
export function computeRollingPhysics(
  elapsedMs: number,
  inwardSign: -1 | 1,
  maxRunPx: number
): RollingPhysicsFrame {
  const t = ((elapsedMs % ROLL_CYCLE_MS) + ROLL_CYCLE_MS) % ROLL_CYCLE_MS;
  const outbound = t < ROLL_HALF_MS;
  const legT = outbound ? t : t - ROLL_HALF_MS;
  const resting = legT >= ROLL_TRAVEL_MS;

  let pos01: number;
  if (outbound) {
    if (resting) {
      pos01 = 1;
    } else {
      const p = legT / ROLL_TRAVEL_MS;
      pos01 = 0.5 - 0.5 * Math.cos(Math.PI * p);
    }
  } else {
    if (resting) {
      pos01 = 0;
    } else {
      const p = legT / ROLL_TRAVEL_MS;
      pos01 = 0.5 + 0.5 * Math.cos(Math.PI * p);
    }
  }

  // Exact 1 full 360-degree revolution (8 frames) across the runway so both ends sit upright on Frame 0
  const rawSteps = Math.round(pos01 * 8) % 8;
  // rolling.webp frames 0..7 rotate CCW (rolling left).
  // When inwardSign === -1, increasing pos01 moves LEFT -> CCW (rawSteps).
  // When inwardSign === +1, increasing pos01 moves RIGHT -> CW ((8 - rawSteps) % 8).
  const frameIndex = inwardSign < 0 ? rawSteps : (8 - rawSteps) % 8;
  const offsetX = Number((inwardSign * pos01 * maxRunPx).toFixed(2));
  const arc = resting ? 0 : Math.abs(Math.sin(pos01 * Math.PI * 2));
  const bounceY = Number((-arc * 3.5).toFixed(2));
  const shadowScale = Number((1 - arc * 0.12).toFixed(3));

  const movingSign = outbound ? inwardSign : -inwardSign;
  const direction: 'left' | 'right' = movingSign < 0 ? 'left' : 'right';

  return {
    offsetX,
    bounceY,
    frameIndex,
    direction,
    shadowScale,
    resting,
  };
}
