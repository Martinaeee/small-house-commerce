import { describe, expect, it, vi } from 'vitest';
import { CodWeeklyReportScheduler } from './cod-weekly-report.scheduler.js';

describe('CodWeeklyReportScheduler', () => {
  it('runs the due check on its tick and clears the timer on shutdown', async () => {
    vi.useFakeTimers();
    try {
      const report = {
        sendDue: vi.fn(async () => ({ sent: false, reason: 'not_due' as const })),
      };
      const scheduler = new CodWeeklyReportScheduler(report as never);
      const previous = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      scheduler.onModuleInit();
      await vi.advanceTimersByTimeAsync(0);
      expect(report.sendDue).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(report.sendDue).toHaveBeenCalledTimes(2);
      scheduler.onApplicationShutdown();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(report.sendDue).toHaveBeenCalledTimes(2);
      process.env.NODE_ENV = previous;
    } finally {
      vi.useRealTimers();
    }
  });
});
