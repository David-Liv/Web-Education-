type Entry = { until: number };

class BoundedKeys<T extends Entry> {
  protected readonly entries = new Map<string, T>();
  private readonly maxKeys: number;

  constructor(maxKeys = 10_000) {
    if (!Number.isSafeInteger(maxKeys) || maxKeys < 1) throw new RangeError('Invalid key limit');
    this.maxKeys = maxKeys;
  }

  get size() { return this.entries.size; }

  protected save(key: string, entry: T, now: number) {
    this.entries.delete(key);
    if (this.size >= this.maxKeys) {
      for (const [id, value] of this.entries) {
        if (value.until <= now) this.entries.delete(id);
      }
      if (this.size >= this.maxKeys) this.entries.delete(this.entries.keys().next().value!);
    }
    this.entries.set(key, entry);
  }
}

export class BoundedAttemptLimiter extends BoundedKeys<Entry & { n: number }> {
  check(key: string, max: number, windowMs: number, now = Date.now()) {
    const rate = this.entries.get(key);
    return max > 0 && (!rate || rate.until <= now || windowMs <= 0 || rate.n < max);
  }

  record(key: string, windowMs: number, now = Date.now()) {
    const rate = this.entries.get(key);
    const n = rate && rate.until > now ? rate.n + 1 : 1;
    this.save(key, { n, until: now + windowMs }, now);
  }

  consume(key: string, max: number, windowMs: number, now = Date.now()) {
    if (!this.check(key, max, windowMs, now)) return false;
    this.record(key, windowMs, now);
    return true;
  }

  reset(key: string) { this.entries.delete(key); }
}

export class BoundedSlidingWindowLimiter extends BoundedKeys<Entry & { times: number[] }> {
  consume(key: string, limit: number, windowMs: number, now = Date.now()) {
    const times = this.entries.get(key)?.times.filter(t => now - t < windowMs) ?? [];
    if (times.length >= limit) return false;
    times.push(now);
    this.save(key, { times, until: now + windowMs }, now);
    return true;
  }
}
