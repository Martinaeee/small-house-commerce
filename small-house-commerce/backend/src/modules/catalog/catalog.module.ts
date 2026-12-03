import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { AdminCategoriesController } from './admin/categories.controller.js';
import { AdminLinkBuilderController } from './admin/link-builder.controller.js';
import { AdminProductsController } from './admin/products.controller.js';
import {
  AdminProductReviewsController,
  AdminReviewsController,
} from './admin/reviews.controller.js';
import { AdminSuppliersController } from './admin/suppliers.controller.js';
import {
  AdminLandingPagesController,
  AdminProductLandingPagesController,
} from './landing/admin/landing-pages.controller.js';
import { LandingPagesService } from './landing/landing-pages.service.js';
import { LandingSnapshotService } from './landing/landing-snapshot.service.js';
import { OptimizersService } from '../marketing/optimizers.service.js';
import { MarketingGuard } from '../marketing/marketing.guard.js';
import { CampaignLinksService } from '../marketing/campaign-links.service.js';
import { CampaignLinksController } from '../marketing/admin/campaign-links.controller.js';
import { MarketingReportService } from '../marketing/marketing-report.service.js';
import { MarketingAttributionReportService } from '../marketing/marketing-attribution-report.service.js';
import { MarketingReportController } from '../marketing/admin/marketing-report.controller.js';
import { MarketingFunnelController } from '../marketing/admin/marketing-funnel.controller.js';
import { MarketingFunnelService } from '../marketing/marketing-funnel.service.js';
import { MarketingPerformanceController } from '../marketing/admin/marketing-performance.controller.js';
import { MarketingPerformanceService } from '../marketing/marketing-performance.service.js';
import { AdCostsService } from '../marketing/ad-costs.service.js';
import { AdCostsController } from '../marketing/admin/ad-costs.controller.js';
import { MarketingTouchService } from '../marketing/marketing-touch.service.js';
import { StorefrontMarketingTouchController } from '../marketing/storefront/marketing-touch.controller.js';
import { AdminSharedFaqController } from './faq/admin/shared-faq.controller.js';
import { AdminSharedFaqPreviewController } from './faq/admin/shared-faq-preview.controller.js';
import { AdminProductFaqController } from './faq/admin/product-faq.controller.js';
import { AdminQuestionsController } from './admin/questions.controller.js';
import { StorefrontQuestionsController } from './storefront/questions.controller.js';
import { QuestionsService } from './questions.service.js';
import { SharedFaqService } from './faq/shared-faq.service.js';
import { LinkBuilderContextService } from './link-builder-context.service.js';
import { StorefrontLandingPagesController } from './landing/storefront/landing-pages.controller.js';
import { CategoriesService } from './categories.service.js';
import { CatalogGraphService } from './catalog-graph.service.js';
import { ProductsService } from './products.service.js';
import { ProductMediaReportService } from './product-media-report.service.js';
import { ReviewsService } from './reviews.service.js';
import { StorefrontCategoriesController } from './storefront/categories.controller.js';
import { StorefrontProductsController } from './storefront/products.controller.js';
import { StorefrontReviewsController } from './storefront/reviews.controller.js';
import { SuppliersService } from './suppliers.service.js';
import { AdminBundlesController } from './admin/bundles.controller.js';
import { BundlesService } from './bundles.service.js';

@Module({
  // AuthModule is imported for its exported JwtModule: the admin guards inject
  // JwtService. Module instances are singletons, so routes are not duplicated.
  imports: [AuthModule, UploadsModule],
  controllers: [
    AdminBundlesController,
    AdminCategoriesController,
    AdminLinkBuilderController,
    AdminProductsController,
    AdminProductReviewsController,
    AdminReviewsController,
    AdminSuppliersController,
    AdminLandingPagesController,
    CampaignLinksController,
    AdCostsController,
    MarketingReportController,
    MarketingFunnelController,
    MarketingPerformanceController,
    StorefrontMarketingTouchController,
    AdminProductLandingPagesController,
    AdminSharedFaqController,
    AdminSharedFaqPreviewController,
    AdminProductFaqController,
    AdminQuestionsController,
    StorefrontQuestionsController,
    StorefrontCategoriesController,
    StorefrontProductsController,
    StorefrontReviewsController,
    StorefrontLandingPagesController,
  ],
  providers: [
    BundlesService,
    CategoriesService,
    CatalogGraphService,
    LinkBuilderContextService,
    ProductsService,
    ProductMediaReportService,
    ReviewsService,
    SuppliersService,
    LandingPagesService,
    CampaignLinksService,
    AdCostsService,
    MarketingReportService,
    MarketingAttributionReportService,
    MarketingFunnelService,
    MarketingPerformanceService,
    MarketingTouchService,
    LandingSnapshotService,
    OptimizersService,
    MarketingGuard,
    SharedFaqService,
    QuestionsService,
  ],
  // MarketingReportService is exported for the operator dashboard: the
  // campaign card must use the very same report service the marketing surface
  // uses, so the two can never disagree.
  exports: [
    ReviewsService,
    ProductsService,
    SharedFaqService,
    MarketingTouchService,
    MarketingReportService,
  ],
})
export class CatalogModule {}
