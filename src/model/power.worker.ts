// Web Worker: runs the power table off the main thread so sliders stay responsive.
// Message in: { id, input, runs, seed }. Messages out: progress, then result or error.

import { computePower } from './charter.ts';
import type { CharterInput } from './schema.ts';

interface Request {
  id: number;
  input: CharterInput;
  runs: number;
  seed: number;
}

const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<Request>) => void) | null;
  postMessage: (msg: unknown) => void;
};

ctx.onmessage = (ev: MessageEvent<Request>) => {
  const { id, input, runs, seed } = ev.data;
  try {
    const table = computePower(input, {
      runs,
      seed,
      onProgress: (done, total) => ctx.postMessage({ id, type: 'progress', done, total }),
    });
    ctx.postMessage({ id, type: 'result', table });
  } catch (e) {
    ctx.postMessage({ id, type: 'error', message: (e as Error).message });
  }
};
