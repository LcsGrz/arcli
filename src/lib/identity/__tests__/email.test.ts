import { expect, it } from 'vitest';

import { normalizeEmail } from '../email';

it.each([' ana@ficticia.test ', "o'brien+facturas@sub.ficticia.test", 'josé@ñandú.test'])('acepta %j', (value) => {
  expect(normalizeEmail(value)).toBe(value.trim());
});

it.each([
  'ana',
  'ana@ficticia',
  'ana@ficticia.test\r\nBcc: otro@ficticia.test',
  'ana@ficticia.test\u0000',
  '<ana@ficticia.test>',
  'ana;otro@ficticia.test',
  'ana,otro@ficticia.test',
  '"ana"@ficticia.test',
  'grupo:ana@ficticia.test',
])('rechaza %j', (value) => {
  expect(normalizeEmail(value)).toBeUndefined();
});
