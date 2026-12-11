import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import {
  STARBEAN_SPRITE_CLIPS,
  computeRollingPhysics,
  resolveStarBeanSpriteClip,
  shouldFlipStarBeanSprite,
} from './mascot-sprites';
import {
  classifyApiAiWork,
  clearMascotReaction,
  clearMascotReactionForRoute,
  emitMascotReaction,
  finishAiWork,
  getMascotSnapshot,
  isSameMascotRoute,
  isWideStarBeanMood,
  markAiStreaming,
  resetMascotStoreForTests,
  resolveMascotVisual,
  startAiWork,
  updateStarBeanPrefs,
} from './mascot-events';

describe('Starbean mascot state machine', () => {
  afterEach(() => {
    resetMascotStoreForTests();
  });

  it('classifies AI POST endpoints cleanly without false positives', () => {
    expect(classifyApiAiWork('/studio/quizzes', 'POST')).toBe('quiz');
    expect(classifyApiAiWork('/quizzes', 'POST')).toBe('quiz');
    expect(classifyApiAiWork('/quizzes/q1/submit', 'POST')).toBe('grading');
    expect(classifyApiAiWork('/learning/items/1/analyse', 'POST')).toBe('grading');
    expect(classifyApiAiWork('/bootstrap', 'GET')).toBeNull();
    expect(classifyApiAiWork('/quizzes/q1/answers', 'PUT')).toBeNull();
  });

  it('matches routes on exact path or segment boundary without ID prefix collisions', () => {
    expect(isSameMascotRoute('/learn/c1', '/learn/c1')).toBe(true);
    expect(isSameMascotRoute('/learn/c1/', '/learn/c1')).toBe(true);
    expect(isSameMascotRoute('/learn/c10', '/learn/c1')).toBe(false);
    expect(isSameMascotRoute('/learn/c2', '/learn/c1')).toBe(false);
    expect(isSameMascotRoute('/learn', '/learn/c1')).toBe(false);
    expect(isSameMascotRoute('/quizzes/q1', '/quizzes')).toBe(true);
  });

  it('tracks AI chat lifecycle from working (thinking -> streaming) to celebrate finish with clickable away bubble', () => {
    startAiWork('chat-1', 'chat', '/learn/c1');
    let visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/learn/c1',
    });
    expect(visual.mood).toBe('thinking');
    expect(visual.aiBusy).toBe(true);
    expect(visual.wideCanvas).toBe(true);
    expect(visual.actionRoute).toBeUndefined();

    // Navigating away makes the live generating bubble clickable back to that chat.
    visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/overview',
    });
    expect(visual.mood).toBe('thinking');
    expect(visual.actionRoute).toBe('/learn/c1');

    markAiStreaming('chat-1');
    visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/overview',
    });
    expect(visual.mood).toBe('streaming');
    expect(visual.wideCanvas).toBe(true);
    expect(visual.actionRoute).toBe('/learn/c1');

    finishAiWork('chat-1', 'done', { route: '/learn/c1', currentPath: '/overview' });
    visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/overview',
    });
    expect(visual.mood).toBe('celebrate');
    expect(visual.wideCanvas).toBe(false);
    expect(visual.bubbleKey).toBe('生成完成！點我回到對話');
    expect(visual.actionRoute).toBe('/learn/c1');
    expect(visual.actionLabelKey).toBeUndefined();

    // Arriving at a different chat whose ID starts with c1 must NOT clear the reaction.
    clearMascotReactionForRoute('/learn/c10');
    expect(getMascotSnapshot().reaction?.actionRoute).toBe('/learn/c1');

    // Arriving back at /learn/c1 clears the return prompt automatically.
    clearMascotReactionForRoute('/learn/c1');
    expect(getMascotSnapshot().reaction).toBeNull();
  });

  it('uses consistent non-clickable celebrate bubble when finishing inside the same chat', () => {
    startAiWork('chat-same', 'chat', '/learn/c1');
    finishAiWork('chat-same', 'done', { route: '/learn/c1', currentPath: '/learn/c1' });
    const visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/learn/c1',
    });
    expect(visual.mood).toBe('celebrate');
    expect(visual.bubbleKey).toBe('生成完成！');
    expect(visual.actionRoute).toBeUndefined();
  });

  it('handles concurrent chats: targets latest started away chat and surfaces freshly finished away chat', () => {
    startAiWork('chat-a', 'chat', '/learn/cA');
    startAiWork('chat-b', 'chat', '/learn/cB');

    // On /overview, bubble jumps to latest started chat (cB).
    let visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/overview',
    });
    expect(visual.mood).toBe('thinking');
    expect(visual.actionRoute).toBe('/learn/cB');

    // Inside cB, Starbean reflects cB without a jump-away route.
    visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/learn/cB',
    });
    expect(visual.mood).toBe('thinking');
    expect(visual.actionRoute).toBeUndefined();

    // When cA finishes while user is in cB (and cB is still generating), cA's celebrate alert surfaces.
    finishAiWork('chat-a', 'done', { route: '/learn/cA', currentPath: '/learn/cB' });
    visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/learn/cB',
    });
    expect(visual.mood).toBe('celebrate');
    expect(visual.actionRoute).toBe('/learn/cA');

    // Once user clicks or clears cA's notification and jumps to cA, Starbean shows cB running in background.
    clearMascotReaction();
    visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/learn/cA',
    });
    expect(visual.mood).toBe('thinking');
    expect(visual.actionRoute).toBe('/learn/cB');

    // Starting a newer chat C supersedes an older away completion reaction.
    finishAiWork('chat-b', 'done', { route: '/learn/cB', currentPath: '/learn/cA' });
    startAiWork('chat-c', 'chat', '/learn/cA');
    visual = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: false,
      idlePhase: 'active',
      currentPath: '/learn/cA',
    });
    expect(visual.mood).toBe('thinking');
    expect(visual.actionRoute).toBeUndefined();
  });

  it('respects priority: dragging > sus > AI work > transient > focus > 3-stage idle', () => {
    startAiWork('quiz-1', 'quiz', '/studio');
    emitMascotReaction({ mood: 'sus', messageKey: '剛切走囉，回來繼續？', priority: 4 });

    const dragged = resolveMascotVisual({
      dragging: true,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: true,
      idlePhase: 'nap',
    });
    expect(dragged.mood).toBe('dragged');
    expect(dragged.wideCanvas).toBe(false);

    const sus = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: true,
      idlePhase: 'nap',
    });
    expect(sus.mood).toBe('sus');

    resetMascotStoreForTests();
    startAiWork('quiz-2', 'quiz', '/studio');
    const quizBusy = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: null,
      focusRunning: true,
      idlePhase: 'nap',
    });
    expect(quizBusy.mood).toBe('quizGenerating');
    expect(quizBusy.autoGlasses).toBe(true);
    expect(quizBusy.wideCanvas).toBe(true);

    finishAiWork('quiz-2', 'aborted');
    const focused = resolveMascotVisual({
      dragging: false,
      jobs: getMascotSnapshot().jobs,
      reaction: getMascotSnapshot().reaction,
      focusRunning: true,
      idlePhase: 'nap',
    });
    expect(focused.mood).toBe('focus');
    expect(focused.autoGlasses).toBe(true);

    // 3-stage idle progression: sitting -> rolling -> nap
    const sitting = resolveMascotVisual({
      dragging: false,
      jobs: [],
      reaction: null,
      focusRunning: false,
      idlePhase: 'sitting',
    });
    expect(sitting.mood).toBe('sitting');
    expect(sitting.wideCanvas).toBe(false);

    const rolling = resolveMascotVisual({
      dragging: false,
      jobs: [],
      reaction: null,
      focusRunning: false,
      idlePhase: 'rolling',
    });
    expect(rolling.mood).toBe('rolling');
    expect(rolling.wideCanvas).toBe(false);

    const nap = resolveMascotVisual({
      dragging: false,
      jobs: [],
      reaction: null,
      focusRunning: false,
      idlePhase: 'nap',
    });
    expect(nap.mood).toBe('nap');
    expect(nap.wideCanvas).toBe(true);
  });

  it('identifies wide horizontal scene moods accurately', () => {
    expect(isWideStarBeanMood('thinking')).toBe(true);
    expect(isWideStarBeanMood('streaming')).toBe(true);
    expect(isWideStarBeanMood('exhausted')).toBe(true);
    expect(isWideStarBeanMood('nap')).toBe(true);
    expect(isWideStarBeanMood('celebrate')).toBe(false);
    expect(isWideStarBeanMood('sitting')).toBe(false);
    expect(isWideStarBeanMood('rolling')).toBe(false);
    expect(isWideStarBeanMood('idle')).toBe(false);
  });

  it('emits clickable error reaction when an AI chat fails in the background', () => {
    startAiWork('chat-err', 'chat', '/learn/c2');
    finishAiWork('chat-err', 'error', { route: '/learn/c2', currentPath: '/overview' });
    const snap = getMascotSnapshot();
    expect(snap.jobs).toHaveLength(0);
    expect(snap.reaction?.mood).toBe('error');
    expect(snap.reaction?.messageKey).toBe('AI 生成失敗，點我回到對話重試');
    expect(snap.reaction?.actionRoute).toBe('/learn/c2');

    startAiWork('chat-err-local', 'chat', '/learn/c2');
    finishAiWork('chat-err-local', 'error', { route: '/learn/c2', currentPath: '/learn/c2' });
    const localSnap = getMascotSnapshot();
    expect(localSnap.reaction?.mood).toBe('error');
    expect(localSnap.reaction?.actionRoute).toBeUndefined();
  });

  it('updates skin and dock preferences cleanly', () => {
    const next = updateStarBeanPrefs({
      color: 'emerald',
      accessory: 'sprout',
      dockedSide: 'right',
      hidden: true,
    });
    expect(next.color).toBe('emerald');
    expect(next.accessory).toBe('sprout');
    expect(next.dockedSide).toBe('right');
    expect(next.hidden).toBe(true);
    expect(getMascotSnapshot().prefs.color).toBe('emerald');
  });
});

