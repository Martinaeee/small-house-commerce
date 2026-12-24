import { ConfigService } from '@nestjs/config';
import {
  parseContractRates,
  type JtContractRates,
} from './jt-contract-rates.js';
import {
  parseExpressRates,
  type JtExpressTable,
} from './jt-express-rates.js';

export interface JtCargoConfig {
  enabled: boolean;
  baseUrl: string;
  apiAccount: string;
  privateKey: string;
  timeoutMs: number;
  costEnabled: boolean;
  createEnabled: boolean;
  customerCode: string;
  passwordCipher: string;
  freightVatRate: string;
  codFeeRate: string;
  codFeeVatRate: string;
  /**
   * Commercial freight table. When present, the cost worker prices freight
   * from it instead of the system quote (kept as evidence). Commercial rates
   * live only in the environment, never in the repository.
   */
  contractRates: JtContractRates | null;
  /** Non-secret diagnostic for a malformed table; null when absent or valid. */
  contractRatesError: string | null;
  /**
   * J&T Express (small parcel) table and province→column map for the routing
   * comparison. Null when absent; routing then stays on the Cargo path.
   */
  expressRates: JtExpressTable | null;
  /** Non-secret diagnostic for a malformed Express table. */
  expressRatesError: string | null;
}

export function readJtCargoConfig(config: ConfigService): JtCargoConfig {
  const flag = String(config.get<string>('jtCargo.traceEnabled') ?? 'false')
    .trim()
    .toLowerCase();
  const apiAccount = config.get<string>('jtCargo.apiAccount') ?? '';
  const privateKey = config.get<string>('jtCargo.privateKey') ?? '';
  const costFlag = String(config.get<string>('jtCargo.costEnabled') ?? 'false')
    .trim()
    .toLowerCase();
  const createFlag = String(
    config.get<string>('jtCargo.createEnabled') ?? 'false',
  )
    .trim()
    .toLowerCase();
  const customerCode = config.get<string>('jtCargo.customerCode') ?? '';
  const passwordCipher = config.get<string>('jtCargo.passwordCipher') ?? '';
  const freightVatRate = config.get<string>('jtCargo.freightVatRate') ?? '';
  const codFeeRate = config.get<string>('jtCargo.codFeeRate') ?? '';
  const codFeeVatRate = config.get<string>('jtCargo.codFeeVatRate') ?? '';
  const contract = parseContractRates(
    config.get<string>('jtCargo.contractRates'),
  );
  const express = parseExpressRates(
    config.get<string>('jtCargo.expressRates'),
  );
  return {
    enabled:
      (flag === 'true' || flag === '1') && Boolean(apiAccount && privateKey),
    baseUrl:
      config.get<string>('jtCargo.baseUrl') ??
      'https://openapi.jtcargo.com.ph',
    apiAccount,
    privateKey,
    timeoutMs: 15_000,
    costEnabled:
      (costFlag === 'true' || costFlag === '1') &&
      Boolean(
        apiAccount &&
          privateKey &&
          customerCode &&
          passwordCipher &&
          freightVatRate &&
          codFeeRate &&
          codFeeVatRate,
      ),
    createEnabled:
      (createFlag === 'true' || createFlag === '1') &&
      Boolean(apiAccount && privateKey && customerCode && passwordCipher),
    customerCode,
    passwordCipher,
    freightVatRate,
    codFeeRate,
    codFeeVatRate,
    contractRates: contract.rates,
    contractRatesError: contract.error,
    expressRates: express.rates,
    expressRatesError: express.error,
  };
}
