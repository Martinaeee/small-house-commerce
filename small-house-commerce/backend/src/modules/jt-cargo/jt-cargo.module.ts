import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module.js';
import { LogisticsEventService } from '../orders/logistics-event.service.js';
import { JtAddressMapper } from './jt-address-mapper.js';
import { JtCargoAdminController } from './jt-cargo-admin.controller.js';
import { JtCargoCostAdminController } from './jt-cargo-cost-admin.controller.js';
import { JtCargoClient } from './jt-cargo.client.js';
import { readJtCargoConfig, type JtCargoConfig } from './jt-cargo.config.js';
import { JtCostInputService } from './jt-cost-input.service.js';
import { JtCostScheduler } from './jt-cost.scheduler.js';
import { JT_CARGO_CONFIG, JtCostService } from './jt-cost.service.js';
import { JtServiceAreaService } from './jt-service-area.service.js';
import { JtTraceScheduler } from './jt-trace.scheduler.js';
import { JtTraceService } from './jt-trace.service.js';

/**
 * J&T Cargo tracking and logistics cost.
 *
 * Both the client and the cost worker take a plain config object, so `ConfigService`
 * is read once into the `JT_CARGO_CONFIG` token. Everything then shares the
 * same immutable snapshot for a process lifetime.
 */
@Module({
  imports: [AuthModule],
  controllers: [JtCargoAdminController, JtCargoCostAdminController],
  providers: [
    {
      provide: JT_CARGO_CONFIG,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => readJtCargoConfig(config),
    },
    {
      provide: JtCargoClient,
      inject: [JT_CARGO_CONFIG],
      useFactory: (config: JtCargoConfig) => new JtCargoClient(config),
    },
    JtTraceService,
    JtTraceScheduler,
    JtCostInputService,
    JtAddressMapper,
    JtCostService,
    JtCostScheduler,
    JtServiceAreaService,
    LogisticsEventService,
  ],
  exports: [
    JtCargoClient,
    JtTraceService,
    JtCostInputService,
    JtCostService,
    JtServiceAreaService,
  ],
})
export class JtCargoModule {}
