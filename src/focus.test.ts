import {describe, expect, it} from 'vitest';
import {
  FOCUS_LOCK_KEYS,
  applyFocusReturn,
  clock,
  formatAwayDuration,
  isBlockedFocusShortcut,
  isExternalNavigationLink,
  recordFocusDeparture,
  type FocusSession,
} from './focus';
import {
  buildCompletedFocus,
  createOpenFocusSession,
  createTaskFocusSession,
  parseStoredCompletedFocus,
  parseStoredDailyMinutes,
  parseStoredFocusSession,
  pauseFocusSession,
  remainingFocusSeconds,
  resumeFocusSession,
  splitAwayDuration,
} from './focus-core';

describe('Open Focus Plan A guards', () => {
  it('blocks external http(s) links while allowing in-site routes, hashes and local schemes', () => {
    const origin = 'https://web-education.onrender.com';
    expect(isExternalNavigationLink('https://youtube.com/watch?v=123', origin)).toBe(true);
    expect(isExternalNavigationLink('http://example.com/resource', origin)).toBe(true);
    expect(isExternalNavigationLink('https://web-education.onrender.com/subjects/maths', origin)).toBe(false);
    expect(isExternalNavigationLink('/learn', origin)).toBe(false);
    expect(isExternalNavigationLink('/resources/maths?topic=1', origin)).toBe(false);
    expect(isExternalNavigationLink('#section-1', origin)).toBe(false);
    expect(isExternalNavigationLink('mailto:test@example.com', origin)).toBe(false);
    expect(isExternalNavigationLink('blob:https://web-education.onrender.com/abc', origin)).toBe(false);
    expect(isExternalNavigationLink(null, origin)).toBe(false);
  });

  it('intercepts tab/window/fullscreen escape shortcuts without blocking normal study shortcuts', () => {
    expect(FOCUS_LOCK_KEYS).toContain('Escape');
    expect(isBlockedFocusShortcut({key: 't', ctrlKey: true, metaKey: false, altKey: false})).toBe(true);
    expect(isBlockedFocusShortcut({key: 'W', ctrlKey: false, metaKey: true, altKey: false})).toBe(true);
    expect(isBlockedFocusShortcut({key: 'n', ctrlKey: true, metaKey: false, altKey: false})).toBe(true);
    expect(isBlockedFocusShortcut({key: 'F11', ctrlKey: false, metaKey: false, altKey: false})).toBe(true);

    // Normal in-app shortcuts and typing remain available
    expect(isBlockedFocusShortcut({key: 'k', ctrlKey: true, metaKey: false, altKey: false})).toBe(false);
    expect(isBlockedFocusShortcut({key: 'c', ctrlKey: true, metaKey: false, altKey: false})).toBe(false);
    expect(isBlockedFocusShortcut({key: 'v', ctrlKey: true, metaKey: false, altKey: false})).toBe(false);
    expect(isBlockedFocusShortcut({key: 't', ctrlKey: false, metaKey: false, altKey: false})).toBe(false);
    expect(isBlockedFocusShortcut({key: 'Escape', ctrlKey: false, metaKey: false, altKey: false})).toBe(false);
  });

  it('records departures and accumulates away seconds cleanly', () => {
    const base: FocusSession = {
      mode: 'open',
      label: '自由專注溫習',
      totalSeconds: 1500,
      endsAt: Date.now() + 1500_000,
      remaining: 1500,
      immersive: false,
      leaveCount: 0,
      awaySeconds: 0,
      lastLeaveReason: null,
    };

    const leftTab = recordFocusDeparture(base, 'tab');
    expect(leftTab.leaveCount).toBe(1);
    expect(leftTab.lastLeaveReason).toBe('tab');

    const back1 = applyFocusReturn(leftTab, 14.4);
    expect(back1.awaySeconds).toBe(14);

    const leftFs = recordFocusDeparture(back1, 'fullscreen');
    expect(leftFs.leaveCount).toBe(2);
    expect(leftFs.lastLeaveReason).toBe('fullscreen');

    const back2 = applyFocusReturn(leftFs, 0.2);
    expect(back2.awaySeconds).toBe(15);
  });

  it('formats clocks and away durations readably', () => {
    expect(clock(1500)).toBe('25:00');
    expect(clock(65)).toBe('01:05');
    expect(formatAwayDuration(12)).toBe('12 秒');
    expect(formatAwayDuration(60)).toBe('1 分鐘');
    expect(formatAwayDuration(95)).toBe('1 分 35 秒');
  });
});

