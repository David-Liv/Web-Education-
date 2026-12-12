import { createHash } from 'node:crypto';
import type { Database as StorageDatabase } from './database.ts';

export const PG_LOCKS = {
  FIRST_USER: 1784236901,
  STUDENT_FILES: 1784236902,
  CONTENT_PACKS: 1784236903,
  BILLING_POLICY: 1784236904,
  FORUM_IMAGES: 1784236905,
  MIGRATIONS: 1784236906,
  FORUM_POST_NS: 1784236910,
  PLAYBOOK_NS: 1784236911,
  AUTH_OTP_NS: 1784236912,
} as const;

// Call inside a transaction. SQLite already serializes writers with BEGIN IMMEDIATE.
export async function acquirePgAdvisoryLock(db: StorageDatabase, lockId: number): Promise<void> {
  if (db.kind !== 'postgres') return;
  if (!Number.isSafeInteger(lockId)) throw new RangeError('Invalid advisory lock ID');
  await db.exec(`SELECT pg_advisory_xact_lock(${lockId})`);
}

export async function acquirePgKeyedLock(db: StorageDatabase, namespace: number, key: string): Promise<void> {
  if (db.kind !== 'postgres') return;
  if (!Number.isSafeInteger(namespace) || namespace < -2147483648 || namespace > 2147483647) {
    throw new RangeError('Invalid advisory lock namespace');
  }
  const keyInt = createHash('sha256').update(key).digest().readInt32BE(0);
  await db.prepare('SELECT pg_advisory_xact_lock(?::integer, ?::integer)').get(namespace, keyInt);
}
