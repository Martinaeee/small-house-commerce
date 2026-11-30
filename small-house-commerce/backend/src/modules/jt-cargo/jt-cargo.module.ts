import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module.js';
import { LogisticsEventService } from '../orders/logistics-event.service.js';
import { JtCargoAdminController } from './jt-cargo-admin.controller.js';
import { JtCargoClient } from './jt-cargo.client.js';
import { readJtCargoConfig } from './jt-cargo.config.js';
import { JtTraceScheduler } from './jt-trace.scheduler.js';
import { JtTraceService } from './jt-trace.service.js';

/**
 * J&T Cargo tracking.
 *
 * `JtCargoClient` takes a plain config object, so it must be built by the
 * factory below. Listing the class directly would make Nest try to inject
 * `JtCargoConfig`, which is not a provider.
 */
@Module({
  imports: [AuthModule],
  controllers: [JtCargoAdminController],
  providers: [
    {
      provide: JtCargoClient,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => new JtCargoClient(readJtCargoConfig(config)),
    },
    JtTraceService,
    JtTraceScheduler,
    LogisticsEventService,
  ],
  exports: [JtCargoClient, JtTraceService],
})
export class JtCargoModule {}
