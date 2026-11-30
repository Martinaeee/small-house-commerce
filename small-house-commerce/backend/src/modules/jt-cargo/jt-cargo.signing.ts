import { createHash } from 'node:crypto';

function md5(value: string): Buffer {
  return createHash('md5').update(value, 'utf8').digest();
}

export function jtHeaderDigest(bizContent: string, privateKey: string): string {
  return md5(bizContent + privateKey).toString('base64');
}

export function jtPasswordCipher(password: string): string {
  return createHash('md5')
    .update(password + 'jadada236t2', 'utf8')
    .digest('hex')
    .toUpperCase();
}

export function jtBusinessDigest(
  customerCode: string,
  passwordCipher: string,
  privateKey: string,
): string {
  return md5(customerCode + passwordCipher + privateKey).toString('base64');
}

export function encodeForm(bizContent: string): URLSearchParams {
  return new URLSearchParams({ bizContent });
}
