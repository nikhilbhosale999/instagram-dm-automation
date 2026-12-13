// Checks Meta's X-Hub-Signature-256 header: "sha256=" + HMAC-SHA256 of the raw request body, keyed with the app secret.

import { createHmac, timingSafeEqual } from 'node:crypto';

export function sign(rawBody: Buffer | string, appSecret: string): string {
  return 'sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex');
}

export function verifySignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header || !header.startsWith('sha256=')) return false;
  const expected = Buffer.from(sign(rawBody, appSecret));
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
