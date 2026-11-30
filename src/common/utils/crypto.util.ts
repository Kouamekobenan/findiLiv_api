import { createHash, createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

export function generateFourDigitCode(): string {
  return String(randomInt(1000, 10000));
}

export function generateTrackingNumber(prefix = 'SIKA'): string {
  const digits = String(randomInt(1000, 10000));
  const suffix = randomBytes(1).toString('hex').toUpperCase();
  return `${prefix}-${digits}${suffix}`;
}

export function hashSecret(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(plain: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const keyBuffer = Buffer.from(key, 'hex');
  const derivedBuffer = scryptSync(plain, salt, 64);
  if (keyBuffer.length !== derivedBuffer.length) return false;
  return timingSafeEqual(keyBuffer, derivedBuffer);
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function computeHmacSha256Hex(rawPayload: Buffer | string, secret: string): string {
  return createHmac('sha256', secret).update(rawPayload).digest('hex');
}

export function verifyHmacSignature(
  rawPayload: Buffer | string,
  providedSignatureHex: string,
  secret: string,
): boolean {
  if (!providedSignatureHex || !secret) return false;
  const normalizedProvided = providedSignatureHex.trim().replace(/^sha256=/i, '');
  const expected = computeHmacSha256Hex(rawPayload, secret);
  try {
    const a = Buffer.from(normalizedProvided, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
