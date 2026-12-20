import { arcaDateToIsoDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { type ArcliConfig, arcliConfigSchema } from '../config/config.schemas';

import { defined } from './voucher-record.values';
import type { VoucherRecord } from './voucher-record-store';

/*
 * Los datos del emisor que van en el PDF, guardados con cada comprobante emitido: los de la config de ese momento, para
 * rehacer el PDF con lo que decía entonces aunque después cambie (una mudanza, otra razón social). ARCA no los tiene y
 * el esquema v1 no tiene columnas para ellos: van en `extras`, con espacio de nombres propio, y por eso no hace falta
 * migrar (una base de la 2.8 se abre igual y la 2.8 lee una de ahora). Son datos, no el PDF: el diseño los formatea.
 */

/** La clave de `extras`, como `arcli.pais` en los clientes: `{ "arcli.emisor": { "razonSocial": "…", … } }`. */
const ISSUER_EXTRAS_KEY = 'arcli.emisor';

type IssuerConfig = ArcliConfig['emisor'];

/**
 * Lo que se guarda del emisor: sin el logo, que es una ruta a un archivo y es de la forma del PDF, no un dato del
 * comprobante. El CUIT no va: la base ya es de un CUIT.
 */
export type SavedIssuer = Omit<IssuerConfig, 'logo'>;

/**
 * Para `extras` del comprobante: lo que estaba configurado del emisor, con el inicio de actividades en `YYYY-MM-DD`
 * (las fechas de la base). Una clave que falta es que no estaba configurada; sin ningún dato, `undefined`.
 */
export function issuerExtras(emisor: IssuerConfig | undefined): Record<string, SavedIssuer> | undefined {
  if (!emisor) {
    return undefined;
  }

  const saved = defined<SavedIssuer>({
    condicionIva: emisor.condicionIva,
    domicilio: emisor.domicilio,
    iibb: emisor.iibb,
    inicioActividades: emisor.inicioActividades === undefined ? undefined : arcaDateToIsoDate(emisor.inicioActividades),
    razonSocial: emisor.razonSocial,
  });

  return Object.keys(saved).length === 0 ? undefined : { [ISSUER_EXTRAS_KEY]: saved };
}

/** La validación de la config, para que lo guardado valga lo mismo que lo configurado; el logo no se lee. */
const issuerSchema = arcliConfigSchema.shape.emisor.unwrap().omit({ logo: true });

/**
 * El emisor guardado con un comprobante, con la forma de la config (inicio de actividades en `yyyymmdd`), para
 * `resolvePdfIssuer` como si fuera la config de ese momento. Sin emisor guardado (lo de la 2.8, lo traído de ARCA) o
 * con uno que no pasa la validación de la config (`extras` es JSON libre), `undefined`: quien rehace el PDF usa la
 * config de hoy.
 *
 * @internal Exportada para los tests: la va a usar el PDF de un comprobante ya emitido, que todavía no existe. Está acá,
 * al lado de `issuerExtras`, para que la forma guardada se escriba y se lea en un solo lugar.
 */
export function savedIssuerOf(record: Pick<VoucherRecord, 'extras'>): SavedIssuer | undefined {
  const saved = record.extras?.[ISSUER_EXTRAS_KEY];

  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) {
    return undefined;
  }

  const { inicioActividades } = saved as { readonly inicioActividades?: unknown };
  const parsed = issuerSchema.safeParse({
    ...saved,
    ...(typeof inicioActividades === 'string' ? { inicioActividades: isoDateToArcaDate(inicioActividades) } : {}),
  });

  if (!parsed.success) {
    return undefined;
  }

  return Object.keys(parsed.data).length === 0 ? undefined : parsed.data;
}
