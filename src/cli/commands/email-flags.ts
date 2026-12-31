/** `--email` y `--asunto`, en cada comando que emite: A, B, C, FCE, recibos, la E y sus notas. */
export const EMAIL_FLAG = '--email';
export const EMAIL_FLAG_DESCRIPTION =
  'mandar el comprobante emitido por email, con su PDF; varias direcciones, separadas por coma';
export const EMAIL_SUBJECT_FLAG_DESCRIPTION = 'asunto del email; acepta variables como {tipo}, {receptor} y {total}';

/** Repetido, suma: ninguna dirección se pierde. */
export const collectEmails = (value: string, previous: unknown): string[] => [
  ...(Array.isArray(previous) ? (previous as string[]) : []),
  value,
];
