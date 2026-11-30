type PreviewJob = () => Promise<void>;

// Native parsing cannot be cancelled once started. Keep at most one pending job.
export class PreviewQueue {
  private running = false;
  private pending?: PreviewJob;

  enqueue(job: PreviewJob) {
    this.pending = job;
    if (!this.running) void this.drain();
  }

  private async drain() {
    this.running = true;
    try {
      while (this.pending) {
        const job = this.pending;
        this.pending = undefined;
        await job();
      }
    } finally {
      this.running = false;
    }
  }
}
