export const AUTOSAVE_DELAY = 750;

type Write = () => Promise<boolean>;

export class Autosave {
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<boolean>;
  private enabled = true;
  private delay = AUTOSAVE_DELAY;
  error = '';

  constructor(private readonly needsWrite: () => boolean, private readonly write: Write, private readonly notify: () => void) {}

  get writing() { return this.pending !== undefined; }

  private clearTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  configure(enabled: boolean, delay: number) {
    if (this.enabled === enabled && this.delay === delay) return;
    this.enabled = enabled;
    this.delay = delay;
    this.changed();
  }

  changed() {
    this.clearTimer();
    if (!this.enabled || this.writing || this.error || !this.needsWrite()) return;
    this.timer = setTimeout(() => {
      if (this.needsWrite()) void this.run(this.write);
    }, this.delay);
  }

  async flush() {
    this.clearTimer();
    while (this.pending || this.needsWrite()) {
      if (this.error) return false;
      if (!(await (this.pending ?? this.run(this.write)))) return false;
      this.clearTimer();
    }
    return !this.error;
  }

  async run(write: Write) {
    this.clearTimer();
    while (this.pending) await this.pending;
    this.clearTimer();
    const pending = Promise.resolve().then(write).then((saved) => {
      if (saved) this.error = '';
      return saved;
    }).catch((error: unknown) => {
      this.error = String(error);
      return false;
    }).finally(() => {
      this.pending = undefined;
      this.changed();
      this.notify();
    });
    this.pending = pending;
    this.notify();
    return pending;
  }
}
