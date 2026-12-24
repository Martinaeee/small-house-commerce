import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { MetaCapiModule } from '../meta-capi/meta-capi.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { QianyiModule } from '../qianyi/qianyi.module.js';
import { JtCargoModule } from '../jt-cargo/jt-cargo.module.js';
import { NewsletterModule } from '../newsletter/newsletter.module.js';
import { EmailModule } from '../email/email.module.js';
import { OrdersService } from './orders.service.js';
import { OrderReceiptService } from './order-receipt.service.js';
import { CustomerRiskService } from './customer-risk.service.js';
import { StorefrontOrdersController } from './storefront/orders.controller.js';
import { AdminOrdersController, AdminCustomersController } from './admin/orders.controller.js';
import { AdminOrderVerificationController } from './admin/order-verification.controller.js';
import { OrderVerificationService } from './verification.service.js';
import { OrderHandoverService } from './handover.service.js';
import { LogisticsEventService } from './logistics-event.service.js';
import { ReturnAcceptanceService } from './return-acceptance.service.js';
import { CodWeeklyReportService } from './cod-weekly-report.service.js';
import { CodWeeklyReportScheduler } from './cod-weekly-report.scheduler.js';
import { AdminCodWeeklyReportController } from './admin/cod-weekly-report.controller.js';

/**
 * Orders: guest COD checkout (storefront) and admin list/detail/confirm/cancel.
 * InventoryService is global (InventoryModule), so reserve/release resolve
 * without an explicit import here. AuthModule is imported for its exported
 * JwtModule, which the admin guards inject. PaymentsModule carries the
 * per-method switches and the gateway session the checkout needs.
 */
@Module({
  imports: [
    AuthModule,
    CatalogModule,
    MetaCapiModule,
    NewsletterModule,
    EmailModule,
    PaymentsModule,
    QianyiModule,
    JtCargoModule,
  ],
  controllers: [
    StorefrontOrdersController,
    AdminOrdersController,
    AdminCustomersController,
    AdminOrderVerificationController,
    AdminCodWeeklyReportController,
  ],
  providers: [
    OrdersService,
    OrderReceiptService,
    CustomerRiskService,
    OrderVerificationService,
    OrderHandoverService,
    LogisticsEventService,
    ReturnAcceptanceService,
    CodWeeklyReportService,
    CodWeeklyReportScheduler,
  ],
})
export class OrdersModule {}
