import { expect, test } from 'vitest';
import { PreviewQueue } from './preview-queue';

test('runs only the newest queued preview after the current job', async () => {
  const queue = new PreviewQueue();
  const started: number[] = [];
  let release!: () => void;
  const first = new Promise<void>((resolve) => { release = resolve; });
  let complete!: () => void;
  const last = new Promise<void>((resolve) => { complete = resolve; });
  queue.enqueue(async () => { started.push(1); await first; });
  queue.enqueue(async () => { started.push(2); });
  queue.enqueue(async () => { started.push(3); complete(); });
  expect(started).toEqual([1]);
  release();
  await last;
  expect(started).toEqual([1, 3]);
});
