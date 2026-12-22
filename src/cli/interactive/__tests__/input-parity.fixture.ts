import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { INPUT_ISSUES_MESSAGE } from '../../../lib/errors/input-issue';
import type { ArcaProfileFixture } from '../../__tests__/arca-profile.fixture';
import { sdk } from '../../__tests__/clock.fixture';
import { serializeCliError } from '../../error-output';
import { createInteractiveSession } from '../session';
import { runVoucherCheckQuery } from '../voucher-check.flow';

import { invoiceFlow, type OnePathRun, runAssistant, runCommand } from './one-path.fixture';
import type { Steps } from './one-path.prompts';
import { RejectedAnswerError } from './script';

/**
 * Lo común de los tests de paridad de la entrada: el mismo valor por un flag, por el JSON de `--cargar`, por una
 * pregunta del asistente y por `config establecer`. Corren el programa y los flujos de verdad, contra el SDK falso y la
 * config aislada de `one-path.fixture.ts`. Cada uno devuelve el texto del error, o `VALID` si el valor pasa.
 */

export const VALID = 'válido';

/** El texto que ve quien usa el CLI: el del error o, si es el genérico del esquema, el de cada dato que no pasó. */
function shownError(error: unknown): string {
  const { detalles, error: message } = serializeCliError(error);

  return message === INPUT_ISSUES_MESSAGE
    ? (detalles as ReadonlyArray<{ readonly mensaje: string }>).map(({ mensaje }) => mensaje).join(' ')
    : message;
}

async function throughProgram(args: readonly string[]): Promise<string> {
  const { error } = await runCommand(args, { steps: [] });

  return error === undefined ? VALID : shownError(error);
}

export function throughFlags(args: readonly string[]): Promise<string> {
  return throughProgram([...args, '--previsualizar']);
}

export function throughJson(profile: ArcaProfileFixture, shortcut: string, voucher: object): Promise<string> {
  const path = join(profile.temporaryDirectory('arcli-paridad-'), 'comprobante.json');

  writeFileSync(path, JSON.stringify(voucher));

  return throughProgram([shortcut, '--cargar', path, '--previsualizar']);
}

const CHECK = { cae: '76463926585341', date: '10/11/2026', issuer: '30709965812', total: '1000', voucher: '3-1234' };

/** Constatar una C a un DNI: si el dato pasa, el pedido llega a WSCDC, y `sent` es su `DocNroReceptor`. */
async function throughCheck(run: () => Promise<OnePathRun>): Promise<{ message: string; sent?: string }> {
  sdk.wscdc.request.mockReset().mockResolvedValue('');

  const { error } = await run();
  const xml = sdk.wscdc.request.mock.calls[0]?.[0];

  if (xml !== undefined) {
    return { message: VALID, sent: /DocNroReceptor>([^<]*)</.exec(xml)?.[1] };
  }

  return { message: error instanceof RejectedAnswerError ? error.reason : shownError(error) };
}

export function checkDniByFlag(typed: string): Promise<{ message: string; sent?: string }> {
  return throughCheck(() =>
    runCommand(
      [
        ...['constatar', 'fc', CHECK.voucher, '--emisor', CHECK.issuer, '-f', CHECK.date, '-m', CHECK.total],
        ...['--cae', CHECK.cae, `--dni=${typed}`],
      ],
      { steps: [] },
    ),
  );
}

export function checkDniByAssistant(typed: string): Promise<{ message: string; sent?: string }> {
  return throughCheck(() =>
    runAssistant(() => runVoucherCheckQuery(createInteractiveSession({})), {
      steps: [
        [/Tenés la URL del QR/, 'Cargar los datos'],
        [/CUIT del emisor/, CHECK.issuer],
        [/Qué tipo de comprobante/, 'Factura C'],
        [/Punto de venta y número/, CHECK.voucher],
        [/Fecha del comprobante/, CHECK.date],
        [/Monto total/, CHECK.total],
        [/^CAE/, CHECK.cae],
        [/Con qué documento/, 'DNI'],
        [/DNI del receptor/, typed],
      ],
    }),
  );
}

export function throughConfig(key: string, value: string): Promise<string> {
  return throughProgram(['config', 'establecer', key, value]);
}

