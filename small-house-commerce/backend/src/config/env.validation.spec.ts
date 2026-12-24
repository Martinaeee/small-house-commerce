import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.validation.js';

const required = {
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/shop_test',
  JWT_SECRET: 'x'.repeat(32),
};

describe('homepage preview environment validation', () => {
  it('treats an absent or blank preview secret as disabled', () => {
    expect(parseEnv(required).HOMEPAGE_PREVIEW_SECRET).toBeUndefined();
    expect(
      parseEnv({ ...required, HOMEPAGE_PREVIEW_SECRET: '   ' })
        .HOMEPAGE_PREVIEW_SECRET,
    ).toBeUndefined();
  });

  it('rejects an enabled preview secret shorter than 32 characters', () => {
    expect(() =>
      parseEnv({ ...required, HOMEPAGE_PREVIEW_SECRET: 'too-short' }),
    ).toThrow(/HOMEPAGE_PREVIEW_SECRET must be at least 32 characters/);
  });

  it('accepts a 32-character preview secret', () => {
    const secret = 'p'.repeat(32);
    expect(
      parseEnv({ ...required, HOMEPAGE_PREVIEW_SECRET: secret })
        .HOMEPAGE_PREVIEW_SECRET,
    ).toBe(secret);
  });
});

describe('qianyi environment validation', () => {
  const qianyi = {
    QIANYI_APP_ID: 'app-id-12345',
    QIANYI_APP_SECRET: 's'.repeat(24),
    QIANYI_SHOP: 'LUWAG- PH',
    QIANYI_WAREHOUSE_ID: '71537',
    QIANYI_WAREHOUSE: 'PH-DAVAO-01',
    QIANYI_LOGISTICS: 'SHIPDOC-STD',
  };

  it('accepts 1 as the enabled flag, matching the runtime config', () => {
    expect(parseEnv({ ...required, ...qianyi, QIANYI_ENABLED: '1' }).QIANYI_ENABLED).toBe('1');
  });

  it('still requires every connection field when enabled with 1', () => {
    expect(() => parseEnv({ ...required, QIANYI_ENABLED: '1' })).toThrow(/QIANYI_APP_ID/);
  });

  it('accepts disabling Qianyi inbound authority', () => {
    expect(parseEnv({ ...required, QIANYI_INBOUND_ENABLED: 'false' }).QIANYI_INBOUND_ENABLED)
      .toBe('false');
  });
});

describe('J&T Express legacy JTS environment validation', () => {
  const jtExpress = {
    JT_EXPRESS_ECCOMPANYID: 'ECC-SYNTHETIC',
    JT_EXPRESS_CUSTOMERID: 'CUSTOMER-SYNTHETIC',
    JT_EXPRESS_KEY: 'k'.repeat(32),
  };

  it('stays disabled when the flag is absent', () => {
    expect(parseEnv(required).JT_EXPRESS_ENABLED).toBeUndefined();
  });

  it('requires every credential when enabled', () => {
    expect(() =>
      parseEnv({
        ...required,
        JT_EXPRESS_ENABLED: 'true',
        JT_EXPRESS_ECCOMPANYID: jtExpress.JT_EXPRESS_ECCOMPANYID,
      }),
    ).toThrow(/JT_EXPRESS_CUSTOMERID/);
  });

  it('accepts the synthetic configuration', () => {
    const env = parseEnv({
      ...required,
      ...jtExpress,
      JT_EXPRESS_ENABLED: '1',
    });
    expect(env.JT_EXPRESS_KEY).toBe(jtExpress.JT_EXPRESS_KEY);
  });

  it('rejects a non-official legacy host', () => {
    expect(() =>
      parseEnv({
        ...required,
        ...jtExpress,
        JT_EXPRESS_ENABLED: 'true',
        JT_EXPRESS_BASE_URL: 'https://example.com',
      }),
    ).toThrow(/official J&T Express legacy host/);
  });
});

