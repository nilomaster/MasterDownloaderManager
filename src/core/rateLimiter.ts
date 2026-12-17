import { Transform, TransformCallback } from 'node:stream';
import { sleep } from './utils';

export class TokenBucketLimiter {
  private bytesPerSec: number;
  private tokens: number;
  private lastRefillAt: number;
  private queue: Promise<void> = Promise.resolve();

  constructor(bytesPerSec = 0) {
    this.bytesPerSec = Math.max(0, bytesPerSec);
    this.tokens = this.bytesPerSec;
    this.lastRefillAt = Date.now();
  }

  getRate(): number {
    return this.bytesPerSec;
  }

  setRate(bytesPerSec: number): void {
    this.bytesPerSec = Math.max(0, bytesPerSec);
    this.tokens = this.bytesPerSec;
    this.lastRefillAt = Date.now();
  }

  async consume(bytes: number, signal?: AbortSignal): Promise<void> {
    if (this.bytesPerSec <= 0 || bytes <= 0) {
      return;
    }

    // Serialize token reservation so parallel segments share the global cap accurately
    const run = this.queue.then(async () => {
      if (this.bytesPerSec <= 0) {
        return;
      }

      const now = Date.now();
      const elapsedSec = Math.max(0, (now - this.lastRefillAt) / 1000);
      this.lastRefillAt = now;

      const burstCap = Math.max(this.bytesPerSec, 64 * 1024);
      this.tokens = Math.min(burstCap, this.tokens + elapsedSec * this.bytesPerSec);
      this.tokens -= bytes;

      if (this.tokens < 0) {
        const deficitBytes = -this.tokens;
        const waitMs = Math.ceil((deficitBytes / this.bytesPerSec) * 1000);
        if (waitMs > 0) {
          await sleep(waitMs, signal);
          this.lastRefillAt = Date.now();
        }
      }
    });

    this.queue = run.catch(() => undefined);
    return run;
  }

  createTransform(signal?: AbortSignal): Transform {
    const limiter = this;
    return new Transform({
      transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
        if (limiter.getRate() <= 0) {
          callback(null, chunk);
          return;
        }
        limiter
          .consume(chunk.length, signal)
          .then(() => callback(null, chunk))
          .catch((err) => callback(err instanceof Error ? err : new Error(String(err))));
      },
    });
  }
}
