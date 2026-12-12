import rawStarBeanManifest from '../data/mascot/starbean/pet.json';
import type { StarBeanColor, StarBeanMood } from './mascot-visual';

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

export type MascotNativeFacing = 'right' | 'left' | 'locked';

export interface StarBeanAccessoryFrameOffset {
  dx: number;
  dy: number;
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
  /** Optional per-frame (dx, dy) tracking offsets in native 192x192 sprite coordinates */
  frameOffsets?: readonly StarBeanAccessoryFrameOffset[];
}

export interface StarBeanSpriteClip {
  id: StarBeanSpriteClipId;
  file: string;
  src: string;
  frames: number;
  frameWidth: number;
  frameHeight: number;
  fps: number;
  wide: boolean;
  loop: boolean;
  /** Optional custom playback frame sequence (indices into 0..frames-1) for natural hold-frame pacing */
  timeline?: readonly number[];
  /** Native facing direction of the artwork ('right' | 'left' | 'locked') */
  nativeFacing: MascotNativeFacing;
}

export interface MascotMoodClipMapping {
  default: StarBeanSpriteClipId;
  compact?: StarBeanSpriteClipId;
}

export interface RawMascotClipEntry {
  file: string;
  frames: number;
  frameWidth: number;
  frameHeight: number;
  fps: number;
  wide: boolean;
  loop?: boolean;
  nativeFacing?: string;
  timeline?: readonly number[];
  accessoryAnchor?: StarBeanAccessoryAnchor;
}

export interface RawMascotPetManifest {
  id: string;
  displayName: string;
  description?: string;
  version?: number;
  spriteVersionNumber?: number;
  format: string;
  basePath?: string;
  skins?: Partial<Record<StarBeanColor, string>>;
  moodMap?: Partial<Record<StarBeanMood, { default: string; compact?: string }>>;
  clips: Record<string, RawMascotClipEntry>;
}

export interface CompiledMascotPetPackage {
  id: string;
  displayName: string;
  spriteVersionNumber: number;
  basePath: string;
  skins: Partial<Record<StarBeanColor, string>>;
  clips: Record<StarBeanSpriteClipId, StarBeanSpriteClip>;
  accessoryAnchors: Partial<Record<StarBeanSpriteClipId, StarBeanAccessoryAnchor>>;
  moodMap: Partial<Record<StarBeanMood, MascotMoodClipMapping>>;
}

const REQUIRED_CLIP_IDS: readonly StarBeanSpriteClipId[] = [
  'idle',
  'working',
  'rolling',
  'hero_wave',
  'celebrate',
  'focus',
  'sus',
  'sitting',
  'exhausted',
  'nap',
];

function isClipId(value: string): value is StarBeanSpriteClipId {
  return (REQUIRED_CLIP_IDS as readonly string[]).includes(value);
}

function isNativeFacing(value: unknown): value is MascotNativeFacing {
  return value === 'right' || value === 'left' || value === 'locked';
}

/**
 * Pure deterministic compiler turning a Codex-style `pet.json` v2 manifest into validated
 * runtime clip tables, mood routing, and per-frame accessory anchors (Single Source of Truth).
 */
