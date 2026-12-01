import { ConfigService } from '@nestjs/config';

export interface JtCargoConfig {
  enabled: boolean;
  baseUrl: string;
  apiAccount: string;
  privateKey: string;
  timeoutMs: number;
  costEnabled: boolean;
  customerCode: string;
  passwordCipher: string;
  freightVatRate: string;
  codFeeRate: string;
  codFeeVatRate: string;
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
  const customerCode = config.get<string>('jtCargo.customerCode') ?? '';
  const passwordCipher = config.get<string>('jtCargo.passwordCipher') ?? '';
  const freightVatRate = config.get<string>('jtCargo.freightVatRate') ?? '';
  const codFeeRate = config.get<string>('jtCargo.codFeeRate') ?? '';
  const codFeeVatRate = config.get<string>('jtCargo.codFeeVatRate') ?? '';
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
    customerCode,
    passwordCipher,
    freightVatRate,
    codFeeRate,
    codFeeVatRate,
  };
}