describe('J&T Cargo environment validation', () => {
  const jt = {
    JT_CARGO_API_ACCOUNT: 'api-account-synthetic',
    JT_CARGO_PRIVATE_KEY: 'p'.repeat(32),
  };

  it('stays disabled when the flag is absent', () => {
    expect(parseEnv(required).JT_CARGO_TRACE_ENABLED).toBeUndefined();
  });

  it('requires both credentials when trace is enabled', () => {
    expect(() =>
      parseEnv({ ...required, JT_CARGO_TRACE_ENABLED: 'true' }),
    ).toThrow(/JT_CARGO_API_ACCOUNT/);
  });

  it('accepts the synthetic trace configuration', () => {
    const env = parseEnv({ ...required, ...jt, JT_CARGO_TRACE_ENABLED: '1' });
    expect(env.JT_CARGO_API_ACCOUNT).toBe(jt.JT_CARGO_API_ACCOUNT);
    expect(env.JT_CARGO_PRIVATE_KEY).toBe(jt.JT_CARGO_PRIVATE_KEY);
  });

  it('rejects a non-official J&T host', () => {
    expect(() =>
      parseEnv({
        ...required,
        ...jt,
        JT_CARGO_TRACE_ENABLED: 'true',
        JT_CARGO_BASE_URL: 'https://example.com',
      }),
    ).toThrow(/official J&T Cargo host/);
  });

  it('accepts a long (PEM-length) synthetic private key when trace is enabled', () => {
    const longKey = 'p'.repeat(2048);
    const env = parseEnv({
      ...required,
      ...jt,
      JT_CARGO_PRIVATE_KEY: longKey,
      JT_CARGO_TRACE_ENABLED: 'true',
    });
    expect(env.JT_CARGO_PRIVATE_KEY).toBe(longKey);
  });

  it('rejects a blank or too-short private key even with an account set', () => {
    const account = 'api-account-synthetic';
    expect(() =>
      parseEnv({
        ...required,
        JT_CARGO_TRACE_ENABLED: 'true',
        JT_CARGO_API_ACCOUNT: account,
        JT_CARGO_PRIVATE_KEY: '   ',
      }),
    ).toThrow(/JT_CARGO_PRIVATE_KEY/);
    expect(() =>
      parseEnv({
        ...required,
        JT_CARGO_TRACE_ENABLED: 'true',
        JT_CARGO_API_ACCOUNT: account,
        JT_CARGO_PRIVATE_KEY: 'too-short',
      }),
    ).toThrow(/JT_CARGO_PRIVATE_KEY/);
  });
});

describe('J&T Cargo order creation environment validation', () => {
  const base = {
    JT_CARGO_API_ACCOUNT: 'api-account-synthetic',
    JT_CARGO_PRIVATE_KEY: 'p'.repeat(32),
    JT_CARGO_CREATE_ENABLED: 'true',
    JT_CARGO_CUSTOMER_CODE: 'CUSTOMER-SYNTHETIC',
    JT_CARGO_PASSWORD_CIPHER: 'A'.repeat(32),
  };

  it('requires account, private key and customer credentials when creation is enabled', () => {
    expect(() =>
      parseEnv({ ...required, JT_CARGO_CREATE_ENABLED: 'true' }),
    ).toThrow(/JT_CARGO_API_ACCOUNT/);
    expect(() =>
      parseEnv({
        ...required,
        JT_CARGO_CREATE_ENABLED: 'true',
        JT_CARGO_API_ACCOUNT: base.JT_CARGO_API_ACCOUNT,
        JT_CARGO_PRIVATE_KEY: base.JT_CARGO_PRIVATE_KEY,
      }),
    ).toThrow(/JT_CARGO_CUSTOMER_CODE/);
  });

  it('accepts synthetic creation credentials against the demo host', () => {
    const env = parseEnv({
      ...required,
      ...base,
      JT_CARGO_BASE_URL: 'https://demoopenapi.jtcargo.com.ph',
    });
    expect(env.JT_CARGO_CREATE_ENABLED).toBe('true');
    expect(env.JT_CARGO_BASE_URL).toBe('https://demoopenapi.jtcargo.com.ph');
  });
});

describe('J&T Cargo cost environment validation', () => {
  const base = {
    JT_CARGO_API_ACCOUNT: 'api-account-synthetic',
    JT_CARGO_PRIVATE_KEY: 'p'.repeat(32),
    JT_CARGO_COST_ENABLED: 'true',
    JT_CARGO_CUSTOMER_CODE: 'CUSTOMER-SYNTHETIC',
    JT_CARGO_PASSWORD_CIPHER: 'A'.repeat(32),
    JT_CARGO_FREIGHT_VAT_RATE: '0.12',
    JT_CARGO_COD_FEE_RATE: '0.03',
    JT_CARGO_COD_FEE_VAT_RATE: '0.12',
  };

  it('requires customer credentials and every rate when cost is enabled', () => {
    expect(() =>
      parseEnv({ ...required, JT_CARGO_COST_ENABLED: 'true' }),
    ).toThrow(/JT_CARGO_CUSTOMER_CODE/);
  });

  it('rejects rates outside 0..1', () => {
    expect(() =>
      parseEnv({ ...required, ...base, JT_CARGO_FREIGHT_VAT_RATE: '12' }),
    ).toThrow(/JT_CARGO_FREIGHT_VAT_RATE/);
  });

  it('rejects a zero rate', () => {
    expect(() =>
      parseEnv({ ...required, ...base, JT_CARGO_FREIGHT_VAT_RATE: '0.0' }),
    ).toThrow(/JT_CARGO_FREIGHT_VAT_RATE/);
  });

  it('accepts synthetic cost configuration', () => {
    const parsed = parseEnv({ ...required, ...base });
    expect(parsed.JT_CARGO_COD_FEE_RATE).toBe('0.03');
  });
});

