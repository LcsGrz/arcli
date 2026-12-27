import { shownIssuer } from '../identity/run-issuer';

/*
 * El `--emisor` de los comandos que ARCLI escribe para copiar (el equivalente del asistente, los de pendientes, el del
 * PDF, los de una sugerencia, los que da `arcli mcp`). Con varios CUIT, pegado en otra terminal un comando usa el que
 * está en uso ahí, que puede ser otro: el flag lo deja atado al suyo. Quien arma un comando no se ocupa: se agrega al
 * mostrarlo, en `src/ui` y en el JSON. Con un solo CUIT no cambia nada.
 */

/** Los comandos que no usan la config de un CUIT, solo la de quien usa ARCLI o ninguna: no aceptan `--emisor`. */
export const COMMANDS_WITHOUT_ISSUER: ReadonlySet<string> = new Set([
  'acceso-directo',
  'ayuda',
  'completado',
  'ejemplos',
  'emisores',
  'planilla',
  'storybook',
  'temas',
]);

/**
 * La tarea es una sola para todos los CUIT, y `correr`, que es lo que corre, sin `--emisor` los emite todos: agregarlo
 * haría pensar que son de uno solo.
 */
const FOR_ALL_ISSUERS = /^arcli programadas (?:(?:des)?activar|correr)(?=\s|$)/;

/** Su `--emisor` es un dato del comprobante: el propio va antes del comando. */
const ISSUER_BEFORE_COMMAND = 'constatar';

const QUOTED = /'[^']*'|"[^"]*"/g;

/**
 * El comando para ese CUIT (sin decir cuál, el de esta corrida, si hay más de uno). Va pegado al nombre y no al final:
 * copiado a medias tampoco apunta a otro. Uno que ya lo dice, o que no lo usa, queda como está.
 */
export function withIssuerFlag(command: string, issuer = shownIssuer()?.cuit): string {
  const name = /^arcli ([a-z][a-z-]*)(?=\s|$)/.exec(command)?.[1];

  if (
    name === undefined ||
    issuer === undefined ||
    COMMANDS_WITHOUT_ISSUER.has(name) ||
    FOR_ALL_ISSUERS.test(command)
  ) {
    return command;
  }

  if (name === ISSUER_BEFORE_COMMAND) {
    return command.replace('arcli', `arcli --emisor ${issuer}`);
  }

  // Entre comillas es un dato, como la descripción de un ítem.
  return / --(?:emisor|ayuda)(?=[\s=]|$)/.test(command.replace(QUOTED, ''))
    ? command
    : command.replace(`arcli ${name}`, `arcli ${name} --emisor ${issuer}`);
}

/** Lo mismo con los comandos entre backticks de un texto. */
export function withIssuerFlags(text: string, issuer?: string): string {
  return text.replace(/`(arcli [^`\n]*)`/g, (_span, command: string) => `\`${withIssuerFlag(command, issuer)}\``);
}

/** Para `JSON.stringify`: los comandos de `comando` y los que nombra un texto (`sugerencia`, `avisos`). */
export function issuerFlagReplacer(key: string, value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }

  return key === 'comando' ? withIssuerFlag(value) : withIssuerFlags(value);
}
