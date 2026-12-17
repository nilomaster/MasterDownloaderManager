import { Transform, TransformCallback } from 'node:stream';
import { sleep } from './utils';

export class TokenBucketLimiter {
  private bytesPerSec: number;
  private nextAvailableAtMs: number;

  constructor(bytesPerSec = 0) {
    this.bytesPerSec = Math.max(0, bytesPerSec);
    this.nextAvailableAtMs = Date.now();
  }

  getRate(): number {
    return this.bytesPerSec;
  }

  setRate(bytesPerSec: number): void {
    this.bytesPerSec = Math.max(0, bytesPerSec);
    this.nextAvailableAtMs = Date.now();
  }

  async consume(bytes: number, signal?: AbortSignal): Promise<void> {
    if (this.bytesPerSec <= 0 || bytes <= 0) {
      return;
    }

    // Reserve departure slot synchronously so parallel segments never serialize their sleeps
    const now = Date.now();
    const durationMs = (bytes / this.bytesPerSec) * 1000;
    const scheduledAt = Math.max(now, this.nextAvailableAtMs);
    this.nextAvailableAtMs = scheduledAt + durationMs;

    const waitMs = Math.ceil(scheduledAt - now);
    if (waitMs > 0) {
      await sleep(waitMs, signal);
    }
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
