import { ConfigService } from '@nestjs/config';

export interface JtCargoConfig {
  enabled: boolean;
  baseUrl: string;
  apiAccount: string;
  privateKey: string;
  timeoutMs: number;
}

export function readJtCargoConfig(config: ConfigService): JtCargoConfig {
  const flag = String(config.get<string>('jtCargo.traceEnabled') ?? 'false')
    .trim()
    .toLowerCase();
  const apiAccount = config.get<string>('jtCargo.apiAccount') ?? '';
  const privateKey = config.get<string>('jtCargo.privateKey') ?? '';
  return {
    enabled:
      (flag === 'true' || flag === '1') && Boolean(apiAccount && privateKey),
    baseUrl:
      config.get<string>('jtCargo.baseUrl') ??
      'https://openapi.jtcargo.com.ph',
    apiAccount,
    privateKey,
    timeoutMs: 15_000,
  };
}
