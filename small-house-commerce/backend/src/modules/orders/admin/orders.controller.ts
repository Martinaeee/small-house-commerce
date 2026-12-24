import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard.js';
import { Permissions } from '../../auth/permissions.decorator.js';
import { PermissionsGuard } from '../../auth/permissions.guard.js';
import { CurrentUser } from '../../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { checkoutRequestMeta } from '../../meta-capi/request-meta.js';
import { bulkOrdersSchema, convertCheckoutDraftSchema, type BulkOrdersInput, type ConvertCheckoutDraftInput } from '../dto/order-workbench.dto.js';
import { OrdersService } from '../orders.service.js';
import { OrderVerificationService } from '../verification.service.js';
import { LogisticsEventService } from '../logistics-event.service.js';
import { ReturnAcceptanceService } from '../return-acceptance.service.js';
import { PermissionsService } from '../../auth/permissions.service.js';
import { RoleCode } from '../../../generated/prisma/client.js';
import { JtCostService } from '../../jt-cargo/jt-cost.service.js';
import {
  acceptReturnSchema,
  addCustomerNoteSchema,
  addOrderNoteSchema,
  addRiskFlagSchema,
  assignOrderSchema,
  adminCheckoutSchema,
  cancelOrderSchema,
  codStatusSchema,
  confirmDecisionSchema,
  editOrderSchema,
  mergeOrdersSchema,
  logisticsEventSchema,
  orderQuerySchema,
  setShipmentCostSchema,
  shipOrderSchema,
  updateOrderStatusSchema,
  type AddCustomerNoteInput,
  type AddOrderNoteInput,
  type AddRiskFlagInput,
  type AcceptReturnInput,
  type AssignOrderInput,
  type AdminCheckoutInput,
  type CancelOrderInput,
  type CodStatusInput,
  type ConfirmDecisionInput,
  type EditOrderInput,
  type LogisticsEventInput,
  type MergeOrdersInput,
  type OrderQuery,
  type SetShipmentCostInput,
  type ShipOrderInput,
  type UpdateOrderStatusInput,
} from '../dto/order.dto.js';

