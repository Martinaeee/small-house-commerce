import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { JtCargoClient } from './jt-cargo.client.js';
import {
  buildJtServiceAreaDictionary,
  classifyJtServiceArea,
  type JtServiceAreaAddress,
  type JtServiceAreaDictionary,
  type JtServiceAreaStatus,
} from './jt-service-area.js';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const RETRY_AFTER_MS = 5 * 60 * 1000;
const LAST_ERROR_MAX = 300;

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
 * Caches the carrier's address dictionary for order-list classification.
 * The dictionary is large (~44k rows), so it is fetched once at boot and
 * revalidated in the background after 24h; a failed refresh keeps the last
 * good dictionary instead of turning every order into UNKNOWN.
 */
@Injectable()
export class JtServiceAreaService implements OnModuleInit {
  private readonly logger = new Logger(JtServiceAreaService.name);
  private dictionary: JtServiceAreaDictionary | null = null;
  private fetchedAt: Date | null = null;
  private lastAttemptAt = 0;
  private lastError: string | null = null;
  private inFlight: Promise<JtServiceAreaDictionary | null> | null = null;

  constructor(private readonly client: JtCargoClient) {}

  onModuleInit(): void {
    if (this.client.enabled) void this.refresh();
  }

  async getDictionary(): Promise<JtServiceAreaDictionary | null> {
    if (!this.dictionary) {
      if (!this.client.enabled) return null;
      return this.refresh();
    }
    const stale =
      this.fetchedAt !== null &&
      Date.now() - this.fetchedAt.getTime() >= CACHE_TTL_MS;
    if (
      stale &&
      !this.inFlight &&
      Date.now() - this.lastAttemptAt >= RETRY_AFTER_MS
    ) {
      void this.refresh();
    }
    return this.dictionary;
  }

  async refresh(): Promise<JtServiceAreaDictionary | null> {
    if (this.inFlight) return this.inFlight;
    if (!this.client.enabled) {
      return this.dictionary;
    }
    this.lastAttemptAt = Date.now();
    this.inFlight = (async () => {
      try {
        const rows = await this.client.addressDictionary();
        const dictionary = buildJtServiceAreaDictionary(rows);
        if (dictionary.counts.cities === 0) {
          throw new Error('J&T Cargo address dictionary is empty');
        }
        this.dictionary = dictionary;
        this.fetchedAt = new Date();
        this.lastError = null;
        return dictionary;
      } catch (error) {
        this.lastError = (error instanceof Error ? error.message : String(error)).slice(
          0,
          LAST_ERROR_MAX,
        );
        this.logger.warn(`J&T Cargo service area refresh failed: ${this.lastError}`);
        return this.dictionary;
      } finally {
        this.inFlight = null;
      }
    })();
    return this.inFlight;
  }

  classify(address: JtServiceAreaAddress | null | undefined): JtServiceAreaStatus {
    return classifyJtServiceArea(this.dictionary, address);
  }

  health(): JtServiceAreaHealth {
    return {
      enabled: this.client.enabled,
      loaded: Boolean(this.dictionary),
      provinces: this.dictionary?.counts.provinces ?? 0,
      cities: this.dictionary?.counts.cities ?? 0,
      areas: this.dictionary?.counts.areas ?? 0,
      fetchedAt: this.fetchedAt?.toISOString() ?? null,
      lastError: this.lastError,
    };
  }
}
