import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';

const clean = (value: string | null | undefined) =>
  (value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

export function psgcKey(
  province: string,
  city: string,
  barangay: string | null | undefined,
): string {
  return createHash('sha256')
    .update([clean(province), clean(city), clean(barangay)].join('|'))
    .digest('hex');
}

function hyphenated(value: string): string {
  return clean(value).replace(/\s+/g, '-');
}

export function addressCandidates(
  province: string,
  city: string,
  barangay: string | null | undefined,
) {
  return [
    { province: clean(province), city: clean(city), area: clean(barangay) },
    { province: hyphenated(province), city: hyphenated(city), area: clean(barangay) },
  ];
}

@Injectable()
export class JtAddressMapper {
  constructor(private readonly prisma: PrismaService) {}

  async candidatesFor(province: string, city: string, barangay: string | null | undefined) {
    const mapping = await this.prisma.jtAddressMapping.findUnique({
      where: { psgcKey: psgcKey(province, city, barangay) },
    });
    if (mapping && mapping.status !== 'DISABLED') {
      return {
        mapping,
        candidates: [{
          province: mapping.jtProvince,
          city: mapping.jtCity,
          area: mapping.jtArea,
        }],
      };
    }
    return { mapping: null, candidates: addressCandidates(province, city, barangay) };
  }
}
