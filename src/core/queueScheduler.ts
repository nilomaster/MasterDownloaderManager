import { ScheduleConfig } from './types';

function formatCurrentHHMM(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export class QueueScheduler {
  private config: ScheduleConfig;
  private timer: NodeJS.Timeout | null = null;
  private lastStartKey = '';
  private lastStopKey = '';
  private readonly onStartQueue: () => void;
  private readonly onStopQueue: () => void;

  constructor(
    initialConfig: ScheduleConfig,
    callbacks: { onStartQueue: () => void; onStopQueue: () => void }
  ) {
    this.config = { ...initialConfig };
    this.onStartQueue = callbacks.onStartQueue;
    this.onStopQueue = callbacks.onStopQueue;
  }

  updateConfig(config: ScheduleConfig): void {
    this.config = { ...config };
  }

  start(): void {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      this.tick(new Date());
    }, 15000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  tick(now: Date): void {
    if (!this.config.enabled) {
      return;
    }

    const hhmm = formatCurrentHHMM(now);
    const dayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${hhmm}`;

    if (this.config.startTime === hhmm && this.lastStartKey !== dayKey) {
      this.lastStartKey = dayKey;
      this.onStartQueue();
    }

    if (this.config.stopEnabled && this.config.stopTime === hhmm && this.lastStopKey !== dayKey) {
      this.lastStopKey = dayKey;
      this.onStopQueue();
    }
  }
}