describe('Focus session transitions', () => {
  const start = 10_000;

  it('rounds task minutes, freezes the remaining seconds and resumes from the new time', () => {
    const session = createTaskFocusSession(1.6, 'Maths', start, 'task-1');
    expect(session).toEqual({
      mode: 'task', label: 'Maths', taskId: 'task-1', immersive: true,
      totalSeconds: 120, endsAt: 130_000, remaining: 120,
    });
    const paused = pauseFocusSession(session, start + 23_001);
    expect(paused).toEqual({...session, remaining: 97, endsAt: null});
    expect(remainingFocusSeconds(paused, 200_000)).toBe(97);
    expect(pauseFocusSession(paused, 200_000)).toBe(paused);
    const resumed = resumeFocusSession(paused, 200_000);
    expect(resumed.endsAt).toBe(297_000);
    expect(resumeFocusSession(resumed, 250_000)).toBe(resumed);
    expect(remainingFocusSeconds(resumed, 296_999)).toBe(1);
    expect(remainingFocusSeconds(resumed, 297_001)).toBe(0);
    expect(buildCompletedFocus(resumed, null, 297_001)).toEqual({
      mode: 'task', label: 'Maths', minutes: 2, taskId: 'task-1',
    });
    expect(buildCompletedFocus({...resumed, mode: undefined}, null, 297_001).mode).toBe('task');
  });

  it('initializes open sessions and includes an outstanding departure exactly once at completion', () => {
    const session = createOpenFocusSession(0, '  ', start);
    expect(session).toEqual({
      mode: 'open', label: '自由專注溫習', immersive: false, totalSeconds: 60,
      remaining: 60, endsAt: 70_000, leaveCount: 0, awaySeconds: 0, lastLeaveReason: null,
    });
    expect(createOpenFocusSession(25, '  DSE  ', start).label).toBe('DSE');
    const back = applyFocusReturn(recordFocusDeparture(session, 'window'), 5);
    expect(buildCompletedFocus(back, null, 70_000).awaySeconds).toBe(5);
    const away = recordFocusDeparture(back, 'fullscreen');
    expect(buildCompletedFocus(away, 66_401, 70_000)).toEqual({
      mode: 'open', label: '自由專注溫習', minutes: 1, leaveCount: 2, awaySeconds: 9,
    });
    expect(buildCompletedFocus(away, 69_999, 70_000).awaySeconds).toBe(6);
    expect(away.awaySeconds).toBe(5);
  });

  it('rounds before splitting away duration and clamps negative values', () => {
    expect(splitAwayDuration(59.5)).toEqual({minutes: 1, seconds: 0});
    expect(splitAwayDuration(-2)).toEqual({minutes: 0, seconds: 0});
  });
});

describe('Stored focus data', () => {
  const session = createOpenFocusSession(1, undefined, 10_000);
  const deadline = 70_000;

  it('retains recent deadlines for settlement and discards them at exactly one hour', () => {
    const raw = JSON.stringify(session);
    expect(parseStoredFocusSession(raw, deadline - 1)).toEqual(session);
    expect(parseStoredFocusSession(raw, deadline + 3_599_999)).toEqual(session);
    expect(parseStoredFocusSession(raw, deadline + 3_600_000)).toBeNull();
    expect(parseStoredFocusSession(raw, deadline + 3_600_001)).toBeNull();
    const paused = pauseFocusSession(session, 20_000);
    expect(parseStoredFocusSession(JSON.stringify(paused), deadline + 86_400_000)).toEqual(paused);
  });

  it('restores completion summaries and rejects missing, malformed or incompatible records', () => {
    const completed = buildCompletedFocus(session, null, deadline);
    expect(parseStoredCompletedFocus(JSON.stringify(completed))).toEqual(completed);
    for (const raw of [null, '{', 'null', '{}', '{"totalSeconds":"60","label":7}']) {
      expect(parseStoredFocusSession(raw, deadline)).toBeNull();
      expect(parseStoredCompletedFocus(raw)).toBeNull();
    }
  });

  it('rounds positive finite daily minutes and ignores invalid entries', () => {
    expect(parseStoredDailyMinutes('{"2026-12-11":14.6,"2026-12-12":25,"a":1e400,"b":-1,"c":0,"d":"15"}'))
      .toEqual({'2026-12-11': 15, '2026-12-12': 25});
    for (const raw of [null, 'null', '3', 'bad']) expect(parseStoredDailyMinutes(raw)).toEqual({});
  });
});
