/**
 * J&T Cargo service-area coverage, built from the carrier's published
 * coverage table ("Updated Coverage Areas_JTC", embedded in
 * jt-coverage-areas.ts). The table is the carrier's current destination
 * list: a province/city/barangay missing from it is outside the current
 * service area.
 *
 * Checkout stores PSGC names; the carrier dictionary uses its own spelling
 * (`NORTH-COTABATO-PRESIDENT-ROXAS`, `GEN.-MARIANO-ALVAREZ`, `AMAI-MANABILANG`,
 * `METRO MANILA` districts, ...). The alias tables below let a PSGC address
 * match its carrier entry without a hand-maintained mapping per barangay.
 */

import type { JtCoverageAreaTable } from './jt-coverage-areas.js';

export type JtServiceAreaStatus = 'IN_AREA' | 'OUT_OF_AREA' | 'UNKNOWN';

export interface JtAddressDictionaryRow {
  provinceName?: string | null;
  cityName?: string | null;
  areaName?: string | null;
}

export function coverageTableToServiceAreaRows(
  table: JtCoverageAreaTable,
): JtAddressDictionaryRow[] {
  const rows: JtAddressDictionaryRow[] = [];
  for (const [provinceName, cities] of Object.entries(table)) {
    for (const [cityName, areas] of Object.entries(cities)) {
      if (areas.length === 0) {
        rows.push({ provinceName, cityName });
      } else {
        for (const areaName of areas) {
          rows.push({ provinceName, cityName, areaName });
        }
      }
    }
  }
  return rows;
}

export interface JtServiceAreaDictionary {
  /** Normalized province (or alias) → normalized city alias → accepted area keys. */
  provinces: Map<string, Map<string, Set<string>>>;
  counts: { provinces: number; cities: number; areas: number };
}

export interface JtServiceAreaAddress {
  province?: string | null;
  city?: string | null;
  barangay?: string | null;
}

const CITY_PREFIX_STRIP = [
  'SCIENCE CITY OF ',
  'ISLAND GARDEN CITY OF ',
  'CITY OF ',
];

/** PSGC province names that differ from the carrier's dictionary. */
const PROVINCE_ALIASES: Record<string, string[]> = {
  'WESTERN SAMAR': ['SAMAR WESTERN SAMAR', 'SAMAR'],
  'DAVAO DE ORO': ['COMPOSTELA VALLEY'],
  'COTABATO': ['NORTH COTABATO'],
  'MAGUINDANAO': ['MAGUINDANAO DEL SUR', 'MAGUINDANAO DEL NORTE'],
};

/**
 * Cities that sit in a different province in the carrier dictionary than in
 * PSGC (Cotabato City is independent in PSGC but filed under Cotabato).
 */
const CITY_PROVINCE_OVERRIDES: Record<string, string> = {
  'COTABATO CITY': 'COTABATO',
};

/**
 * Carrier city spellings that cannot be derived mechanically from the PSGC
 * name. Keys are normalized carrier city names.
 */
const DICTIONARY_CITY_ALIASES: Record<string, string[]> = {
  LAGANGILAN: ['LAGANGILANG'],
  POZORRUBIO: ['POZZORUBIO'],
  'OZAMIS CITY': ['OZAMIZ', 'OZAMIZ CITY'],
  'PANA ON': ['PANAON'],
  'GEN S K PENDATUN': ['GENERAL SALIPADA K PENDATUN'],
  'AMAI MANABILANG': ['AMAI MANIBALANG', 'BUMBARAN'],
  PAGAGAWAN: ['DATU MONTAWAL'],
};

const WORD_VARIANTS: Array<[string, string]> = [
  [' GEN ', ' GENERAL '],
  [' GENERAL ', ' GEN '],
  [' PRES ', ' PRESIDENT '],
  [' PRESIDENT ', ' PRES '],
  [' SEN ', ' SENATOR '],
  [' SENATOR ', ' SEN '],
];

