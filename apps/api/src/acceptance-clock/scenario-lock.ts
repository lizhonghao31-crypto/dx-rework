import { setTimeout as delay } from 'node:timers/promises';
import type { Pool, PoolClient } from 'pg';
import { ApplicationError } from '../platform/errors.js';

export const acceptanceClockLockKey = (id: string) => `acceptance-sla-clock:${id}`;

interface Waiter {
  id: string;
  admit(): void;
}

class LockBudget {
  private readonly active = new Set<string>();
  private readonly queue = new Set<Waiter>();

  constructor(private readonly limit: number) {}

  reserve(id: string, signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const cancel = () => {
        this.queue.delete(waiter);
        reject(signal.reason);
      };
      const waiter: Waiter = { id, admit: () => {
        signal.removeEventListener('abort', cancel);
        this.active.add(id);
        resolve(() => {
          this.active.delete(id);
          this.drain();
        });
      }};
      this.queue.add(waiter);
      signal.addEventListener('abort', cancel, { once: true });
      this.drain();
    });
  }

  private drain() {
    for (const waiter of this.queue) {
      if (this.active.size >= this.limit) break;
      if (this.active.has(waiter.id)) continue;
      this.queue.delete(waiter);
      waiter.admit();
    }
  }
}

const budgets = new WeakMap<Pool, LockBudget>();

// A pool checkout can settle after its requester disconnects. Return that unused
// client without issuing SQL. An uncertain lock query instead retires its client.
export function whileWaiting<T>(work: Promise<T>, signal: AbortSignal, late?: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    work.then(value => {
      if (signal.aborted) late?.(value);
      else resolve(value);
    }, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

const waitExpired = () => new ApplicationError('ACCEPTANCE_CLOCK_BUSY', '测试场景繁忙，请稍后重新打开', 503);

async function unlock(db: PoolClient, key: string) {
  const limit = AbortSignal.timeout(5000);
  const result = await whileWaiting(db.query('SELECT pg_advisory_unlock(hashtextextended($1,0)) AS unlocked', [key]), limit);
  if (result.rows[0]?.unlocked !== true) throw new Error('Acceptance scenario lock release was not confirmed');
}

export async function withScenarioLock<T>(
  pool: Pool, id: string, action: () => Promise<T>, disconnected?: AbortSignal, waitMs = 10000,
): Promise<T> {
  const limit = Math.floor((pool.options.max ?? 10) / 3);
  if (limit < 1) throw new Error('Acceptance clock requires a pool of at least three connections');
  let budget = budgets.get(pool);
  if (!budget) budgets.set(pool, budget = new LockBudget(limit));
  const deadline = performance.now() + waitMs;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(waitExpired()), waitMs);
  const waiting = disconnected ? AbortSignal.any([disconnected, timeout.signal]) : timeout.signal;
  const key = acceptanceClockLockKey(id.toLowerCase());
  let leave: (() => void) | undefined;
  let db: PoolClient | undefined;
  let held = false;
  let uncertain = false;
  try {
    leave = await budget.reserve(key, waiting);
    waiting.throwIfAborted();
    db = await whileWaiting(pool.connect(), waiting, late => late.release());
    for (;;) {
      waiting.throwIfAborted();
      if (performance.now() >= deadline) throw waitExpired();
      // Never leave a blocking advisory-lock query queued on the server.
      uncertain = true;
      const result = await whileWaiting(db.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked', [key]), waiting);
      held = result.rows[0].locked;
      uncertain = false;
      if (held) break;
      await delay(40, undefined, { signal: waiting }).catch(error => { throw waiting.reason ?? error; });
    }
    waiting.throwIfAborted();
    if (performance.now() >= deadline) throw waitExpired();
    clearTimeout(timer);
    return await action();
  } finally {
    clearTimeout(timer);
    try {
      if (db && held) {
        uncertain = true;
        await unlock(db, key);
        uncertain = false;
      }
    } finally {
      db?.release(uncertain);
      leave?.();
    }
  }
}
