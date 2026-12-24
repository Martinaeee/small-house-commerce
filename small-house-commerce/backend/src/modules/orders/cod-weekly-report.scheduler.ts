import {
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import {
  CodWeeklyReportService,
  type CodWeeklyReportSendResult,
} from './cod-weekly-report.service.js';

const TICK_MS = 5 * 60_000;

@Injectable()
export class CodWeeklyReportScheduler
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(CodWeeklyReportScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly reports: CodWeeklyReportService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    const tick = () =>
      void this.runAt(new Date()).catch((error) =>
        this.logger.error(`COD weekly report tick failed: ${String(error)}`),
      );
    tick();
    this.timer = setInterval(tick, TICK_MS);
    this.timer.unref?.();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async runAt(now: Date): Promise<CodWeeklyReportSendResult> {
    const result = await this.reports.sendDue(now);
    if (result.sent) {
      this.logger.log(
        `COD weekly report sent for ${result.report.weekStartDate} ~ ${result.report.weekEndDate} (${result.report.orderCount} orders)`,
      );
    }
    return result;
  }
}