describe('Starbean WebP sprite sheet engine & GPU rolling physics', () => {
  it('ships every declared WebP sprite clip in public/mascot/starbean matching pet.json', () => {
    const manifest = JSON.parse(readFileSync('public/mascot/starbean/pet.json', 'utf8')) as {
      clips: Record<string, { file: string; frames: number; frameWidth: number; frameHeight: number; wide: boolean }>;
    };
    for (const [id, clip] of Object.entries(STARBEAN_SPRITE_CLIPS)) {
      const diskPath = `public${clip.src}`;
      expect(existsSync(diskPath), `missing sprite asset ${diskPath}`).toBe(true);
      const entry = manifest.clips[id];
      expect(entry, `missing pet.json entry for ${id}`).toBeDefined();
      expect(entry.frames).toBe(clip.frames);
      expect(entry.frameWidth).toBe(clip.frameWidth);
      expect(entry.frameHeight).toBe(clip.frameHeight);
      expect(entry.wide).toBe(clip.wide);
    }
  });

  it('maps moods to HD WebP clips and obeys compact upright fallback & native facing', () => {
    expect(resolveStarBeanSpriteClip('thinking').id).toBe('working');
    expect(resolveStarBeanSpriteClip('thinking', true).id).toBe('focus');
    expect(resolveStarBeanSpriteClip('exhausted').id).toBe('exhausted');
    expect(resolveStarBeanSpriteClip('exhausted', true).id).toBe('sitting');
    expect(resolveStarBeanSpriteClip('nap').id).toBe('nap');
    expect(resolveStarBeanSpriteClip('nap', true).id).toBe('sitting');
    expect(resolveStarBeanSpriteClip('rolling').id).toBe('rolling');

    // sus.webp natively points left; wide/rolling scenes stay unflipped
    expect(shouldFlipStarBeanSprite(STARBEAN_SPRITE_CLIPS.sus, 'left')).toBe(false);
    expect(shouldFlipStarBeanSprite(STARBEAN_SPRITE_CLIPS.sus, 'right')).toBe(true);
    expect(shouldFlipStarBeanSprite(STARBEAN_SPRITE_CLIPS.working, 'left')).toBe(false);
    expect(shouldFlipStarBeanSprite(STARBEAN_SPRITE_CLIPS.rolling, 'left')).toBe(false);
    expect(shouldFlipStarBeanSprite(STARBEAN_SPRITE_CLIPS.idle, 'left')).toBe(true);
    expect(shouldFlipStarBeanSprite(STARBEAN_SPRITE_CLIPS.idle, 'right')).toBe(false);
  });

  it('computes continuous no-slip rolling kinematics landing upright on Frame 0 at both ends', () => {
    const start = computeRollingPhysics(0, -1, 108);
    expect(start.offsetX).toBe(0);
    expect(start.frameIndex).toBe(0);
    expect(start.direction).toBe('left');

    // Outbound leg moving left: monotonically advances CCW through frames 0..7 -> 0
    const midOut = computeRollingPhysics(900, -1, 108);
    expect(midOut.offsetX).toBeCloseTo(-54, 1);
    expect(midOut.frameIndex).toBe(4); // 180 deg mid-somersault
    expect(midOut.direction).toBe('left');
    expect(midOut.bounceY).toBeLessThanOrEqual(0);

    // Pause cushion at far left end: lands dead-upright on Frame 0
    const endOut = computeRollingPhysics(1900, -1, 108);
    expect(endOut.offsetX).toBe(-108);
    expect(endOut.frameIndex).toBe(0);
    expect(endOut.resting).toBe(true);

    // Return leg moving right: smoothly reverses direction CW back to origin
    const earlyReturn = computeRollingPhysics(2120 + 450, -1, 108);
    expect(earlyReturn.direction).toBe('right');
    expect(earlyReturn.offsetX).toBeGreaterThan(-108);
    expect(earlyReturn.offsetX).toBeLessThan(0);

    // On left half of screen (inwardSign = +1): moving right uses CW frame sequence (0 -> 7 -> 6...)
    const rightStart = computeRollingPhysics(450, 1, 108);
    expect(rightStart.direction).toBe('right');
    expect(rightStart.offsetX).toBeGreaterThan(0);
    expect([6, 7]).toContain(rightStart.frameIndex);
  });
});
