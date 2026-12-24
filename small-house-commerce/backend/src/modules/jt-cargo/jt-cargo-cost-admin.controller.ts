import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Permissions } from '../auth/permissions.decorator.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { psgcKey } from './jt-address-mapper.js';

const optionalText = (max: number) => z.string().trim().min(1).max(max).optional();

/**
 * Warehouse quoting profile. Only the non-secret routing/contract choices the
 * worker needs are writable; `credentialKey` and every account secret stay
 * server-side and are rejected by `.strict()`. An ACTIVE profile must carry the
 * complete J&T request shape — an incomplete profile may be saved as
 * UNCONFIGURED/DISABLED but never enabled.
 */
export const warehouseProfileSchema = z
  .object({
    status: z.enum(['ACTIVE', 'UNCONFIGURED', 'DISABLED']),
    currency: z.literal('PHP').optional(),
    paymentType: z.number().int().optional(),
    expressType: optionalText(64),
    deliveryType: optionalText(64),
    goodsType: optionalText(64),
    sendProvince: optionalText(255),
    sendCity: optionalText(255),
    sendArea: optionalText(255),
    senderName: optionalText(100),
    senderPhone: optionalText(50),
    senderAddress: optionalText(300),
    senderPostalCode: optionalText(20),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.status !== 'ACTIVE') return;
    const required = [
      'paymentType',
      'expressType',
      'deliveryType',
      'goodsType',
      'sendProvince',
      'sendCity',
      'sendArea',
    ] as const;
    for (const field of required) {
      if (value[field] === undefined) {
        context.addIssue({
          code: 'custom',
          path: [field],
          message: `${field} is required to activate a warehouse profile.`,
        });
      }
    }
  });

export type WarehouseProfileInput = z.infer<typeof warehouseProfileSchema>;

/**
 * Explicit PSGC → J&T mapping. `psgcKey` is always derived server-side from the
 * normalized names; accepting it from the client would let a caller write a
 * mapping the worker can never match. An area is required whenever the source
 * address carries a barangay, because J&T prices the barangay itself.
 */
export const addressMappingSchema = z
  .object({
    psgcProvince: z.string().trim().min(1).max(255),
    psgcCity: z.string().trim().min(1).max(255),
    psgcBarangay: z.string().trim().max(255).nullish(),
    jtProvince: z.string().trim().min(1).max(255),
    jtCity: z.string().trim().min(1).max(255),
    jtArea: z.string().trim().max(255),
    status: z.enum(['AUTO_VERIFIED', 'MANUAL_VERIFIED', 'DISABLED']),
  })
  .strict()
  .superRefine((value, context) => {
    if ((value.psgcBarangay ?? '').trim() && !value.jtArea.trim()) {
      context.addIssue({
        code: 'custom',
        path: ['jtArea'],
        message: 'jtArea is required when psgcBarangay is present.',
      });
    }
  });

export type AddressMappingInput = z.infer<typeof addressMappingSchema>;

type WarehouseProfileRow = {
  id: string;
  warehouseId: string;
  status: string;
  currency: string;
  paymentType: number | null;
  expressType: string | null;
  deliveryType: string | null;
  goodsType: string | null;
  sendProvince: string | null;
  sendCity: string | null;
  sendArea: string | null;
  senderName: string | null;
  senderPhone: string | null;
  senderAddress: string | null;
  senderPostalCode: string | null;
  createdAt: Date;
  updatedAt: Date;
  warehouse: { name: string };
};

/**
 * Projection to an API row. Listing every field explicitly is what guarantees
 * `credentialKey` can never leak, even if the Prisma query later widens.
 */
function profileView(row: WarehouseProfileRow) {
  return {
    id: row.id,
    warehouseId: row.warehouseId,
    warehouseName: row.warehouse.name,
    status: row.status,
    currency: row.currency,
    paymentType: row.paymentType,
    expressType: row.expressType,
    deliveryType: row.deliveryType,
    goodsType: row.goodsType,
    sendProvince: row.sendProvince,
    sendCity: row.sendCity,
    sendArea: row.sendArea,
    senderName: row.senderName,
    senderPhone: row.senderPhone,
    senderAddress: row.senderAddress,
    senderPostalCode: row.senderPostalCode,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Warehouse profile and PSGC address-mapping maintenance (cost spec §8.4/§8.7,
 * §12). Secrets are never readable or writable here; only a `credentialKey`
 * name is stored server-side, and this API does not touch it. Profile upserts
 * only write the profile row, so existing cost snapshots are preserved.
 */
@Controller('admin/jt-cargo')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Permissions('SYSTEM_SETTINGS_EDIT')
export class JtCargoCostAdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('warehouse-profiles')
  async listProfiles() {
    const rows = await this.prisma.jtWarehouseProfile.findMany({
      orderBy: { updatedAt: 'desc' },
      include: { warehouse: { select: { name: true } } },
    });
    return rows.map(profileView);
  }

  @Put('warehouse-profiles/:warehouseId')
  async upsertProfile(
    @Param('warehouseId') warehouseId: string,
    @Body(new ZodValidationPipe(warehouseProfileSchema))
    body: WarehouseProfileInput,
  ) {
    const data = {
      status: body.status,
      currency: body.currency ?? 'PHP',
      paymentType: body.paymentType ?? null,
      expressType: body.expressType ?? null,
      deliveryType: body.deliveryType ?? null,
      goodsType: body.goodsType ?? null,
      sendProvince: body.sendProvince ?? null,
      sendCity: body.sendCity ?? null,
      sendArea: body.sendArea ?? null,
      senderName: body.senderName ?? null,
      senderPhone: body.senderPhone ?? null,
      senderAddress: body.senderAddress ?? null,
      senderPostalCode: body.senderPostalCode ?? null,
    };
    // Upsert only the profile columns: cost estimates reference this row and
    // must survive a configuration change untouched.
    const row = await this.prisma.jtWarehouseProfile.upsert({
      where: { warehouseId },
      create: { warehouseId, ...data },
      update: data,
      include: { warehouse: { select: { name: true } } },
    });
    return profileView(row);
  }

  @Get('address-mappings')
  listMappings() {
    return this.prisma.jtAddressMapping.findMany({
      orderBy: { updatedAt: 'desc' },
    });
  }

  @Post('address-mappings')
  createMapping(
    @Body(new ZodValidationPipe(addressMappingSchema)) body: AddressMappingInput,
  ) {
    return this.prisma.jtAddressMapping.create({ data: this.mappingData(body) });
  }

  @Put('address-mappings/:id')
  async updateMapping(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addressMappingSchema)) body: AddressMappingInput,
  ) {
    const existing = await this.prisma.jtAddressMapping.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Address mapping not found');
    return this.prisma.jtAddressMapping.update({
      where: { id },
      data: this.mappingData(body),
    });
  }

  private mappingData(body: AddressMappingInput) {
    const psgcBarangay = body.psgcBarangay?.trim() || null;
    return {
      psgcKey: psgcKey(body.psgcProvince, body.psgcCity, psgcBarangay),
      psgcProvince: body.psgcProvince,
      psgcCity: body.psgcCity,
      psgcBarangay,
      jtProvince: body.jtProvince,
      jtCity: body.jtCity,
      jtArea: body.jtArea,
      status: body.status,
      verifiedAt: body.status === 'DISABLED' ? null : new Date(),
    };
  }
}