/**
 * Admin order operations (API_SPEC §21 list, §22 confirm/cancel) plus the
 * order-workbench surface (2026-09-18 spec): assign, status, edit, notes,
 * risk flags, merge. Every handler requires JWT auth + a permission.
 *
 * Read is ORDER_VIEW_ALL; every write has its own permission
 * (ORDER_CONFIRM / ORDER_CANCEL / ORDER_ASSIGN / ORDER_NOTE_WRITE /
 * ORDER_RISK_WRITE / ORDER_MERGE / SHIPMENT_CREATE). Two routes also check
 * a second permission when the request turns destructive: a CANCEL decision
 * or a DENIED status needs ORDER_CANCEL on top of ORDER_CONFIRM.
 */
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly verificationService: OrderVerificationService,
    private readonly logisticsEvents: LogisticsEventService,
    private readonly returns: ReturnAcceptanceService,
    private readonly permissions: PermissionsService,
    @Optional() private readonly jtCost?: JtCostService,
  ) {}

  @Get()
  @Permissions('ORDER_VIEW_ALL')
  async list(
    @Query(new ZodValidationPipe(orderQuerySchema)) query: OrderQuery,
    @CurrentUser() user: { userId: string },
  ) {
    const [includeCost, confirmor] = await Promise.all([
      this.permissions.has(user.userId, 'REPORT_PROFIT_VIEW'),
      this.permissions.hasRole(user.userId, RoleCode.CONFIRMOR),
    ]);
    return this.ordersService.list(
      query,
      user.userId,
      includeCost,
      confirmor ? user.userId : undefined,
    );
  }

  @Get('assignees')
  @Permissions('ORDER_VIEW_ALL')
  assignees() {
    return this.ordersService.assignees();
  }

  @Get('optimizers')
  @Permissions('ORDER_VIEW_ALL')
  optimizers() {
    return this.ordersService.optimizerOptions();
  }

  @Get('counts')
  @Permissions('ORDER_VIEW_ALL')
  counts(
    @Query(new ZodValidationPipe(orderQuerySchema)) query: OrderQuery,
    @CurrentUser() user: { userId: string },
  ) {
    return this.permissions
      .hasRole(user.userId, RoleCode.CONFIRMOR)
      .then((confirmor) =>
        this.ordersService.counts(
          query,
          user.userId,
          confirmor ? user.userId : undefined,
        ),
      );
  }

  @Get('sku-search')
  @Permissions('ORDER_VIEW_ALL')
  skuSearch(@Query('q') q: string) {
    return this.ordersService.skuSearch(q ?? '');
  }

  @Get('checkout-drafts/:id/risk')
  @Permissions('ORDER_VIEW_ALL')
  draftRisk(@Param('id') id: string, @Query('phone') phone?: string) {
    return this.ordersService.checkoutDraftRisk(id, phone);
  }

  @Post('checkout-drafts/:id/convert')
  @Permissions('ORDER_VIEW_ALL', 'ORDER_CONFIRM')
  convertDraft(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(convertCheckoutDraftSchema)) body: ConvertCheckoutDraftInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.convertDraftToOrder(id, user.userId, body);
  }

  @Post('bulk')
  @Permissions('ORDER_VIEW_ALL')
  async bulk(
    @Body(new ZodValidationPipe(bulkOrdersSchema)) body: BulkOrdersInput,
    @CurrentUser() user: { userId: string },
  ) {
    const permission = body.action === 'assign' ? 'ORDER_ASSIGN'
      : body.action === 'cancel' ? 'ORDER_CANCEL'
        : body.action === 'delete' ? 'ORDER_DELETE'
          : 'ORDER_CONFIRM';
    if (!(await this.permissions.has(user.userId, permission))) throw new ForbiddenException(`Missing permission: ${permission}`);
    if (body.action === 'status' && body.status === 'DENIED' && !(await this.permissions.has(user.userId, 'ORDER_CANCEL'))) {
      throw new ForbiddenException('Missing permission: ORDER_CANCEL');
    }
    return this.ordersService.bulkOrders(body, user.userId);
  }

  /** Manual order entry (phone orders): reuses the storefront checkout logic. */
  @Post()
  @Permissions('ORDER_CONFIRM')
  async create(
    @Body(new ZodValidationPipe(adminCheckoutSchema)) body: AdminCheckoutInput,
    @CurrentUser() user: { userId: string },
    @Req() request: Request,
  ) {
    if (body.checkoutDraftId) {
      // A stale client can still submit the older "create from draft" shape.
      // Route it through the workbench conversion (risk gate, CONFIRMED order),
      // never through the ordinary unconfirmed checkout path.
      if (!(await this.permissions.has(user.userId, 'ORDER_VIEW_ALL'))) {
        throw new ForbiddenException('Missing permission: ORDER_VIEW_ALL');
      }
      return this.ordersService.convertDraftToOrder(body.checkoutDraftId, user.userId, {
        customer: body.customer,
        preferredDeliveryDate: body.preferredDeliveryDate,
        customerNote: body.customerNote,
      });
    }
    // Admin-entered orders are recognized by `isAdminSource` and are never
    // sent to Meta as ad conversions.
    return this.ordersService.checkout(body, checkoutRequestMeta(request));
  }

  /**
   * Every order of one phone number with the numbers the workbench needs to
   * judge the customer - how often they sign, what is on the way and what
   * was cancelled. It sits here (and not under admin/customers) because that
   * controller already owns a ":id" route that would swallow the name.
   */
  @Get('customer-history')
  @Permissions('ORDER_VIEW_ALL')
  customerOrderHistory(@Query('phone') phone: string) {
    return this.ordersService.customerOrderHistory(phone);
  }

  @Get(':id')
  @Permissions('ORDER_VIEW_ALL')
  async get(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
  ) {
    const includeCost = await this.permissions.has(user.userId, 'REPORT_PROFIT_VIEW');
    return this.ordersService.get(id, includeCost);
  }

  @Post(':id/confirm')
  @Permissions('ORDER_CONFIRM')
  async confirm(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
    @Body(new ZodValidationPipe(confirmDecisionSchema)) body?: ConfirmDecisionInput,
  ) {
    // A cancellation decision releases the same reservations as the cancel route.
    if (body?.decision === 'CANCEL') {
      if (!(await this.permissions.has(user.userId, 'ORDER_CANCEL'))) {
        throw new ForbiddenException('裁决「取消订单」需要 ORDER_CANCEL 权限');
      }
      if (!body.reasonCode) {
        throw new BadRequestException('选择取消原因后才能取消订单');
      }
    }
    return this.ordersService.confirm(id, user.userId, body);
  }

  /**
   * Cost spec §8.7: a recheck appends a fresh MANUAL_RECHECK snapshot and
   * re-quotes through the normal worker. It never edits customer shipping or
   * order totals, and prior snapshots stay as evidence.
   */
  @Post(':id/shipping-cost/recheck')
  @Permissions('ORDER_CONFIRM')
  async recheckShippingCost(
    @Param('id') id: string,
    @CurrentUser() user: { userId: string },
  ) {
    if (!this.jtCost) {
      throw new ServiceUnavailableException('J&T cost is not configured');
    }
    const row = await this.jtCost.recheck(id, user.userId);
    // The cost switch is off (or the profile is DISABLED): no row was queued.
    if (!row) {
      throw new ServiceUnavailableException('J&T cost is not configured');
    }
    // ORDER_CONFIRM allows triggering a quote, not reading profit data. A
    // cooldown hit may return a completed row, so always project a receipt.
    return {
      estimateId: row?.id ?? null,
      phase: row?.phase ?? null,
      status: row?.status ?? null,
      queuedAt: row?.createdAt ?? null,
    };
  }

  @Post(':id/cancel')
  @Permissions('ORDER_CANCEL')
  cancel(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelOrderSchema)) body: CancelOrderInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.cancel(id, user.userId, body);
  }

  @Post(':id/assign')
  @Permissions('ORDER_ASSIGN')
  assign(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(assignOrderSchema)) body: AssignOrderInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.assign(id, body.assignedToId, user.userId);
  }

  @Post(':id/status')
  @Permissions('ORDER_CONFIRM')
  async updateStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateOrderStatusSchema)) body: UpdateOrderStatusInput,
    @CurrentUser() user: { userId: string },
  ) {
    // A denial releases the stock reservation, so it is a cancellation in
    // everything but the name and needs the cancel permission on top.
    if (body.status === 'DENIED' && !(await this.permissions.has(user.userId, 'ORDER_CANCEL'))) {
      throw new ForbiddenException('拒绝订单需要 ORDER_CANCEL 权限');
    }
    return this.ordersService.updateStatus(id, body.status, body.comment, user.userId);
  }

  @Patch(':id')
  @Permissions('ORDER_CONFIRM')
  async edit(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(editOrderSchema)) body: EditOrderInput,
    @CurrentUser() user: { userId: string },
  ) {
    const updated = await this.ordersService.edit(id, body, user.userId);
    // A material change (address, items, quantity) invalidates the
    // verification results that depended on it; they have to be verified
    // again before the order can be confirmed.
    if (body.shippingAddress || body.items) {
      const reason = body.items
        ? '订单商品或数量已修改'
        : '收货地址已修改';
      await this.verificationService.invalidateForChange(id, user.userId, reason);
    }
    return updated;
  }

  @Post(':id/notes')
  @Permissions('ORDER_NOTE_WRITE')
  addNote(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addOrderNoteSchema)) body: AddOrderNoteInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.addNote(id, body.content, body.noteType, user.userId);
  }

  @Post(':id/risk-flags')
  @Permissions('ORDER_RISK_WRITE')
  addRiskFlag(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addRiskFlagSchema)) body: AddRiskFlagInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.addRiskFlag(id, body.flagType, body.reason, user.userId);
  }

  @Patch('risk-flags/:flagId/resolve')
  @Permissions('ORDER_RISK_WRITE')
  resolveRiskFlag(
    @Param('flagId') flagId: string,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.resolveRiskFlag(flagId, user.userId);
  }

  @Post('merge')
  @Permissions('ORDER_MERGE')
  merge(
    @Body(new ZodValidationPipe(mergeOrdersSchema)) body: MergeOrdersInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.merge(body, user.userId);
  }

  /** §22.3 ship — partial shipments allowed, gates in the service. */
  @Post(':id/ship')
  @Permissions('SHIPMENT_CREATE')
  ship(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(shipOrderSchema)) body: ShipOrderInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.ship(id, body, user.userId);
  }

  /**
   * §64-66 record one carrier event. Webhooks and manual entry share this
   * path; a repeated external event id returns the stored event unchanged.
   */
  @Post(':id/shipments/:shipmentId/events')
  @Permissions('SHIPMENT_CREATE')
  recordLogisticsEvent(
    @Param('id') id: string,
    @Param('shipmentId') shipmentId: string,
    @Body(new ZodValidationPipe(logisticsEventSchema)) body: LogisticsEventInput,
  ) {
    return this.logisticsEvents.record(id, shipmentId, body);
  }

  /** §85 RTO acceptance: good units return to sellable stock, damaged stay recorded. */
  @Get(':id/returns')
  @Permissions('ORDER_VIEW_ALL')
  listReturns(@Param('id') id: string) {
    return this.returns.list(id);
  }

  @Post(':id/returns')
  @Permissions('ORDER_HANDOVER')
  acceptReturn(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(acceptReturnSchema)) body: AcceptReturnInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.returns.accept(id, user.userId, body);
  }

  /** §69 sign a shipment; the order becomes SIGNED once all boxes are signed. */
  @Post(':id/shipments/:shipmentId/sign')
  @Permissions('SHIPMENT_CREATE')
  sign(
    @Param('id') id: string,
    @Param('shipmentId') shipmentId: string,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.sign(id, shipmentId, user.userId);
  }

  /** Manual COD collection/settlement reconciliation. */
  @Patch(':id/cod-status')
  @Permissions('ORDER_CONFIRM')
  recordCodStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(codStatusSchema)) body: CodStatusInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.recordCodStatus(id, body, user.userId);
  }

  /** Records (or clears) what the carrier actually charged for one parcel. */
  @Patch(':id/shipments/:shipmentId/shipping-cost')
  @Permissions('SHIPMENT_CREATE')
  setShippingCost(
    @Param('id') id: string,
    @Param('shipmentId') shipmentId: string,
    @Body(new ZodValidationPipe(setShipmentCostSchema)) body: SetShipmentCostInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.setShipmentCost(id, shipmentId, body.shippingCost, user.userId);
  }
}

/** Customer notes endpoint lives on its own controller to keep the routes clear. */
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('admin/customers')
export class AdminCustomersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post(':id/notes')
  @Permissions('ORDER_NOTE_WRITE')
  addCustomerNote(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addCustomerNoteSchema)) body: AddCustomerNoteInput,
    @CurrentUser() user: { userId: string },
  ) {
    return this.ordersService.addCustomerNote(id, body.note, body.orderId ?? null, user.userId);
  }
}
