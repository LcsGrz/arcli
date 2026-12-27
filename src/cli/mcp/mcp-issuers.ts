import { z } from 'zod';

import { runIssuer, shownIssuer } from '../../lib/identity/run-issuer';
import { parseJsonInput } from '../../lib/json/json-input-issues';
import { configuredCuit, issuerEnvironment, withOwnIssuer, withProcessIssuer } from '../config-service';

import { defineTool, lineText, type McpTool } from './mcp-tool';
import { fields, listOf } from './shown-fields';

/*
 * Con qué CUIT trabaja cada pedido, cuando la persona tiene más de uno. `emisor` lo suma y lo saca el servidor: ninguna
 * herramienta lo recibe. Con uno solo no hay ni campo ni lista. Cambiar el que está en uso, agregar o eliminar uno queda
 * para la persona, en ARCLI.
 */

/** Lo que se le suma a las instrucciones del servidor. */
export const ISSUER_INSTRUCTIONS =
  'La persona factura con más de un CUIT: están en `emisores`. Si nombra uno, indicalo en `emisor` en cada pedido, también en los que siguen de ese tema. Sin `emisor` va el que está en uso. `emisor` es quien factura, nunca el cliente. Decí siempre con cuál lo hiciste.';

export const listIssuers = defineTool({
  command: () => ({
    args: ['emisores'],
    shown: z.object({
      emisores: listOf(
        // `arcli emisores` dice el que está en uso ahora, y lo abierto sigue con el de cuando empezó.
        fields('alias', 'cuit', 'razonSocial').transform((issuer) => ({
          ...issuer,
          enUso: issuer.cuit === runIssuer()?.cuit,
        })),
      ),
    }),
  }),
  description:
    'Los CUIT propios con los que la persona puede facturar: alias, CUIT, razón social y cuál se usa si no se indica `emisor` (`enUso`). Son los mismos en los dos entornos. No son sus clientes. Elegir otro para siempre, agregar o eliminar uno lo hace la persona en ARCLI.',
  input: {},
  name: 'emisores',
  title: 'CUIT configurados',
});

const choice = {
  emisor: lineText(100)
    .optional()
    .describe(
      'Con cuál de los CUIT propios de la persona trabajar: su alias o su CUIT, como están en `emisores`. Es quien factura; el CUIT del cliente nunca va acá. Sin indicarlo, el que está en uso. No cambia cuál está en uso.',
    )
    .meta({ title: 'Emisor' }),
};

/** Lo que ve el programa de IA de una herramienta, con `emisor`. */
export const withIssuerField = (input: McpTool['input']): McpTool['input'] => input.extend(choice);

/** Para lo que se sigue en otro pedido: con cuál hay que hacerlo, si hay más de uno. */
export function sameIssuerNote(): string {
  const issuer = shownIssuer();

  return issuer ? ` En ese pedido, \`emisor\` es ${issuer.cuit}.` : '';
}

/** Atiende con ese CUIT hasta el final, aunque cambie la config: si ya no está, los comandos fallan. */
const withFixedIssuer = <T>(cuit: string, attend: () => Promise<T>): Promise<T> =>
  withOwnIssuer(cuit, async () => {
    issuerEnvironment();

    return attend();
  });

/** Guarda con el CUIT que se acaba de confirmar, también si había uno solo y justo se agrega o se cambia. */
export function withConfirmedIssuer<T>(save: () => Promise<T>): Promise<T> {
  const cuit = runIssuer()?.cuit;

  return cuit === undefined ? save() : withFixedIssuer(cuit, save);
}

/** Lo demás lo valida la herramienta. */
const chosen = z.object(choice).loose();

/**
 * Atiende un pedido con el CUIT de su `emisor`: vale para todo lo que corre y muestra, también mientras espera a la
 * persona. Uno que no está configurado es un error, y no se corre nada.
 */
export async function inChosenIssuer<T>(
  name: string,
  value: unknown,
  attend: (input: unknown) => Promise<T>,
): Promise<T> {
  const { emisor, ...input } = parseJsonInput(
    chosen,
    value,
    { byParent: {}, flagHints: {} },
    `En los datos de \`${name}\``,
  );

  if (emisor === undefined) {
    // Dicho, y no heredado: nunca el de otro pedido.
    return withProcessIssuer(() => attend(input));
  }

  // Por su CUIT: el alias puede pasar a ser de otro mientras se atiende.
  return withFixedIssuer(configuredCuit(emisor, 'Revisá `emisor`: es quien factura, no el cliente. '), () =>
    attend(input),
  );
}
