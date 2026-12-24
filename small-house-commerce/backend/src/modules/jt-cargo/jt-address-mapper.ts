import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JT_COVERAGE_AREAS } from './jt-coverage-areas.js';

const clean = (value: string | null | undefined) =>
  (value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

/**
 * Normalize province/city names for J&T dictionary matching: strip diacritics
 * (NFKD plus combining marks), turn punctuation other than hyphen/space into
 * spaces, collapse whitespace, and uppercase.
 */
const normalize = (value: string | null | undefined) =>
  (value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}\- ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

// Longest first so "CITY OF THE X" is not mistaken for "CITY OF THE".
const CITY_OF_PREFIXES = ['CITY OF THE ', 'CITY OF '];

export function psgcKey(
  province: string,
  city: string,
  barangay: string | null | undefined,
): string {
  return createHash('sha256')
    .update([clean(province), clean(city), clean(barangay)].join('|'))
    .digest('hex');
}

function hyphenated(value: string | null | undefined): string {
  const normalized = normalize(value);
  for (const prefix of CITY_OF_PREFIXES) {
    if (normalized.startsWith(prefix)) {
      const rest = normalized.slice(prefix.length).replace(/\s+/g, '-');
      return rest.endsWith('-CITY') ? rest : `${rest}-CITY`;
    }
  }
  return normalized.replace(/\s+/g, '-');
}

export function addressCandidates(
  province: string,
  city: string,
  barangay: string | null | undefined,
) {
  const area = clean(barangay);
  const candidates = [
    { province: normalize(province), city: normalize(city), area },
    { province: hyphenated(province), city: hyphenated(city), area },
  ];
  const seen = new Set<string>();
  return candidates.filter(({ province: p, city: c, area: a }) => {
    const key = `${p}|${c}|${a}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function carrierAddress(
  province: string,
  city: string,
  area: string | null | undefined,
) {
  const candidates = addressCandidates(province, city, area);
  const fallback = candidates[1] ?? candidates[0] ?? { province: '', city: '', area: '' };
  const canonical = (value: string | null | undefined) =>
    normalize(value).replace(/[^A-Z0-9]+/g, ' ').trim();
  const withoutCity = (value: string) =>
    value.endsWith(' CITY') ? value.slice(0, -5).trim() : value;
  const compactKey = (value: string) => value.replace(/ /g, '');

  const provinceKey = Object.keys(JT_COVERAGE_AREAS).find(
    (key) => canonical(key) === canonical(province),
  );
  if (!provinceKey) return fallback;
  const cities = JT_COVERAGE_AREAS[provinceKey];

  const cityKeys = Object.keys(cities);
  const cityForms = new Set([
    canonical(city),
    canonical(hyphenated(city)),
  ]);
  let cityKey = cityKeys.find((key) => cityForms.has(canonical(key)));
  if (!cityKey) {
    const relaxed = new Set([...cityForms].map(withoutCity));
    const matches = cityKeys.filter((key) => relaxed.has(withoutCity(canonical(key))));
    if (matches.length === 1) cityKey = matches[0];
  }
  if (!cityKey) return fallback;

  const areaKeys = cities[cityKey] ?? [];
  const areaCanonical = canonical(area);
  const areaMatch = areaCanonical
    ? areaKeys.find((key) => canonical(key) === areaCanonical) ??
      areaKeys.find((key) => compactKey(canonical(key)) === compactKey(areaCanonical))
    : null;
  return {
    province: provinceKey,
    city: cityKey,
    area: areaMatch ?? fallback.area,
  };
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
