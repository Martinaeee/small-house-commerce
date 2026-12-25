import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module.js';
import { LogisticsEventService } from '../orders/logistics-event.service.js';
import { JtAddressMapper } from './jt-address-mapper.js';
import { JtCargoAdminController } from './jt-cargo-admin.controller.js';
import { JtCargoCallbackService } from './jt-cargo-callback.service.js';
import { JtCargoCostAdminController } from './jt-cargo-cost-admin.controller.js';
import { JtCargoOrdersController } from './jt-cargo-orders.controller.js';
import { JtCargoOrdersService } from './jt-cargo-orders.service.js';
import { JtCargoToolsController } from './jt-cargo-tools.controller.js';
import { JtCargoWebhookController } from './jt-cargo-webhook.controller.js';
import { JtCargoClient } from './jt-cargo.client.js';
import { readJtCargoConfig, type JtCargoConfig } from './jt-cargo.config.js';
import { JtExpressClient } from './jt-express.client.js';
import { readJtExpressConfig } from './jt-express.config.js';
import { JtExpressTraceScheduler } from './jt-express-trace.scheduler.js';
import { JtExpressTraceService } from './jt-express-trace.service.js';
import { JtCargoWaybillService } from './jt-cargo-waybill.service.js';
import { JtExpressWaybillService } from './jt-express-waybill.service.js';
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
  controllers: [
    JtCargoAdminController,
    JtCargoCostAdminController,
    JtCargoOrdersController,
    JtCargoToolsController,
    JtCargoWebhookController,
  ],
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
    {
      provide: JtExpressClient,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new JtExpressClient(readJtExpressConfig(config)),
    },
    JtTraceService,
    JtTraceScheduler,
    JtExpressTraceService,
    JtExpressTraceScheduler,
    JtExpressWaybillService,
    JtCargoWaybillService,
    JtCargoCallbackService,
    JtCargoOrdersService,
    JtCostInputService,
    JtAddressMapper,
    JtCostService,
    JtCostScheduler,
    JtServiceAreaService,
    LogisticsEventService,
  ],
  exports: [
    JtCargoClient,
    JtExpressClient,
    JtTraceService,
    JtExpressTraceService,
    JtExpressWaybillService,
    JtCargoWaybillService,
    JtCostInputService,
    JtCostService,
    JtServiceAreaService,
  ],
})
export class JtCargoModule {}
