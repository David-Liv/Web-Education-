export interface LatestRequestTracker {
  start(abortable?: boolean): { seq: number; signal?: AbortSignal };
  isCurrent(seq: number): boolean;
  invalidate(): void;
}

export function createLatestRequestTracker(): LatestRequestTracker {
  let currentSeq = 0;
  let controller: AbortController | undefined;

  function invalidate() {
    currentSeq++;
    controller?.abort();
    controller = undefined;
  }

  return {
    start(abortable = false) {
      invalidate();
      if (abortable) controller = new AbortController();
      return { seq: currentSeq, signal: controller?.signal };
    },
    isCurrent: seq => seq === currentSeq,
    invalidate,
  };
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}
