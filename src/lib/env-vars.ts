/**
 * Las variables de entorno que ARCLI documenta (docs/configuration.md, "Variables de entorno"). Una sola lista: entre
 * backticks en un texto se ven como comandos (`codeSpans`), y un test controla que coincida con la doc.
 */
export const DOCUMENTED_ENV_VARS = [
  'ARCLI_ASCII',
  // eslint-disable-next-line arcli/data-directory -- solo el nombre, para pintarlo en un texto: no se lee la variable
  'ARCLI_CONFIG_DIR',
  'ARCLI_DEBUG',
  'ARCLI_EMISOR',
  'FORCE_COLOR',
  'FORCE_HYPERLINK',
  'NO_COLOR',
  'NO_UPDATE_NOTIFIER',
  'TERM',
] as const;

/** Si una variable que se prende (`ARCLI_ASCII=1`) está prendida. */
export function isEnvVarOn(value: string | undefined): boolean {
  return ['1', 'true', 'si'].includes(value?.trim().toLowerCase() ?? '');
}