/** `steps` llega hasta la pregunta y la contesta con el valor: pasa si el asistente sigue con la pregunta siguiente. */
export async function throughAssistant(steps: Steps, flow: () => Promise<unknown> = invoiceFlow): Promise<string> {
  const { asked, error } = await runAssistant(flow, { steps });

  if (error instanceof RejectedAnswerError && asked.length === steps.length) {
    return error.reason;
  }

  if (asked.length <= steps.length) {
    throw error ?? new Error(`El asistente terminó sin llegar a la pregunta: ${asked.join(' | ')}`);
  }

  return VALID;
}

/** Un número va como número en el JSON y con coma en lo que se tipea. Un texto se tipea tal cual. */
export type Value = number | string;

export function typedText(value: Value): string {
  return typeof value === 'number'
    ? value.toLocaleString('es-AR', { maximumFractionDigits: 20, useGrouping: false })
    : value;
}

export const FC = ['fc', '--cs', '--cfinal', '-m', '1000'];
export const FB = ['fb', ...FC.slice(1)];
export const NCC = ['ncc', ...FC.slice(1), '--ac', 'fc', '--apv', '3'];
export const FE_RECEIVER = [
  '--receptor-nombre',
  'ACME LLC',
  '--receptor-domicilio',
  '123 Main St',
  '--pais-destino',
  '212',
];
export const FE_ITEM = ['--item', '|Consultoría|1|100|7'];
export const FE = ['fe', ...FE_RECEIVER, '--moneda', 'PES', ...FE_ITEM];
export const FE_GOODS = ['fe', ...FE_RECEIVER, '--tipo-expo', '1', '--incoterm', 'FOB', ...FE_ITEM];

export const JSON_FC = { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 1000 };
export const JSON_ITEM = { cantidad: 1, descripcion: 'Consultoría', precioUnitario: 100 };
export const JSON_FE = {
  codigoMoneda: 'PES',
  items: [JSON_ITEM],
  paisDestino: 212,
  receptorDomicilio: '123 Main St',
  receptorNombre: 'ACME LLC',
};
export const JSON_FE_GOODS = { ...JSON_FE, codigoMoneda: 'DOL', incoterm: 'FOB', tipoExpo: 1 };

export const invoiceUpToAmount = (invoice: string): Steps => [
  [/comprobante/, invoice],
  [/A quién/, 'Consumidor final'],
  [/Qué estás facturando/, 'Servicios'],
];
export const invoiceWith = (invoice: string, optional: string): Steps => [
  ...invoiceUpToAmount(invoice),
  [/Monto total/, '1000'],
  [/Agregamos/, [optional]],
];
export const EXPORT_RECEIVER: Steps = [
  [/comprobante/, 'Factura de exportación E'],
  [/cliente del exterior/, 'ACME LLC'],
  [/Domicilio/, '123 Main St'],
  [/País de destino/, '212'],
  [/ID impositivo/, ''],
];
export const EXPORT_SERVICES: Steps = [...EXPORT_RECEIVER, [/Qué exportás/, 'Servicios']];
export const EXPORT_ITEM: Steps = [
  ...EXPORT_SERVICES,
  [/Moneda del comprobante/, 'Pesos'],
  [/^Descripción del ítem 1:/, 'Consultoría'],
];
export const EXPORT_PRICE: Steps = [...EXPORT_ITEM, [/^Cantidad:/, '1'], [/^Unidad:/, 'unidades']];
const EXPORT_AFTER_ITEMS: Steps = [
  ...EXPORT_PRICE,
  [/^(?:Importe|Precio unitario)/, '100'],
  [/^Descripción del ítem 2/, ''],
  [/^Importe total/, 'Confirmar'],
];
export const EXPORT_PAYMENT: Steps = [...EXPORT_AFTER_ITEMS, [/Forma de pago/, 'Transferencia Internacional']];

/** ARCA contesta la tabla de WSFEX vacía: el asistente deja escribir el código. */
export const emptyTable = (method: string) => ({
  [`${method}Result`]: {
    FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
    FEXEvents: { EventCode: 0, EventMsg: 'OK' },
    FEXResultGet: {},
  },
});

/** El mensaje desde el motivo: sin el dato, el valor ni "no es válido:". */
export function withoutSubject(message: string, subject: RegExp): string {
  return message
    .replace(new RegExp(`^(?:${subject.source})`), '')
    .replace(/^ (?:"[^"]*"|\d+)(?=[ :])/, '')
    .replace(/^ (?:no es válid[oa](?: en la [^:]+)?|inválid[oa]|no tiene un formato válido)[:.]/, '')
    .trimStart();
}
