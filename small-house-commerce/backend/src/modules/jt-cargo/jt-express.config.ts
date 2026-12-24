import { ConfigService } from '@nestjs/config';

export interface JtExpressConfig {
  enabled: boolean;
  baseUrl: string;
  eccompanyid: string;
  customerid: string;
  key: string;
  timeoutMs: number;
}

export function readJtExpressConfig(config: ConfigService): JtExpressConfig {
  const flag = String(config.get<string>('jtExpress.enabled') ?? 'false')
    .trim()
    .toLowerCase();
  const eccompanyid = String(
    config.get<string>('jtExpress.eccompanyid') ?? '',
  ).trim();
  const customerid = String(
    config.get<string>('jtExpress.customerid') ?? '',
  ).trim();
  const key = String(config.get<string>('jtExpress.key') ?? '').trim();
  const rawBaseUrl = String(
    config.get<string>('jtExpress.baseUrl') ?? '',
  ).trim();
  return {
    enabled:
      (flag === 'true' || flag === '1') &&
      Boolean(eccompanyid && customerid && key),
    baseUrl: (rawBaseUrl || 'https://jtapi.jtexpress.ph').replace(/\/+$/, ''),
    eccompanyid,
    customerid,
    key,
    timeoutMs: 15_000,
  };
}
