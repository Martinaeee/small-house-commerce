import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard.js';
import { Permissions } from '../../auth/permissions.decorator.js';
import { PermissionsGuard } from '../../auth/permissions.guard.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import {
  adminProductQuerySchema,
  bulkPdpBannerSchema,
  bulkProductStatusSchema,
  createProductSchema,
  productTestDataSchema,
  updateProductSchema,
  type AdminProductQuery,
  type BulkPdpBannerInput,
  type BulkProductStatusInput,
  type CreateProductInput,
  type ProductTestDataInput,
  type UpdateProductInput,
} from '../dto/product.dto.js';
import {
  CatalogGraphVersionMismatchError,
  CatalogGraphVersionRequiredError,
} from '../dto/catalog-graph.dto.js';
import { CatalogGraphMaterializationRequiredError } from '../catalog-graph.service.js';
import { ProductsService } from '../products.service.js';
import { ProductMediaReportService } from '../product-media-report.service.js';

@Controller('admin/products')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Permissions('PRODUCT_MANAGE')
export class AdminProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly mediaReport: ProductMediaReportService,
  ) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(adminProductQuerySchema))
    query: AdminProductQuery,
  ) {
    return this.products.list(query);
  }

  // Declared before ':id' so the literal path wins over the id route.
  @Get('counts')
  counts() {
    return this.products.counts();
  }

  // Banners already used on any product; the edit form's re-use dropdown.
  @Get('pdp-banner-history')
  bannerHistory(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '', 10);
    return this.products.listPdpBannerHistory(
      Number.isFinite(parsed) ? parsed : 20,
    );
  }

  // Media tab's weight/load report; literal suffix so ':id' stays unambiguous.
  @Get(':id/media-report')
  async getMediaReport(@Param('id') id: string) {
    const report = await this.mediaReport.get(id);
    if (!report) throw new NotFoundException('Product not found');
    return report;
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.products.get(id);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(createProductSchema)) input: CreateProductInput,
  ) {
    return this.products.create(input);
  }

  // Bulk publish/unpublish from the products list; literal path, no :id clash.
  @Post('bulk-status')
  bulkStatus(
    @Body(new ZodValidationPipe(bulkProductStatusSchema))
    input: BulkProductStatusInput,
  ) {
    return this.products.bulkSetStatus(input.ids, input.status);
  }

  // Bulk promo banner from the products list; literal path, no :id clash.
  @Post('bulk-pdp-banner')
  bulkPdpBanner(
    @Body(new ZodValidationPipe(bulkPdpBannerSchema))
    input: BulkPdpBannerInput,
  ) {
    if (input.banner === undefined) {
      return this.products.bulkClosePdpBannerCountdown(input.ids);
    }
    return this.products.bulkSetPdpBanner(input.ids, input.banner);
  }

  // Inline "test data note" edit from the products list. Dedicated route so a
  // quick tag/remark save never touches the catalog-graph version guard.
  @Patch(':id/test-data')
  updateTestData(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(productTestDataSchema))
    input: ProductTestDataInput,
  ) {
    return this.products.updateTestData(id, input);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateProductSchema)) input: UpdateProductInput,
  ) {
    try {
      return await this.products.update(id, input);
    } catch (error) {
      if (error instanceof CatalogGraphVersionRequiredError) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: error.message,
          code: error.code,
        });
      }
      if (error instanceof CatalogGraphMaterializationRequiredError) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: error.message,
          code: error.code,
        });
      }
      if (error instanceof CatalogGraphVersionMismatchError) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: error.message,
          code: error.code,
          expectedVersion: error.expectedVersion,
          actualVersion: error.actualVersion,
        });
      }
      throw error;
    }
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.products.remove(id);
  }
}