export function normalizeJtAreaName(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/['’`]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

function compact(value: string): string {
  return value.replace(/ /g, '');
}

function addAlias(set: Set<string>, value: string): void {
  const normalized = normalizeJtAreaName(value);
  if (!normalized || normalized === 'CITY') return;
  set.add(normalized);
  set.add(compact(normalized));
}

function dictionaryCityAliases(
  provinceNorm: string,
  rawCity: string,
  extraProvinceNames: string[],
): string[] {
  const aliases = new Set<string>();
  const city = normalizeJtAreaName(rawCity);
  if (!city) return [];
  const bases = new Set<string>([city]);
  if (city.endsWith(' CITY')) bases.add(city.slice(0, -5).trim());
  for (const base of [...bases]) {
    for (const prefix of CITY_PREFIX_STRIP) {
      if (base.startsWith(prefix)) bases.add(base.slice(prefix.length).trim());
    }
  }
  const provinceNames = [provinceNorm, ...extraProvinceNames];
  for (const base of bases) {
    addAlias(aliases, base);
    for (const provinceName of provinceNames) {
      if (base.startsWith(`${provinceName} `)) {
        const stripped = base.slice(provinceName.length + 1).trim();
        addAlias(aliases, stripped);
        addAlias(aliases, `${stripped} CITY`);
      }
      if (base.endsWith(` ${provinceName}`)) {
        addAlias(aliases, base.slice(0, -(provinceName.length + 1)).trim());
      }
    }
  }
  for (const alias of [...aliases]) {
    const padded = ` ${alias} `;
    for (const [from, to] of WORD_VARIANTS) {
      if (padded.includes(from)) addAlias(aliases, padded.split(from).join(to));
    }
  }
  for (const extra of DICTIONARY_CITY_ALIASES[city] ?? []) {
    addAlias(aliases, extra);
  }
  return [...aliases];
}

function addArea(areas: Set<string>, rawArea: string | null | undefined): void {
  const normalized = normalizeJtAreaName(rawArea);
  if (!normalized) return;
  areas.add(normalized);
  areas.add(compact(normalized));
}

function inputCityCandidates(value: string): string[] {
  const candidates = new Set<string>();
  const add = (candidate: string) => {
    const normalized = normalizeJtAreaName(candidate);
    if (!normalized) return;
    candidates.add(normalized);
    candidates.add(compact(normalized));
  };
  add(value);
  const withParens = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(value);
  if (withParens) {
    add(withParens[1]);
    add(withParens[2]);
  }
  const full = normalizeJtAreaName(value);
  if (full.endsWith(' CITY')) add(full.slice(0, -5));
  for (const prefix of CITY_PREFIX_STRIP) {
    if (full.startsWith(prefix)) add(full.slice(prefix.length));
  }
  return [...candidates];
}

export function buildJtServiceAreaDictionary(
  rows: JtAddressDictionaryRow[],
): JtServiceAreaDictionary {
  const provinces = new Map<string, Map<string, Set<string>>>();
  const provinceKeys = new Set<string>();
  const cityKeys = new Set<string>();
  const areaKeys = new Set<string>();

  for (const row of rows ?? []) {
    const provinceNorm = normalizeJtAreaName(row?.provinceName);
    if (!provinceNorm) continue;
    provinceKeys.add(provinceNorm);
    const rawCity = String(row?.cityName ?? '').trim();
    if (!rawCity) continue;
    const cityNorm = normalizeJtAreaName(rawCity);
    if (!cityNorm) continue;
    const cityKey = `${provinceNorm}\u0000${cityNorm}`;
    cityKeys.add(cityKey);
    const rawArea = String(row?.areaName ?? '').trim();
    if (rawArea) areaKeys.add(`${cityKey}\u0000${normalizeJtAreaName(rawArea)}`);

    const extraProvinceNames = PROVINCE_ALIASES[provinceNorm] ?? [];
    const aliases = dictionaryCityAliases(provinceNorm, rawCity, extraProvinceNames);
    let cities = provinces.get(provinceNorm);
    if (!cities) {
      cities = new Map<string, Set<string>>();
      provinces.set(provinceNorm, cities);
    }
    for (const alias of aliases) {
      let target = cities.get(alias);
      if (!target) {
        target = new Set<string>();
        cities.set(alias, target);
      }
      addArea(target, rawArea);
    }
  }

  for (const [provinceNorm, cities] of provinces) {
    for (const name of PROVINCE_ALIASES[provinceNorm] ?? []) {
      provinces.set(normalizeJtAreaName(name), cities);
    }
  }

  // PSGC lists the City of Manila as one city while the carrier files its
  // districts separately; accept any Metro Manila district area for Manila.
  const metroManila = provinces.get('METRO MANILA');
  if (metroManila) {
    const union = new Set<string>();
    for (const areas of metroManila.values()) {
      for (const area of areas) union.add(area);
    }
    metroManila.set('MANILA', union);
  }

  return {
    provinces,
    counts: {
      provinces: provinceKeys.size,
      cities: cityKeys.size,
      areas: areaKeys.size,
    },
  };
}

export function classifyJtServiceArea(
  dictionary: JtServiceAreaDictionary | null | undefined,
  address: JtServiceAreaAddress | null | undefined,
): JtServiceAreaStatus {
  if (!dictionary) return 'UNKNOWN';
  const provinceNorm = normalizeJtAreaName(address?.province);
  const cityRaw = String(address?.city ?? '').trim();
  if (!provinceNorm || !cityRaw) return 'UNKNOWN';

  const cityNorm = normalizeJtAreaName(cityRaw);
  const override = CITY_PROVINCE_OVERRIDES[cityNorm];
  const cities = dictionary.provinces.get(override ?? provinceNorm);
  if (!cities) return 'OUT_OF_AREA';

  let areas: Set<string> | null = null;
  for (const candidate of inputCityCandidates(cityRaw)) {
    const match = cities.get(candidate);
    if (match) {
      areas = match;
      break;
    }
  }
  if (!areas) return 'OUT_OF_AREA';

  const barangayRaw = String(address?.barangay ?? '').trim();
  if (!barangayRaw) return 'IN_AREA';
  if (areas.size === 0) return 'IN_AREA';
  const barangayNorm = normalizeJtAreaName(barangayRaw);
  if (!barangayNorm) return 'IN_AREA';
  return areas.has(barangayNorm) || areas.has(compact(barangayNorm))
    ? 'IN_AREA'
    : 'OUT_OF_AREA';
}
