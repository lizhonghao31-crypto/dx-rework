import { AsyncLocalStorage } from 'node:async_hooks';
import { whileWaiting } from './scenario-lock.js';

export const clockRequest = new AsyncLocalStorage<AbortSignal>();

// Disconnect cancels preparation. After the handoff the original handler owns
// completion, including any nested clock calls, until its transaction settles.
export async function afterClockRead<C, T>(read: Promise<C>, action: (context: C) => Promise<T>) {
  const signal = clockRequest.getStore();
  const context = signal ? await whileWaiting(read, signal) : await read;
  signal?.throwIfAborted();
  return clockRequest.exit(() => action(context));
}
