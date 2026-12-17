import assert from 'node:assert/strict';
import test from 'node:test';
import { QueueScheduler } from '../core/queueScheduler';
import { TokenBucketLimiter } from '../core/rateLimiter';

test('TokenBucketLimiter throttles throughput according to configured bytes/sec', async () => {
  // 100 KB/s limit, consume 150 KB in 3 chunks of 50 KB -> should take at least ~350ms
  const limiter = new TokenBucketLimiter(100 * 1024);
  const start = Date.now();
  await limiter.consume(64 * 1024);
  await limiter.consume(64 * 1024);
  await limiter.consume(32 * 1024);
  const elapsed = Date.now() - start;

  assert.ok(elapsed >= 300, `Expected throttling delay >= 300ms, got ${elapsed}ms`);

  // Unlimited mode (0) returns immediately
  limiter.setRate(0);
  const fastStart = Date.now();
  await limiter.consume(512 * 1024);
  assert.ok(Date.now() - fastStart < 50);
});

test('QueueScheduler triggers start and stop once per matching minute', () => {
  let starts = 0;
  let stops = 0;

  const scheduler = new QueueScheduler(
    {
      enabled: true,
      startTime: '23:15',
      stopEnabled: true,
      stopTime: '23:45',
      onQueueCompleteAction: 'none',
    },
    {
      onStartQueue: () => {
        starts += 1;
      },
      onStopQueue: () => {
        stops += 1;
      },
    }
  );

  const t1 = new Date(2026, 11, 17, 23, 15, 5);
  const t1SameMin = new Date(2026, 11, 17, 23, 15, 40);
  const t2 = new Date(2026, 11, 17, 23, 45, 10);

  scheduler.tick(t1);
  scheduler.tick(t1SameMin);
  scheduler.tick(t2);

  assert.equal(starts, 1);
  assert.equal(stops, 1);
});
