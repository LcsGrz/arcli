import { z } from 'zod';

/*
 * Lo que sale hacia el programa de IA, por lista de lo permitido: cada herramienta nombra sus campos y zod descarta los
 * demás. Un campo nuevo del `--json` no sale hasta que alguien lo suma a la lista.
 */

/** Un camino a un archivo, entero (`/Users/ana/x.key`, `C:\x\y`, `~/x`) o acortado (`.../arcli/x`). No una dirección web. */
const FILE_PATH = /(?<![\w:/.\\-])(?:~|\.{1,3}|[A-Za-z]:)?[\\/](?:[^\n"'`:]*[\\/])*[^\s"'`:;,)]*/g;

/** Un CBU tiene 22 dígitos. Lo más largo que se muestra, un CAE, tiene 14. */
const ACCOUNT_NUMBER = /\d{18,}/g;

/** Un texto que escribe ARCLI (avisos, errores, sugerencias), sin rutas de archivos ni números de cuenta. */
export function withoutPrivateData(text: string): string {
  return withoutAccounts(text.replace(FILE_PATH, '(ruta oculta)'));
}

/** Un dato que se confirma, sin números de cuenta: una barra puede ser parte de una descripción, y no se toca. */
export const withoutAccounts = (text: string): string => text.replace(ACCOUNT_NUMBER, '(cuenta oculta)');

const value = z.union([z.string(), z.number(), z.boolean(), z.null()]).optional();

/** Un texto de ARCLI, pasado por `withoutPrivateData`. */
export const text = z.string().transform(withoutPrivateData).nullable().optional();
export const texts = z.array(z.string().transform(withoutPrivateData)).optional();

/** Los campos con un dato suelto. Lo que tiene algo adentro se suma con `extend`, también campo por campo. */
export function fields<const Name extends string>(...names: readonly Name[]) {
  return z.object(Object.fromEntries(names.map((name) => [name, value])) as Record<Name, typeof value>);
}

/** Con cuál se factura; solo está con más de un CUIT. */
export const issuerFields = fields('alias', 'cuit', 'razonSocial').optional();

export const listOf = <Item extends z.ZodType>(item: Item) => z.array(item).optional();

/** Lo que recibe una lista que no dice de quién es cada uno. */
export const clientsChoice = {
  conDatosDeClientes: z
    .boolean()
    .optional()
    .describe('true: suma el nombre o el documento de cada cliente. Solo si la persona los pidió.'),
};

/** El id de uno de la cola, o su principio. */
export const pendingId = z.string().regex(/^[0-9a-f]{8}[0-9a-f-]{0,28}$/i, {
  error: 'tiene que ser el id que da la lista, o sus 8 primeros caracteres',
});
