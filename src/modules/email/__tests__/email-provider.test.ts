import { expect, it } from 'vitest';

import { emailProviderOf, isGmailServer, isMicrosoftServer, parseGmailAppPassword } from '../email-provider';

it.each([
  ['abcd efgh ijkl mnop', 'abcdefghijklmnop'],
  ['abcdefghijklmnop', 'abcdefghijklmnop'],
  // Copiada de la página, los espacios pueden no ser comunes.
  [' abcd\u00A0efgh\u00A0ijkl\u00A0mnop\t', 'abcdefghijklmnop'],
  ['abcdefghijklmno', undefined],
  ['abcdefghijklmnopq', undefined],
  ['abcdefghijklmno1', undefined],
  ['MiClave2026!', undefined],
  ['', undefined],
])('contraseña de aplicación: %j es %j', (typed, password) => {
  expect(parseGmailAppPassword(typed)).toBe(password);
});

it.each([
  ['ana@gmail.com', 'gmail'],
  ['Ana@Googlemail.com', 'gmail'],
  ['ana@hotmail.com', 'microsoft'],
  ['ana@outlook.com.ar', 'microsoft'],
  ['ana@live.com', 'microsoft'],
  ['ana@ficticia.test', undefined],
  ['ana@mioutlook.com', undefined],
  ['ana', undefined],
])('el proveedor de %s es %s', (email, provider) => {
  expect(emailProviderOf(email)).toBe(provider);
});

it('los servidores conocidos', () => {
  expect(isGmailServer('SMTP.gmail.com')).toBe(true);
  expect(isGmailServer('smtp.gmail.com.ficticia.test')).toBe(false);
  expect(isMicrosoftServer('smtp.office365.com')).toBe(true);
  expect(isMicrosoftServer('smtp-mail.outlook.com')).toBe(true);
  expect(isMicrosoftServer('smtp.nooutlook.com')).toBe(false);
});
