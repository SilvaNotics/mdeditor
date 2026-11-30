import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Autosave, AUTOSAVE_DELAY } from './autosave';

describe('document autosave', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    let saved = '';
    let text = '';
    let named = true;
    const write = vi.fn(async (_snapshot: string) => {});
    const autosave = new Autosave(() => named && saved !== text, async () => {
      const snapshot = text;
      await write(snapshot);
      saved = snapshot;
      return true;
    }, () => {});
    return { write, autosave, edit(value: string) { text = value; autosave.changed(); }, unname() { named = false; } };
  }

  it('debounces edits independently and never prompts for a draft path', async () => {
    const first = setup();
    const second = setup();
    const draft = setup();
    draft.unname();
    first.edit('old');
    second.edit('second');
    draft.edit('untitled');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY / 2);
    first.edit('first');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY / 2);
    expect(second.write).toHaveBeenCalledWith('second');
    expect(first.write).not.toHaveBeenCalled();
    expect(draft.write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY / 2);
    expect(first.write.mock.calls).toEqual([['first']]);
  });

  it('flushes a newer edit made during a pending write without overlapping writes', async () => {
    const { write, autosave, edit } = setup();
    let finish!: () => void;
    write.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    edit('first');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    edit('second');
    const flushed = autosave.flush();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    expect(write.mock.calls).toEqual([['first']]);
    finish();
    expect(await flushed).toBe(true);
    expect(write.mock.calls).toEqual([['first'], ['second']]);
  });

  it('reports a write failure and waits for an explicit retry', async () => {
    const { write, autosave, edit } = setup();
    write.mockRejectedValueOnce('Changed on disk');
    edit('first');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    expect(autosave.error).toBe('Changed on disk');
    edit('second');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 2);
    expect(write).toHaveBeenCalledTimes(1);
    expect(await autosave.flush()).toBe(false);
    expect(await autosave.run(async () => { await write('second'); return true; })).toBe(true);
    expect(autosave.error).toBe('');
  });
});
