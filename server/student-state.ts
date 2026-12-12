import type { Store, StudentState } from './store.ts';

export async function mutateStudentState<T>(
  store: Store,
  userId: string,
  fn: (data: StudentState) => T | Promise<T>,
  options?: { shouldSave?: (value: T) => boolean }
): Promise<T> {
  return store.transaction(async () => {
    const data = await store.state(userId);
    const value = await fn(data);
    if (options?.shouldSave ? options.shouldSave(value) : true) {
      await store.save(userId, data);
    }
    return value;
  });
}
