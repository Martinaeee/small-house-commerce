import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard.js';
import { Permissions } from '../../auth/permissions.decorator.js';
import { PermissionsGuard } from '../../auth/permissions.guard.js';
import { CurrentUser } from '../../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { InventoryService } from '../inventory.service.js';
import {
  inventoryAdjustSchema,
  inventoryBatchSetStockSchema,
  inventoryCreatePlanSchema,
  inventoryReceivePlanSchema,
  inventorySetStockSchema,
  inventoryStageSchema,
  inventoryStageBatchSchema,
  inventoryUpdatePlanSchema,
  type InventoryAdjustInput,
  type InventoryBatchSetStockInput,
  type InventoryCreatePlanInput,
  type InventoryReceivePlanInput,
  type InventorySetStockInput,
  type InventoryStageBatchInput,
  type InventoryStageInput,
  type InventoryUpdatePlanInput,
} from '../dto/inventory.dto.js';

/**
 * Manual stock adjustment (DATABASE.md §33 MANUAL_ADJUSTMENT, ADMIN_SPEC §13)
 * plus the sales-stage / purchase & replenishment planning controls.
 */
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('admin/inventory')
export class AdminInventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Post('adjust')
  @Permissions('INVENTORY_ADJUST')
  adjust(
    @Body(new ZodValidationPipe(inventoryAdjustSchema)) body: InventoryAdjustInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.inventoryService.adjust(body.skuId, body.quantity, body.reason ?? undefined, user.userId);
  }

  /** Absolute set from the product form (idempotent; audit trail preserved). */
  @Put('stock')
  @Permissions('INVENTORY_ADJUST')
  setStock(
    @Body(new ZodValidationPipe(inventorySetStockSchema)) body: InventorySetStockInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.inventoryService.setOnHand(body.skuId, body.onHand, body.reason ?? undefined, user.userId);
  }

  /**
   * Bounded batch of absolute sets (max 100 SKUs). Per-SKU settled results:
   * a failing row never rolls back the rows that already settled.
   */
  @Put('stock/batch')
  @Permissions('INVENTORY_ADJUST')
  setStockBatch(
    @Body(new ZodValidationPipe(inventoryBatchSetStockSchema))
    body: InventoryBatchSetStockInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.inventoryService.setOnHandBatch(body, user.userId);
  }

  /** Confirm a SKU's sales stage (trial quota / normal sale / etc.). */
  @Patch('skus/:skuId/stage')
  @Permissions('INVENTORY_ADJUST')
  updateStage(
    @Param('skuId', new ParseUUIDPipe()) skuId: string,
    @Body(new ZodValidationPipe(inventoryStageSchema)) body: InventoryStageInput,
  ) {
    return this.inventoryService.updateStage(skuId, body);
  }

  /**
   * Bounded batch stage change (max 100 SKUs). Per-SKU settled results: a
   * failing SKU (e.g. ON_SALE without a qianyi SKU bound) never rolls back
   * the SKUs that already settled.
   */
  @Post('skus/stage/batch')
  @HttpCode(200)
  @Permissions('INVENTORY_ADJUST')
  updateStageBatch(
    @Body(new ZodValidationPipe(inventoryStageBatchSchema))
    body: InventoryStageBatchInput,
  ) {
    const { skuIds, ...stage } = body;
    return this.inventoryService.updateStageBatch(skuIds, stage);
  }

  /** Register a confirmed purchase or replenishment plan. */
  @Post('skus/:skuId/plans')
  @Permissions('INVENTORY_ADJUST')
  createPlan(
    @Param('skuId', new ParseUUIDPipe()) skuId: string,
    @Body(new ZodValidationPipe(inventoryCreatePlanSchema)) body: InventoryCreatePlanInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.inventoryService.createPlan(skuId, body, user.userId);
  }

  @Patch('plans/:planId')
  @Permissions('INVENTORY_ADJUST')
  updatePlan(
    @Param('planId', new ParseUUIDPipe()) planId: string,
    @Body(new ZodValidationPipe(inventoryUpdatePlanSchema)) body: InventoryUpdatePlanInput,
  ) {
    return this.inventoryService.updatePlan(planId, body);
  }

  @Post('plans/:planId/cancel')
  @HttpCode(200)
  @Permissions('INVENTORY_ADJUST')
  cancelPlan(@Param('planId', new ParseUUIDPipe()) planId: string) {
    return this.inventoryService.cancelPlan(planId);
  }

  /** Receive stock against a plan; waiting pre-orders are allocated first. */
  @Post('plans/:planId/receive')
  @HttpCode(200)
  @Permissions('INVENTORY_ADJUST')
  receivePlan(
    @Param('planId', new ParseUUIDPipe()) planId: string,
    @Body(new ZodValidationPipe(inventoryReceivePlanSchema)) body: InventoryReceivePlanInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.inventoryService.receivePlan(planId, body.quantity, user.userId);
  }
}
