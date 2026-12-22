import { Injectable, type OnModuleInit } from '@nestjs/common';
import { JT_COVERAGE_AREAS } from './jt-coverage-areas.js';
import {
  buildJtServiceAreaDictionary,
  classifyJtServiceArea,
  coverageTableToServiceAreaRows,
  type JtServiceAreaAddress,
  type JtServiceAreaDictionary,
  type JtServiceAreaStatus,
} from './jt-service-area.js';

export interface JtServiceAreaHealth {
  enabled: boolean;
  loaded: boolean;
  provinces: number;
  cities: number;
  areas: number;
  fetchedAt: string | null;
  lastError: string | null;
}

/**
 * Classifies order addresses against J&T Cargo's published coverage table
 * (Updated Coverage Areas_JTC). The table is embedded so classification does
 * not depend on carrier credentials or network access.
 */
@Injectable()
export class JtServiceAreaService implements OnModuleInit {
  private dictionary: JtServiceAreaDictionary | null = null;
  private loadedAt: Date | null = null;

  onModuleInit(): void {
    this.buildDictionary();
  }

  async getDictionary(): Promise<JtServiceAreaDictionary> {
    return this.dictionary ?? this.buildDictionary();
  }

  async refresh(): Promise<JtServiceAreaDictionary> {
    return this.buildDictionary();
  }

  classify(address: JtServiceAreaAddress | null | undefined): JtServiceAreaStatus {
    return classifyJtServiceArea(this.dictionary, address);
  }

  health(): JtServiceAreaHealth {
    return {
      enabled: true,
      loaded: Boolean(this.dictionary),
      provinces: this.dictionary?.counts.provinces ?? 0,
      cities: this.dictionary?.counts.cities ?? 0,
      areas: this.dictionary?.counts.areas ?? 0,
      fetchedAt: this.loadedAt?.toISOString() ?? null,
      lastError: null,
    };
  }

  private buildDictionary(): JtServiceAreaDictionary {
    this.dictionary = buildJtServiceAreaDictionary(
      coverageTableToServiceAreaRows(JT_COVERAGE_AREAS),
    );
    this.loadedAt = new Date();
    return this.dictionary;
  }
}
