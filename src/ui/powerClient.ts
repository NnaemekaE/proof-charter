// Talks to the power worker. Falls back to the main thread if a worker cannot start (some
// browsers refuse workers on pages opened from disk); the result is identical, only slower.

import { computePower, type PowerTable } from '../model/charter.ts';
import type { CharterInput } from '../model/schema.ts';

export interface PowerClient {
  mode(): 'Web Worker' | 'main thread';
  compute(
    input: CharterInput,
    runs: number,
    seed: number,
    onProgress: (done: number, total: number) => void,
  ): Promise<PowerTable>;
}

type WorkerFactory = () => Worker;

export function createPowerClient(factory: WorkerFactory | null): PowerClient {
  let worker: Worker | null = null;
  let failed = factory === null;
  let nextId = 1;
  const pending = new Map<
    number,
    {
      resolve: (t: PowerTable) => void;
      reject: (e: Error) => void;
      progress: (d: number, t: number) => void;
    }
  >();

  const start = (): Worker | null => {
    if (failed || !factory) return null;
    if (worker) return worker;
    try {
      worker = factory();
      worker.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as
          | { id: number; type: 'progress'; done: number; total: number }
          | { id: number; type: 'result'; table: PowerTable }
          | { id: number; type: 'error'; message: string };
        const p = pending.get(msg.id);
        if (!p) return;
        if (msg.type === 'progress') p.progress(msg.done, msg.total);
        else {
          pending.delete(msg.id);
          if (msg.type === 'result') p.resolve(msg.table);
          else p.reject(new Error(msg.message));
        }
      };
      worker.onerror = () => {
        failed = true;
        worker = null;
        const waiting = [...pending.values()];
        pending.clear();
        for (const p of waiting) p.reject(new Error('worker failed'));
      };
      return worker;
    } catch {
      failed = true;
      return null;
    }
  };

  const onMainThread = (
    input: CharterInput,
    runs: number,
    seed: number,
    onProgress: (d: number, t: number) => void,
  ): Promise<PowerTable> =>
    new Promise((resolve, reject) => {
      setTimeout(() => {
        try {
          resolve(computePower(input, { runs, seed, onProgress }));
        } catch (e) {
          reject(e as Error);
        }
      }, 0);
    });

  return {
    mode: () => (failed || !factory ? 'main thread' : 'Web Worker'),
    compute(input, runs, seed, onProgress) {
      // Only the latest request matters: stop a busy worker instead of queueing behind it.
      if (pending.size && worker) {
        worker.terminate();
        worker = null;
      }
      for (const [k, p] of pending) {
        pending.delete(k);
        p.reject(new Error('superseded'));
      }
      const w = start();
      if (!w) return onMainThread(input, runs, seed, onProgress);
      const id = nextId++;
      return new Promise<PowerTable>((resolve, reject) => {
        pending.set(id, { resolve, reject, progress: onProgress });
        w.postMessage({ id, input, runs, seed });
      }).catch((e: Error) => {
        if (e.message === 'worker failed') return onMainThread(input, runs, seed, onProgress);
        throw e;
      });
    },
  };
}