describe('email environment validation', () => {
  it('allows the log gateway without provider configuration', () => {
    const parsed = parseEnv(required);

    expect(parsed.EMAIL_API_KEY).toBeUndefined();
    expect(parsed.EMAIL_FROM).toBeUndefined();
    expect(parsed.STOREFRONT_BASE_URL).toBeUndefined();
  });

  it('allows Compose to pass blank optional email variables to the log gateway', () => {
    const parsed = parseEnv({
      ...required,
      EMAIL_API_KEY: '',
      EMAIL_FROM: '',
      STOREFRONT_BASE_URL: '',
    });

    expect(parsed.EMAIL_API_KEY).toBeUndefined();
    expect(parsed.EMAIL_FROM).toBeUndefined();
    expect(parsed.STOREFRONT_BASE_URL).toBeUndefined();
  });

  it('requires a public storefront URL when real email delivery is enabled', () => {
    expect(() =>
      parseEnv({
        ...required,
        EMAIL_API_KEY: 're_test',
        EMAIL_FROM: 'support@luwag.ph',
      }),
    ).toThrow(/STOREFRONT_BASE_URL is required when EMAIL_API_KEY is set/);
  });

  it('accepts a complete real-email configuration', () => {
    expect(
      parseEnv({
        ...required,
        EMAIL_API_KEY: 're_test',
        EMAIL_FROM: 'support@luwag.ph',
        STOREFRONT_BASE_URL: 'https://luwag.ph',
      }),
    ).toMatchObject({
      EMAIL_API_KEY: 're_test',
      EMAIL_FROM: 'support@luwag.ph',
      STOREFRONT_BASE_URL: 'https://luwag.ph',
    });
  });
  it('accepts an optional Reply-To support inbox', () => {
    const parsed = parseEnv({
      ...required,
      EMAIL_API_KEY: 're_test',
      EMAIL_FROM: 'LUWAG <no-reply@luwag.shop>',
      EMAIL_REPLY_TO: 'hello@luwag.shop',
      STOREFRONT_BASE_URL: 'https://luwag.shop',
    });

    expect(parsed.EMAIL_REPLY_TO).toBe('hello@luwag.shop');
  });

  it('rejects an invalid Reply-To address', () => {
    expect(() =>
      parseEnv({
        ...required,
        EMAIL_API_KEY: 're_test',
        EMAIL_FROM: 'LUWAG <no-reply@luwag.shop>',
        EMAIL_REPLY_TO: 'hello@',
        STOREFRONT_BASE_URL: 'https://luwag.shop',
      }),
    ).toThrow(/EMAIL_REPLY_TO/);
  });

  it('treats a blank Reply-To as unset', () => {
    expect(parseEnv({ ...required, EMAIL_REPLY_TO: '   ' }).EMAIL_REPLY_TO).toBeUndefined();
  });
});

describe('EMAIL_FROM sender format', () => {
  const base = {
    ...required,
    EMAIL_API_KEY: 're_test',
    STOREFRONT_BASE_URL: 'https://luwag.shop',
  };

  it('accepts the display-name form Resend uses for a branded sender', () => {
    expect(
      parseEnv({ ...base, EMAIL_FROM: 'LUWAG <no-reply@luwag.shop>' })
        .EMAIL_FROM,
    ).toBe('LUWAG <no-reply@luwag.shop>');
  });

  it('rejects a display-name form whose address is not an email', () => {
    expect(() =>
      parseEnv({ ...base, EMAIL_FROM: 'LUWAG <not-an-address>' }),
    ).toThrow(/EMAIL_FROM/);
  });

  it('rejects a display-name form with an empty name', () => {
    expect(() =>
      parseEnv({ ...base, EMAIL_FROM: '   <no-reply@luwag.shop>' }),
    ).toThrow(/EMAIL_FROM/);
  });

  it('rejects a sender containing line breaks', () => {
    expect(() =>
      parseEnv({ ...base, EMAIL_FROM: 'LUWAG\n<no-reply@luwag.shop>' }),
    ).toThrow(/EMAIL_FROM/);
  });
});
