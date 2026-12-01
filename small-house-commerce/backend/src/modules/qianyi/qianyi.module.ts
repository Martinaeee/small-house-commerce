import { MiddlewareConsumer, Module, type NestModule, RequestMethod } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { JtCargoModule } from '../jt-cargo/jt-cargo.module.js';
import { LogisticsEventService } from '../orders/logistics-event.service.js';
import { QianyiClient } from './qianyi.client.js';
import { QianyiSyncService } from './qianyi-sync.service.js';
import { QianyiInboundService } from './qianyi-inbound.service.js';
import { QianyiWebhookService } from './qianyi-webhook.service.js';
import { QianyiWebhookController } from './qianyi-webhook.controller.js';
import { QianyiWebhookMiddleware } from './qianyi-webhook.middleware.js';
import { QianyiAdminController } from './qianyi-admin.controller.js';

/**
 * Qianyi ERP integration.
 *
 * `InventoryService` arrives from the global InventoryModule, so it needs no
 * import here. `LogisticsEventService` is provided locally rather than by
 * importing OrdersModule: OrdersModule imports this module, and a circular
 * module dependency is worse than one extra stateless provider instance.
 * `JtCargoModule` supplies `JtCostInputService` for the outbound cost snapshot;
 * it imports only AuthModule, so it introduces no cycle.
 */
@Module({
  imports: [AuthModule, JtCargoModule],
  controllers: [QianyiWebhookController, QianyiAdminController],
  providers: [
    QianyiClient,
    QianyiSyncService,
    QianyiInboundService,
    QianyiWebhookService,
    QianyiWebhookMiddleware,
    LogisticsEventService,
  ],
  exports: [QianyiClient, QianyiSyncService, QianyiInboundService],
})
export class QianyiModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(QianyiWebhookMiddleware)
      .forRoutes({ path: 'qianyi/webhook', method: RequestMethod.POST });
  }
}