export function compileMascotPetManifest(raw: RawMascotPetManifest): CompiledMascotPetPackage {
  if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) {
    throw new Error('Invalid mascot pet.json: non-empty "id" is required.');
  }
  const basePath = (raw.basePath ?? `/mascot/${raw.id}`).replace(/\/+$/, '');
  const spriteVersionNumber = raw.spriteVersionNumber ?? raw.version ?? 1;

  const clips = {} as Record<StarBeanSpriteClipId, StarBeanSpriteClip>;
  const accessoryAnchors: Partial<Record<StarBeanSpriteClipId, StarBeanAccessoryAnchor>> = {};

  for (const id of REQUIRED_CLIP_IDS) {
    const entry = raw.clips?.[id];
    if (!entry) {
      throw new Error(`Invalid mascot pet.json (${raw.id}): missing required clip "${id}".`);
    }
    if (!Number.isInteger(entry.frames) || entry.frames < 1) {
      throw new Error(`Invalid mascot pet.json (${raw.id}.${id}): frames must be an integer >= 1.`);
    }
    if (
      !Number.isInteger(entry.frameWidth) ||
      entry.frameWidth <= 0 ||
      !Number.isInteger(entry.frameHeight) ||
      entry.frameHeight <= 0
    ) {
      throw new Error(
        `Invalid mascot pet.json (${raw.id}.${id}): frameWidth and frameHeight must be positive integers.`
      );
    }
    if (typeof entry.fps !== 'number' || entry.fps < 0 || !Number.isFinite(entry.fps)) {
      throw new Error(`Invalid mascot pet.json (${raw.id}.${id}): fps must be a finite number >= 0.`);
    }
    const nativeFacing: MascotNativeFacing =
      entry.nativeFacing === undefined
        ? entry.wide
          ? 'locked'
          : 'right'
        : isNativeFacing(entry.nativeFacing)
          ? entry.nativeFacing
          : (() => {
              throw new Error(
                `Invalid mascot pet.json (${raw.id}.${id}): invalid nativeFacing "${String(entry.nativeFacing)}".`
              );
            })();

    let timeline: readonly number[] | undefined;
    if (entry.timeline !== undefined) {
      if (!Array.isArray(entry.timeline) || entry.timeline.length === 0) {
        throw new Error(`Invalid mascot pet.json (${raw.id}.${id}): timeline must be a non-empty array.`);
      }
      for (const step of entry.timeline) {
        if (!Number.isInteger(step) || step < 0 || step >= entry.frames) {
          throw new Error(
            `Invalid mascot pet.json (${raw.id}.${id}): timeline index ${String(step)} out of range 0..${entry.frames - 1}.`
          );
        }
      }
      timeline = [...entry.timeline];
    }

    if (entry.accessoryAnchor) {
      const anchor = entry.accessoryAnchor;
      if (anchor.frameOffsets !== undefined) {
        if (anchor.frameOffsets.length !== entry.frames) {
          throw new Error(
            `Invalid mascot pet.json (${raw.id}.${id}): frameOffsets length (${anchor.frameOffsets.length}) must equal frames (${entry.frames}).`
          );
        }
        for (const off of anchor.frameOffsets) {
          if (!Number.isFinite(off.dx) || !Number.isFinite(off.dy)) {
            throw new Error(`Invalid mascot pet.json (${raw.id}.${id}): non-finite frameOffsets entry.`);
          }
        }
      }
      accessoryAnchors[id] = {
        ...anchor,
        ...(anchor.frameOffsets
          ? { frameOffsets: anchor.frameOffsets.map(o => ({ dx: o.dx, dy: o.dy })) }
          : {}),
      };
    }

    const cleanFile = entry.file.replace(/^\/+/, '');
    clips[id] = {
      id,
      file: cleanFile,
      src: `${basePath}/${cleanFile}`,
      frames: entry.frames,
      frameWidth: entry.frameWidth,
      frameHeight: entry.frameHeight,
      fps: entry.fps,
      wide: Boolean(entry.wide),
      loop: entry.loop ?? entry.frames > 1,
      ...(timeline ? { timeline } : {}),
      nativeFacing,
    };
  }

  const skins: Partial<Record<StarBeanColor, string>> = { amber: basePath };
  if (raw.skins) {
    for (const colorKey of ['amber', 'coral', 'emerald', 'cobalt'] as const) {
      const dir = raw.skins[colorKey];
      if (typeof dir === 'string' && dir.trim()) {
        skins[colorKey] = dir.trim().replace(/\/+$/, '');
      }
    }
  }

  const moodMap: Partial<Record<StarBeanMood, MascotMoodClipMapping>> = {};
  if (raw.moodMap) {
    for (const [moodKey, mapping] of Object.entries(raw.moodMap)) {
      if (!mapping) continue;
      if (!isClipId(mapping.default)) {
        throw new Error(
          `Invalid mascot pet.json (${raw.id}): mood "${moodKey}" references unknown default clip "${mapping.default}".`
        );
      }
      if (mapping.compact !== undefined && !isClipId(mapping.compact)) {
        throw new Error(
          `Invalid mascot pet.json (${raw.id}): mood "${moodKey}" references unknown compact clip "${mapping.compact}".`
        );
      }
      moodMap[moodKey as StarBeanMood] = {
        default: mapping.default,
        ...(mapping.compact ? { compact: mapping.compact } : {}),
      };
    }
  }

  return {
    id: raw.id,
    displayName: raw.displayName,
    spriteVersionNumber,
    basePath,
    skins,
    clips,
    accessoryAnchors,
    moodMap,
  };
}

export const STARBEAN_PET_PACKAGE: CompiledMascotPetPackage = compileMascotPetManifest(
  rawStarBeanManifest as RawMascotPetManifest
);

export const STARBEAN_SPRITE_CLIPS: Record<StarBeanSpriteClipId, StarBeanSpriteClip> =
  STARBEAN_PET_PACKAGE.clips;

export const STARBEAN_ACCESSORY_ANCHORS: Partial<Record<StarBeanSpriteClipId, StarBeanAccessoryAnchor>> =
  STARBEAN_PET_PACKAGE.accessoryAnchors;

export function resolveStarBeanSpriteClip(
  mood: StarBeanMood,
  compact = false,
  pkg: CompiledMascotPetPackage = STARBEAN_PET_PACKAGE
): StarBeanSpriteClip {
  const mapped = pkg.moodMap[mood];
  if (mapped) {
    const clipId = compact && mapped.compact ? mapped.compact : mapped.default;
    return pkg.clips[clipId];
  }
  return pkg.clips.idle;
}

export function getStarBeanAccessoryOffset(
  clipId: StarBeanSpriteClipId,
  frameIndex: number,
  pkg: CompiledMascotPetPackage = STARBEAN_PET_PACKAGE
): StarBeanAccessoryFrameOffset {
  const offsets = pkg.accessoryAnchors[clipId]?.frameOffsets;
  if (!offsets || offsets.length === 0) return { dx: 0, dy: 0 };
  const idx = ((frameIndex % offsets.length) + offsets.length) % offsets.length;
  return offsets[idx] ?? { dx: 0, dy: 0 };
}

export function hasDedicatedStarBeanSkin(
  color: StarBeanColor,
  pkg: CompiledMascotPetPackage = STARBEAN_PET_PACKAGE
): boolean {
  return color === 'amber' || Boolean(pkg.skins[color]);
}

export function resolveStarBeanSpriteSrc(
  clip: StarBeanSpriteClip,
  color: StarBeanColor = 'amber',
  pkg: CompiledMascotPetPackage = STARBEAN_PET_PACKAGE
): string {
  if (color === 'amber') return clip.src;
  const skinBase = pkg.skins[color];
  if (!skinBase) return clip.src;
  return `${skinBase}/${clip.file}`;
}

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
