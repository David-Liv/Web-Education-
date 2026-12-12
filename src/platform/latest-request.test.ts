import { expect, test } from 'vitest';
import { createLatestRequestTracker, isAbortError } from './latest-request';

test('a late response cannot replace a newer result', async () => {
  const tracker = createLatestRequestTracker();
  const older = tracker.start();
  const late = Promise.resolve().then(() => tracker.isCurrent(older.seq));
  const newer = tracker.start();
  expect(tracker.isCurrent(newer.seq)).toBe(true);
  expect(await late).toBe(false);
  expect(older.signal).toBeUndefined();
});

test('replacement and invalidation abort outstanding requests', () => {
  const tracker = createLatestRequestTracker();
  const first = tracker.start(true);
  const second = tracker.start(true);
  expect(first.signal?.aborted).toBe(true);
  expect(second.signal?.aborted).toBe(false);
  tracker.invalidate();
  expect(second.signal?.aborted).toBe(true);
  expect(tracker.isCurrent(second.seq)).toBe(false);
});

test('only errors named AbortError count as cancellation', () => {
  expect(isAbortError(Object.assign(new Error(), { name: 'AbortError' }))).toBe(true);
  expect(isAbortError(new Error('AbortError'))).toBe(false);
  expect(isAbortError({ name: 'AbortError' })).toBe(false);
  expect(isAbortError(null)).toBe(false);
});
