import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  encodeForm,
  jtBusinessDigest,
  jtHeaderDigest,
  jtPasswordCipher,
} from './jt-cargo.signing.js';

const BIZ = '{"billCodes":"JT-TEST-1"}';
const KEY = 'p'.repeat(32);

describe('J&T Cargo signing', () => {
  it('base64-encodes the raw MD5 bytes for the header', () => {
    expect(jtHeaderDigest(BIZ, KEY)).toBe('0KZXfTlMrEUEn1B+96O14Q==');
  });

  it('uppercases the agreement password cipher', () => {
    expect(jtPasswordCipher('not-a-real-password')).toBe(
      'BAC82F36939711121F03A23C7221AFC6',
    );
  });

  it('builds the business digest from code, cipher and key', () => {
    expect(
      jtBusinessDigest(
        'CUSTOMER-TEST',
        jtPasswordCipher('not-a-real-password'),
        KEY,
      ),
    ).toBe('ctz2w0ZEDWosJI45Hgszrw==');
  });

  it('form-encodes a plus sign so the server does not read a space', () => {
    const body = encodeForm('{"digest":"a+b/c="}');
    expect(body.toString()).toBe(
      'bizContent=%7B%22digest%22%3A%22a%2Bb%2Fc%3D%22%7D',
    );
    expect(body.toString()).not.toContain('+');
  });

  it('is sensitive to the exact string, not a re-serialized object', () => {
    expect(jtHeaderDigest('{"billCodes":"A,B"}', KEY)).not.toBe(
      createHash('md5').update('{"billCodes":"B,A"}' + KEY).digest('base64'),
    );
  });
});
