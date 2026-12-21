import { describe, expect, it } from 'vitest';
import {
  buildJtServiceAreaDictionary,
  classifyJtServiceArea,
  normalizeJtAreaName,
  type JtAddressDictionaryRow,
} from './jt-service-area.js';

function row(
  provinceName: string,
  cityName?: string,
  areaName?: string,
): JtAddressDictionaryRow {
  return { provinceName, cityName, areaName };
}

const dictionary = buildJtServiceAreaDictionary([
  row('BULACAN'),
  row('BULACAN', 'BALAGTAS', 'BOROL 1ST'),
  row('BULACAN', 'GUIGUINTO', 'DAUNGAN'),
  row('METRO-MANILA', 'QUEZON-CITY', 'KAMUNING'),
  row('METRO-MANILA', 'MALATE', 'BARANGAY 700'),
  row('CAVITE', 'CAVITE-CITY', 'CARIDAD'),
  row('CAVITE', 'GEN.-MARIANO-ALVAREZ', 'POBLACION 1'),
  row('COTABATO', 'NORTH-COTABATO-PRESIDENT-ROXAS', 'POBLACION'),
  row('COTABATO', 'COTABATO-CITY', 'BAGUA'),
  row('WESTERN-SAMAR', 'CALBAYOG-CITY', 'POBLACION 1'),
  row('MAGUINDANAO', 'AMAI-MANABILANG', 'POBLACION'),
  row('MAGUINDANAO', 'PAGAGAWAN', 'POBLACION'),
  row('MAGUINDANAO', 'GEN.-S.-K.-PENDATUN', 'POBLACION'),
  row('LANAO-DEL-SUR', 'BACOLOD-KALAWI', 'POBLACION'),
  row('LANAO-DEL-SUR', 'PANA-ON', 'POBLACION'),
  row('PALAWAN', 'BROOKES-POINT', 'POBLACION'),
  row('SOUTH-COTABATO', 'TBOLI', 'POBLACION'),
]);

describe('normalizeJtAreaName', () => {
  it('strips accents and punctuation consistently on both sides', () => {
    expect(normalizeJtAreaName('  Muñoz (Science City)  ')).toBe('MUNOZ SCIENCE CITY');
    expect(normalizeJtAreaName("Brooke's Point")).toBe('BROOKES POINT');
    expect(normalizeJtAreaName('T’boli')).toBe('TBOLI');
  });
});

describe('buildJtServiceAreaDictionary', () => {
  it('counts the carrier rows and ignores province-only nodes as cities', () => {
    expect(dictionary.counts).toEqual({ provinces: 9, cities: 16, areas: 16 });
    expect(classifyJtServiceArea(dictionary, { province: 'Bulacan', city: 'Balagtas' })).toBe('IN_AREA');
  });
});

describe('classifyJtServiceArea', () => {
  it('matches exact carrier names and PSGC spelling variants', () => {
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Bulacan',
        city: 'Balagtas',
        barangay: 'Borol 1st',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Metro Manila',
        city: 'Quezon City',
        barangay: 'Kamuning',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Metro Manila',
        city: 'Quezon',
        barangay: 'Kamuning',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Cavite',
        city: 'Cavite',
        barangay: 'Caridad',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Cavite',
        city: 'General Mariano Alvarez',
        barangay: 'Poblacion 1',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'North Cotabato',
        city: 'President Roxas',
        barangay: 'Poblacion',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Samar (Western Samar)',
        city: 'Calbayog',
        barangay: 'Poblacion 1',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Maguindanao del Sur',
        city: 'Bumbaran (Amai Manibalang)',
        barangay: 'Poblacion',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Maguindanao del Sur',
        city: 'Datu Montawal',
        barangay: 'Poblacion',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Maguindanao del Sur',
        city: 'General Salipada K. Pendatun',
        barangay: 'Poblacion',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Lanao Del Sur',
        city: 'Bacolod-Kalawi (Bacolod-Grande)',
        barangay: 'Poblacion',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Lanao Del Sur',
        city: 'Panaon',
        barangay: 'Poblacion',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Palawan',
        city: "Brooke's Point",
        barangay: 'Poblacion',
      }),
    ).toBe('IN_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'South Cotabato',
        city: "T'boli",
        barangay: 'Poblacion',
      }),
    ).toBe('IN_AREA');
  });

  it('files Cotabato City under Cotabato regardless of the PSGC province', () => {
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Maguindanao del Norte',
        city: 'Cotabato City',
        barangay: 'Bagua',
      }),
    ).toBe('IN_AREA');
  });

  it('accepts any Metro Manila district area for the City of Manila', () => {
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Metro Manila',
        city: 'Manila',
        barangay: 'Barangay 700',
      }),
    ).toBe('IN_AREA');
  });

  it('marks missing province, city, or barangay as outside current coverage', () => {
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Sulu',
        city: 'Jolo',
        barangay: 'Poblacion',
      }),
    ).toBe('OUT_OF_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Bulacan',
        city: 'San Miguel',
        barangay: 'Poblacion',
      }),
    ).toBe('OUT_OF_AREA');
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Bulacan',
        city: 'Balagtas',
        barangay: 'Unknown Barangay',
      }),
    ).toBe('OUT_OF_AREA');
  });

  it('treats a missing barangay or a city without area rows as covered', () => {
    expect(
      classifyJtServiceArea(dictionary, {
        province: 'Bulacan',
        city: 'Balagtas',
        barangay: null,
      }),
    ).toBe('IN_AREA');
    const noAreas = buildJtServiceAreaDictionary([row('BULACAN', 'BALAGTAS')]);
    expect(
      classifyJtServiceArea(noAreas, {
        province: 'Bulacan',
        city: 'Balagtas',
        barangay: 'Anything',
      }),
    ).toBe('IN_AREA');
  });

  it('returns UNKNOWN when the dictionary or the address is incomplete', () => {
    expect(classifyJtServiceArea(null, { province: 'Bulacan', city: 'Balagtas' })).toBe('UNKNOWN');
    expect(classifyJtServiceArea(dictionary, null)).toBe('UNKNOWN');
    expect(classifyJtServiceArea(dictionary, { province: '', city: 'Balagtas' })).toBe('UNKNOWN');
    expect(classifyJtServiceArea(dictionary, { province: 'Bulacan', city: '' })).toBe('UNKNOWN');
  });
});
