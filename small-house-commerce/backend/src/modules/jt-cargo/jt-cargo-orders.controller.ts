import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Permissions } from '../auth/permissions.decorator.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { JtCargoOrdersService } from './jt-cargo-orders.service.js';

const listQuerySchema = z.object({
  query: z.string().trim().max(80).optional(),
  startDate: z.string().max(10).optional(),
  endDate: z.string().max(10).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(50).optional(),
});

const traceQuerySchema = z.object({
  billCode: z.string().trim().min(1).max(60),
});

@Controller('admin/jt-cargo/orders')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Permissions('ORDER_VIEW_ALL')
export class JtCargoOrdersController {
  constructor(private readonly orders: JtCargoOrdersService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @Query(new ZodValidationPipe(listQuerySchema))
    query: z.infer<typeof listQuerySchema>,
  ) {
    const trimmed = query.query?.trim();
    return this.orders.list(
      trimmed ? { ...query, query: trimmed } : { ...query, query: undefined },
    );
  }

  @Get('trace')
  @Header('Cache-Control', 'private, no-store')
  trace(
    @Query(new ZodValidationPipe(traceQuerySchema))
    query: z.infer<typeof traceQuerySchema>,
  ) {
    return this.orders.trace(query.billCode.trim());
  }
}
