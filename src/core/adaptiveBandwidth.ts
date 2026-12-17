import net from 'node:net';

export type RttProbeFn = () => Promise<number | null>;

export interface AdaptiveBandwidthOptions {
  intervalMs?: number;
  minFloorBytesPerSec?: number;
  probeTimeoutMs?: number;
  probeFn?: RttProbeFn;
  getCurrentSpeedBytesPerSec: () => number;
  hasActiveDownloads: () => boolean;
  onLimitChanged: (limitBytesPerSec: number) => void;
}

export function measureTcpRtt(host = '1.1.1.1', port = 443, timeoutMs = 800): Promise<number | null> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (rtt: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(rtt);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(Math.max(1, Date.now() - start)));
    socket.once('timeout', () => finish(null));
    socket.once('error', () => finish(null));
  });
}

export class AdaptiveBandwidthController {
  private readonly intervalMs: number;
  private readonly minFloorBytesPerSec: number;
  private readonly probeFn: RttProbeFn;
  private readonly getCurrentSpeed: () => number;
  private readonly hasActiveDownloads: () => boolean;
  private readonly onLimitChanged: (limitBytesPerSec: number) => void;

  private timer: NodeJS.Timeout | null = null;
  private enabled = false;
  private baselineRttMs: number | null = null;
  private peakSpeedBytesPerSec = 0;
  private currentLimitBytesPerSec = 0;
  private healthyTicks = 0;
  private ticksSinceLastReduction = 0;

  constructor(options: AdaptiveBandwidthOptions) {
    this.intervalMs = options.intervalMs ?? 3000;
    this.minFloorBytesPerSec = options.minFloorBytesPerSec ?? 4 * 1024 * 1024;
    const timeoutMs = options.probeTimeoutMs ?? 1200;
    this.probeFn = options.probeFn ?? (() => measureTcpRtt('1.1.1.1', 443, timeoutMs));
    this.getCurrentSpeed = options.getCurrentSpeedBytesPerSec;
    this.hasActiveDownloads = options.hasActiveDownloads;
    this.onLimitChanged = options.onLimitChanged;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getCurrentLimit(): number {
    return this.currentLimitBytesPerSec;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.start();
    } else {
      this.stop();
      if (this.currentLimitBytesPerSec !== 0) {
        this.currentLimitBytesPerSec = 0;
        this.onLimitChanged(0);
      }
    }
  }

  start(): void {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      if (this.enabled) {
        void this.step();
      }
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async step(): Promise<number> {
    if (!this.enabled) {
      return this.currentLimitBytesPerSec;
    }

    if (!this.hasActiveDownloads()) {
      this.healthyTicks = 0;
      this.ticksSinceLastReduction = 0;
      this.peakSpeedBytesPerSec = 0;
      if (this.currentLimitBytesPerSec !== 0) {
        this.currentLimitBytesPerSec = 0;
        this.onLimitChanged(0);
      }
      // Refresh idle baseline when no downloads are saturating the link
      const idleRtt = await this.probeFn();
      if (idleRtt !== null) {
        this.baselineRttMs =
          this.baselineRttMs === null ? idleRtt : Math.min(this.baselineRttMs, idleRtt);
      }
      return 0;
    }

    const rtt = await this.probeFn();
    if (rtt !== null && (this.baselineRttMs === null || rtt < this.baselineRttMs)) {
      this.baselineRttMs = rtt;
    }

    const currentSpeed = this.getCurrentSpeed();
    if (currentSpeed > this.peakSpeedBytesPerSec) {
      this.peakSpeedBytesPerSec = currentSpeed;
    }

    const baseline = Math.max(15, this.baselineRttMs ?? 25);
    // Only treat severe latency spikes as congestion so normal load does not over-throttle
    const congestionThreshold = Math.max(baseline * 4, baseline + 150);
    const healthyThreshold = Math.max(baseline * 2.5, baseline + 60);
    const dynamicFloor = Math.max(
      this.minFloorBytesPerSec,
      Math.round(this.peakSpeedBytesPerSec * 0.45)
    );

    this.ticksSinceLastReduction += 1;

    // Severe congestion or timeout detected (with 2-tick cooldown between reductions)
    if ((rtt === null || rtt > congestionThreshold) && this.ticksSinceLastReduction >= 2) {
      this.healthyTicks = 0;
      this.ticksSinceLastReduction = 0;
      const reference =
        this.currentLimitBytesPerSec > 0
          ? this.currentLimitBytesPerSec
          : this.peakSpeedBytesPerSec > 0
            ? this.peakSpeedBytesPerSec
            : 12 * 1024 * 1024;
      const nextLimit = Math.max(dynamicFloor, Math.round(reference * 0.78));
      if (nextLimit !== this.currentLimitBytesPerSec) {
        this.currentLimitBytesPerSec = nextLimit;
        this.onLimitChanged(nextLimit);
      }
      return this.currentLimitBytesPerSec;
    }

    // Link is healthy: gradually recover bandwidth
    if (rtt !== null && rtt <= healthyThreshold && this.currentLimitBytesPerSec > 0) {
      this.healthyTicks += 1;
      if (this.healthyTicks >= 2) {
        const nextLimit = Math.round(this.currentLimitBytesPerSec * 1.12 + 512 * 1024);
        const finalLimit = nextLimit > 250 * 1024 * 1024 ? 0 : nextLimit;
        this.currentLimitBytesPerSec = finalLimit;
        this.onLimitChanged(finalLimit);
      }
    } else {
      this.healthyTicks = 0;
    }

    return this.currentLimitBytesPerSec;
  }
}
