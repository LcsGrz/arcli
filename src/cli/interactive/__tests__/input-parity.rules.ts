import type { ArcaProfileFixture } from '../../__tests__/arca-profile.fixture';
import { CLOCK_ASSISTANT_CONFIG, sdk } from '../../__tests__/clock.fixture';

import {
  emptyTable,
  EXPORT_ITEM,
  EXPORT_PAYMENT,
  EXPORT_PRICE,
  EXPORT_RECEIVER,
  EXPORT_SERVICES,
  FB,
  FC,
  FE,
  FE_GOODS,
  FE_ITEM,
  FE_RECEIVER,
  invoiceUpToAmount,
  invoiceWith,
  JSON_FC,
  JSON_FE,
  JSON_FE_GOODS,
  JSON_ITEM,
  NCC,
  throughAssistant,
  throughConfig,
  throughFlags,
  throughJson,
  typedText,
  type Value,
} from './input-parity.fixture';
import { noteFlow, over, TO_INVOICE } from './one-path.fixture';

/**
 * Las reglas de entrada de `input-parity.test.ts`: por dónde entra cada dato, cómo lo nombra cada entrada y el motivo
 * que tienen que dar todas por cada valor inválido.
 */

export type Entry = 'asistente' | 'config' | 'flag' | 'json';

interface Row {
  /** Lo que dice hoy cada entrada que no da el motivo: esa celda es `it.fails`. Al igualarla, se borra de acá. */
  readonly hoy?: Partial<Record<Entry, string>>;
  readonly motivo: string;
  readonly value: Value;
}

export interface Rule {
  readonly entries: Partial<Record<Entry, (typed: string, value: Value) => Promise<string>>>;
  /** El dato es un texto en el JSON. Sin esto es un número, y un texto no llega a la regla. */
  readonly jsonText?: boolean;
  readonly rows: readonly Row[];
  /** Cómo nombra el dato cada entrada. */
  readonly subject: RegExp;
}

const TWO_DECIMALS = 'usá hasta 2 decimales.';
const SIX_DECIMALS = 'usá hasta 6 decimales.';
const MORE_THAN_ZERO = 'tiene que ser mayor a 0.';
const AMOUNT_FORMAT = 'usá punto para miles y coma para decimales, por ejemplo 15000, 15.000 o 1.500,50.';
const DECIMAL_COMMA = 'usá coma para los decimales.';
const NO_SPACES = 'no puede tener espacios entre los números.';
const POSITIVE_INTEGER = 'tiene que ser un número entero positivo.';
const CUIT_LENGTH = 'debe tener 11 dígitos, con o sin guiones.';
const CUIT_CHECK_DIGIT = 'el dígito verificador no coincide; revisá que esté bien escrito.';
const DNI_LENGTH = 'debe tener de 6 a 8 dígitos';
const DATE_FORMAT = 'Usá D, DD, D-MM, D/MM, D-MM-YY, D/MM/YY, D-MM-YYYY o D/MM/YYYY. También: hoy, ayer, +N o -N';
const CURRENCY_LENGTH = 'tiene que tener 3 caracteres';
const IVA_RATES = 'Usá general (21), reducida (10.5), incrementada (27), cero (0), 5 o 2.5.';

const DATE_ROWS: readonly Row[] = [
  ...['32/01/2026', '31/11/2026', '29/02/2026', '2026-11-10', '20261110', '10.11.2026', 'abc'].map((value) => ({
    motivo: DATE_FORMAT,
    value,
  })),
  {
    hoy: { asistente: `Fecha inválida. ${DATE_FORMAT} (días desde hoy, hasta 999).` },
    motivo: 'está demasiado lejos: `+N` y `-N` van hasta 999 días.',
    value: '+1000',
  },
];

/** Lo que hoy dice distinto cada dato entero: los flags no dicen "positivo", y zod tiene sus textos. */
interface IntegerTexts {
  readonly decimals?: string;
  readonly negative?: string;
  /** El 0 por el flag y por el JSON, que llega al esquema con el mismo texto. */
  readonly zeroInFlag?: string;
}

function integerRows(flag: string, configKey?: string, json: IntegerTexts = {}): readonly Row[] {
  const values: readonly Value[] = [0, -1, 1.5, '', '3a', '3 4', '1.000'];

  return values.map((value) => {
    const typed = typedText(value);
    const jsonText = value === 0 ? json.zeroInFlag : value === -1 ? json.negative : json.decimals;
    const flagText =
      value === 0 ? json.zeroInFlag : `\`${flag}\` "${typed}" no es válido: tiene que ser un número entero.`;

    return {
      hoy: {
        ...(configKey
          ? { config: `\`${configKey}\` no acepta "${typed}": tiene que ser un entero positivo válido.` }
          : {}),
        ...(flagText ? { flag: flagText } : {}),
        ...(typeof value === 'number' && jsonText ? { json: jsonText } : {}),
      },
      motivo: POSITIVE_INTEGER,
      value,
    };
  });
}

/** Lo que se tipea mal escrito, con el motivo de un monto: igual en el flag, el asistente y la config. */
const TYPED_AMOUNT_ROWS: readonly Row[] = [
  { motivo: DECIMAL_COMMA, value: '1500.50' },
  { motivo: NO_SPACES, value: '1500 50' },
  { motivo: AMOUNT_FORMAT, value: '' },
  { motivo: AMOUNT_FORMAT, value: 'abc' },
];

/** Las reglas de entrada, con la config aislada de `profile`. */
export function inputRules(profile: ArcaProfileFixture): Readonly<Record<string, Rule>> {
  const json = (shortcut: string, voucher: object) => throughJson(profile, shortcut, voucher);
  const configure = (extra: Record<string, unknown>) =>
    profile.writeConfig(profile.configWith(profile.healthy, { ...CLOCK_ASSISTANT_CONFIG, ...extra }));
  return {
    'monto: el total (A, B, C)': {
      entries: {
        asistente: (typed) => throughAssistant([...invoiceUpToAmount('Factura C'), [/Monto total/, typed]]),
        flag: (typed) => throughFlags(['fc', '--cs', '--cfinal', `--monto=${typed}`]),
        json: (_typed, value) => json('fc', { ...JSON_FC, montoTotal: value }),
      },
      rows: [
        { hoy: { json: 'El monto debe ser mayor a 0.' }, motivo: MORE_THAN_ZERO, value: 0 },
        {
          hoy: {
            asistente: `Monto inválido: ${AMOUNT_FORMAT} Por ejemplo 150000, 150.000 o 1.500,50.`,
            flag: `\`--monto\` "-1" no es válido: ${AMOUNT_FORMAT}`,
            json: 'El monto debe ser mayor a 0.',
          },
          motivo: MORE_THAN_ZERO,
          value: -1,
        },
        { hoy: { json: 'Usá hasta 2 decimales.' }, motivo: TWO_DECIMALS, value: 10.555 },
        ...TYPED_AMOUNT_ROWS,
      ],
      subject: /`--monto`|El monto|Monto/,
    },
    'monto: el importe exento (A, B)': {
      entries: {
        asistente: (typed) =>
          throughAssistant([...invoiceWith('Factura B', 'Importe exento'), [/^Parte exenta/, typed]]),
        flag: (typed) => throughFlags([...FB, `--exento=${typed}`]),
        json: (_typed, value) => json('fb', { ...JSON_FC, importeExento: value }),
      },
      rows: [
        {
          hoy: {
            asistente: `Monto inválido: ${AMOUNT_FORMAT} Por ejemplo 150000, 150.000 o 1.500,50.`,
            flag: `\`--exento\` "-1" no es válido: ${AMOUNT_FORMAT}`,
            json: 'Importe exento debe ser mayor a 0.',
          },
          motivo: MORE_THAN_ZERO,
          value: -1,
        },
        { hoy: { json: 'Usá hasta 2 decimales.' }, motivo: TWO_DECIMALS, value: 10.555 },
        { motivo: DECIMAL_COMMA, value: '1500.50' },
      ],
      subject: /`--exento`|El importe exento|Importe exento|Monto/,
    },
    'monto: el de cada alícuota (A, B)': {
      entries: {
        asistente: (typed) =>
          throughAssistant([
            ...invoiceWith('Factura B', 'Alícuota'),
            [/^Alícuota de IVA/, 'Varias'],
            [/^Alícuota 1/, '21'],
            [/^Monto con IVA/, typed],
          ]),
        flag: (typed) => throughFlags([...FB, '--alicuota', `21:${typed}`]),
        json: (_typed, value) => json('fb', { ...JSON_FC, alicuotas: [{ monto: value, tasa: 21 }] }),
      },
      rows: [
        { hoy: { json: '`alicuotas.0.monto` debe ser mayor a 0.' }, motivo: MORE_THAN_ZERO, value: 0 },
        {
          hoy: {
            asistente: `Monto inválido: ${AMOUNT_FORMAT} Por ejemplo 150000, 150.000 o 1.500,50.`,
            flag: `\`--alicuota\` "21:-1": el monto no es válido: ${AMOUNT_FORMAT}`,
            json: '`alicuotas.0.monto` debe ser mayor a 0.',
          },
          motivo: MORE_THAN_ZERO,
          value: -1,
        },
        { hoy: { json: 'Usá hasta 2 decimales.' }, motivo: TWO_DECIMALS, value: 10.555 },
        ...TYPED_AMOUNT_ROWS,
      ],
      subject: /`--alicuota` "[^"]*": el monto|`alicuotas.0.monto`|El importe de la alícuota|Monto/,
    },
    'monto: la cantidad de un ítem (E)': {
      entries: {
        asistente: (typed) => throughAssistant([...EXPORT_ITEM, [/^Cantidad:/, typed]]),
        flag: (typed) =>
          throughFlags(['fe', ...FE_RECEIVER, '--moneda', 'PES', '--item', `|Consultoría|${typed}|100|7`]),
        json: (_typed, value) => json('fe', { ...JSON_FE, items: [{ ...JSON_ITEM, cantidad: value }] }),
      },
      rows: [
        { motivo: MORE_THAN_ZERO, value: 0 },
        {
          hoy: {
            asistente: `La cantidad no tiene un formato válido: ${AMOUNT_FORMAT}`,
            flag: `La cantidad del ítem "|Consultoría|-1|100|7" no tiene un formato válido: ${AMOUNT_FORMAT}`,
          },
          motivo: MORE_THAN_ZERO,
          value: -1,
        },
        ...TYPED_AMOUNT_ROWS.filter(({ value }) => value !== ''),
      ],
      subject: /La cantidad(?: del ítem "[^"]*")?/,
    },
    'monto: el precio de un ítem (E)': {
      entries: {
        asistente: (typed) => throughAssistant([...EXPORT_PRICE, [/^(?:Importe|Precio unitario)/, typed]]),
        flag: (typed) => throughFlags(['fe', ...FE_RECEIVER, '--moneda', 'PES', '--item', `|Consultoría|1|${typed}|7`]),
        json: (_typed, value) => json('fe', { ...JSON_FE, items: [{ ...JSON_ITEM, precioUnitario: value }] }),
      },
      rows: [
        { motivo: 'no puede ser negativo (error 1800).', value: -1 },
        ...TYPED_AMOUNT_ROWS.filter(({ value }) => value !== ''),
      ],
      subject: /El precio(?: del ítem "[^"]*")?/,
    },
    'monto: el total de la E, deprecado y sin pregunta en el asistente': {
      entries: {
        flag: (typed) => throughFlags(['fe', ...FE_RECEIVER, '--moneda', 'PES', `--monto=${typed}`]),
        json: (_typed, value) => json('fe', { ...JSON_FE, items: undefined, montoTotal: value }),
      },
      rows: [
        {
          hoy: { json: 'Falta el monto total o no es válido. Usá `--monto`.' },
          motivo: MORE_THAN_ZERO,
          value: 0,
        },
        {
          hoy: {
            flag: `\`--monto\` "-1" no es válido: ${AMOUNT_FORMAT}`,
            json: 'Falta el monto total o no es válido. Usá `--monto`.',
          },
          motivo: MORE_THAN_ZERO,
          value: -1,
        },
        { hoy: { json: 'El monto total no puede tener más de 2 decimales.' }, motivo: TWO_DECIMALS, value: 10.555 },
      ],
      subject: /`--monto`|El monto total/,
    },
    'cotización (A, B, C)': {
      entries: {
        asistente: (typed) =>
          throughAssistant([
            ...invoiceWith('Factura C', 'Moneda extranjera'),
            [/Moneda del comprobante/, 'Dólar'],
            [/Cómo te pagan/, 'En pesos'],
            [/^Cotización/, typed],
          ]),
        config: (typed) => throughConfig('cotizacion', typed),
        flag: (typed) => throughFlags([...FC, '--moneda', 'USD', `--cm=${typed}`]),
        json: (_typed, value) => json('fc', { ...JSON_FC, codigoMoneda: 'USD', cotizacionMoneda: value }),
      },
      rows: [
        { hoy: { json: 'Cotización debe ser mayor a 0.' }, motivo: MORE_THAN_ZERO, value: 0 },
        {
          hoy: {
            asistente: `Cotización inválida: ${AMOUNT_FORMAT} Por ejemplo 1200 o 1.185,50.`,
            config: `La cotización "-1" no es válida: ${AMOUNT_FORMAT}`,
            flag: `\`--cm\` "-1" no es válido: ${AMOUNT_FORMAT}`,
            json: 'Cotización debe ser mayor a 0.',
          },
          motivo: MORE_THAN_ZERO,
          value: -1,
        },
        { hoy: { json: 'Usá hasta 6 decimales.' }, motivo: SIX_DECIMALS, value: 1200.1234567 },
        ...TYPED_AMOUNT_ROWS,
      ],
      subject: /`--cm`|La cotización|Cotización/,
    },
    'cotización: 1 en moneda extranjera (A, B, C)': {
      entries: {
        asistente: (typed) =>
          throughAssistant([
            ...invoiceWith('Factura C', 'Moneda extranjera'),
            [/Moneda del comprobante/, 'Dólar'],
            [/Cómo te pagan/, 'En pesos'],
            [/^Cotización/, typed],
          ]),
        flag: (typed) => throughFlags([...FC, '--moneda', 'USD', `--cm=${typed}`]),
        json: (_typed, value) => json('fc', { ...JSON_FC, codigoMoneda: 'USD', cotizacionMoneda: value }),
      },
      rows: [
        {
          hoy: { asistente: 'Ingresá la cotización acordada, por ejemplo 1200 o 1.185,50.' },
          motivo: 'no puede ser 1.',
          value: 1,
        },
      ],
      subject: /La cotización(?: de USD)?/,
    },
    'cotización (E)': {
      entries: {
        asistente: (typed) =>
          throughAssistant([
            ...EXPORT_RECEIVER,
            [/Qué exportás/, 'Bienes'],
            [/Moneda del comprobante/, 'Dólar'],
            [/Cómo te pagan/, 'En pesos'],
            [/^Cotización/, typed],
          ]),
        flag: (typed) => throughFlags([...FE_GOODS, `--cm=${typed}`]),
        json: (_typed, value) => json('fe', { ...JSON_FE_GOODS, cotizacionMoneda: value }),
      },
      rows: [
        { motivo: MORE_THAN_ZERO, value: 0 },
        {
          hoy: {
            asistente: `Cotización inválida: ${AMOUNT_FORMAT} Por ejemplo 1200 o 1.185,50.`,
            flag: `\`--cm\` "-1" no es válido: ${AMOUNT_FORMAT}`,
          },
          motivo: MORE_THAN_ZERO,
          value: -1,
        },
        ...TYPED_AMOUNT_ROWS,
      ],
      subject: /`--cm`|La cotización(?: de DOL)?|Cotización/,
    },
    'entero: el punto de venta (A, B, C)': {
      entries: {
        asistente: (typed) => {
          configure({ puntoVentaPorDefecto: undefined });

          return throughAssistant([
            [/comprobante/, 'Factura C'],
            [/Punto de venta/, typed],
          ]);
        },
        config: (typed) => throughConfig('puntoVenta', typed),
        flag: (typed) => throughFlags([...FC, `--pv=${typed}`]),
        json: (_typed, value) => json('fc', { ...JSON_FC, puntoVenta: value }),
      },
      rows: integerRows('--pv', 'puntoVenta', { decimals: 'Punto de venta tiene que ser un entero.' }),
      subject: /`--pv`|`puntoVenta`|El punto de venta/,
    },
    'entero: el punto de venta (E)': {
      entries: {
        asistente: (typed) => {
          configure({ puntoVentaPorDefecto: undefined });

          return throughAssistant([
            [/comprobante/, 'Factura de exportación E'],
            [/Punto de venta/, typed],
          ]);
        },
        flag: (typed) => throughFlags([...FE, `--pv=${typed}`]),
        json: (_typed, value) => json('fe', { ...JSON_FE, puntoVenta: value }),
      },
      rows: integerRows('--pv'),
      subject: /`--pv`|El punto de venta/,
    },
    'entero: la actividad (E)': {
      entries: {
        asistente: (typed) => {
          configure({ exportacion: undefined });
          sdk.wsfex.getParamActividades.mockResolvedValue(emptyTable('FEXGetPARAM_Actividades'));

          return throughAssistant([...EXPORT_PAYMENT, [/Actividad de WSFEX/, typed]]);
        },
        flag: (typed) => throughFlags([...FE, `--actividad=${typed}`]),
        json: (_typed, value) => json('fe', { ...JSON_FE, actividad: value }),
      },
      // Vacía, en el asistente es "Sin actividad".
      rows: integerRows('--actividad').filter(({ value }) => value !== ''),
      subject: /`--actividad`|La actividad/,
    },
    'entero: el número del comprobante asociado': {
      entries: {
        asistente: (typed) =>
          throughAssistant(
            [
              ...over('Factura C', TO_INVOICE, 'Ingresar el número a mano'),
              [/^Punto de venta:/, '3'],
              [/^Número:/, typed],
            ],
            noteFlow('credito'),
          ),
        flag: (typed) => throughFlags([...NCC, `--ar=${typed}`]),
        json: (_typed, value) =>
          json('ncc', { ...JSON_FC, comprobanteAsociado: { atajo: 'fc', numero: value, puntoVenta: 3 } }),
      },
      rows: integerRows('--ar', undefined, {
        decimals: '`comprobanteAsociado.numero` tiene que ser un entero.',
        negative: '`comprobanteAsociado.numero` debe ser mayor a 0.',
        zeroInFlag: '`comprobanteAsociado.numero` debe ser mayor a 0.',
      }),
      subject: /`--ar`|`comprobanteAsociado.numero`|El número/,
    },
    'CUIT del receptor': {
      entries: {
        asistente: (typed) =>
          throughAssistant([
            [/comprobante/, 'Factura A'],
            [/A quién/, 'Con CUIT'],
            [/CUIT del receptor/, typed],
          ]),
        config: (typed) => throughConfig('cuit', typed),
        flag: (typed) => throughFlags(['fa', '--cs', '--ir-ri', '-m', '1000', `--cuit=${typed}`]),
        json: (_typed, value) =>
          json('fa', {
            ...JSON_FC,
            ivaReceptor: 'responsable-inscripto',
            numeroDocumento: value,
            tipoDocumento: 'cuit',
          }),
      },
      rows: [
        { motivo: CUIT_LENGTH, value: 0 },
        { motivo: CUIT_LENGTH, value: 2012345678 },
        { motivo: CUIT_CHECK_DIGIT, value: 20123456785 },
        { motivo: CUIT_CHECK_DIGIT, value: '20-12345678-5' },
        {
          hoy: {
            flag: '`--cuit` "1,5" no es válido: usá solo números, con o sin guiones.',
            json: 'Número de documento tiene que ser un entero.',
          },
          motivo: CUIT_LENGTH,
          value: 1.5,
        },
        {
          hoy: { flag: '`--cuit` "" no es válido: usá solo números, con o sin guiones.' },
          motivo: CUIT_LENGTH,
          value: '',
        },
        {
          hoy: { flag: '`--cuit` "30/70996581/2" no es válido: usá solo números, con o sin guiones.' },
          motivo: CUIT_LENGTH,
          value: '30/70996581/2',
        },
      ],
      subject: /`--cuit`|El CUIT/,
    },
    'CUIT del comprobante asociado, sin pregunta en el asistente': {
      entries: {
        flag: (typed) => throughFlags([...NCC, '--ar', '41', `--acuit=${typed}`]),
        json: (typed) =>
          json('ncc', { ...JSON_FC, comprobanteAsociado: { atajo: 'fc', cuit: typed, numero: 41, puntoVenta: 3 } }),
      },
      jsonText: true,
      rows: [
        { motivo: CUIT_LENGTH, value: '' },
        { motivo: CUIT_LENGTH, value: '2012345678' },
        { motivo: CUIT_LENGTH, value: '30/70996581/2' },
        { motivo: CUIT_CHECK_DIGIT, value: '20-12345678-5' },
      ],
      subject: /`--acuit`|El CUIT del comprobante asociado/,
    },
    'DNI del receptor': {
      entries: {
        asistente: (typed) =>
          throughAssistant([
            [/comprobante/, 'Factura B'],
            [/A quién/, 'DNI'],
            [/DNI del receptor/, typed],
          ]),
        flag: (typed) => throughFlags(['fb', '--cs', '--ir-cf', '-m', '1000', `--dni=${typed}`]),
        json: (_typed, value) => json('fb', { ...JSON_FC, numeroDocumento: value, tipoDocumento: 'dni' }),
      },
      rows: [
        ...[0, 12345, 123456789].map((value) => ({
          hoy: { asistente: 'El DNI tiene de 6 a 8 dígitos.' },
          motivo: DNI_LENGTH,
          value,
        })),
        {
          hoy: {
            asistente: 'El DNI tiene de 6 a 8 dígitos.',
            flag: '`--dni` "1,5" no es válido: usá solo números, con o sin guiones.',
            json: 'Número de documento tiene que ser un entero.',
          },
          motivo: DNI_LENGTH,
          value: 1.5,
        },
        {
          hoy: {
            asistente: 'El DNI tiene de 6 a 8 dígitos.',
            flag: '`--dni` "abc" no es válido: usá solo números, con o sin guiones.',
          },
          motivo: DNI_LENGTH,
          value: 'abc',
        },
      ],
      subject: /`--dni`|El DNI/,
    },
    'fecha del comprobante (A, B, C)': {
      entries: {
        asistente: (typed) =>
          throughAssistant([...invoiceWith('Factura C', 'Fecha del comprobante'), [/^Fecha del comprobante/, typed]]),
        flag: (typed) => throughFlags([...FC, `--fecha=${typed}`]),
        json: (typed) => json('fc', { ...JSON_FC, fechaComprobante: typed }),
      },
      jsonText: true,
      rows: [
        ...DATE_ROWS,
        {
          motivo: '10/11/2020 está fuera de rango para la factura C: ARCA acepta hasta 10 días antes',
          value: '10/11/2020',
        },
      ],
      subject: /La fecha|Fecha/,
    },
    'fecha desde del servicio (A, B, C)': {
      entries: {
        asistente: (typed) =>
          throughAssistant([...invoiceWith('Factura C', 'Período del servicio'), [/^Servicio desde/, typed]]),
        flag: (typed) => throughFlags([...FC, `--sd=${typed}`, '--sh=10/11/2026']),
        json: (typed) => json('fc', { ...JSON_FC, servicioDesde: typed, servicioHasta: '10/11/2026' }),
      },
      jsonText: true,
      rows: DATE_ROWS,
      subject: /La fecha|Fecha/,
    },
    'fecha del comprobante (E)': {
      entries: {
        asistente: (typed) =>
          throughAssistant([
            ...EXPORT_PAYMENT,
            [/Fecha de pago/, ''],
            [/Agregamos/, ['Fecha del comprobante']],
            [/^Fecha del comprobante/, typed],
          ]),
        flag: (typed) => throughFlags([...FE, `--fecha=${typed}`]),
        json: (typed) => json('fe', { ...JSON_FE, fechaComprobante: typed }),
      },
      jsonText: true,
      rows: [
        ...DATE_ROWS,
        { motivo: 'del comprobante (10/11/2020) está fuera de lo que acepta ARCA:', value: '10/11/2020' },
      ],
      subject: /La fecha|Fecha/,
    },
    'fecha de pago (E)': {
      entries: {
        asistente: (typed) => throughAssistant([...EXPORT_PAYMENT, [/Fecha de pago/, typed]]),
        flag: (typed) => throughFlags([...FE, `--fecha-pago=${typed}`]),
        json: (typed) => json('fe', { ...JSON_FE, fechaPago: typed }),
      },
      jsonText: true,
      rows: DATE_ROWS,
      subject: /La fecha|Fecha/,
    },
    'moneda (A, B, C), una lista cerrada en el asistente': {
      entries: {
        config: (typed) => throughConfig('moneda', typed),
        flag: (typed) => throughFlags([...FC, '--cm', '1200', `--moneda=${typed}`]),
        json: (typed) => json('fc', { ...JSON_FC, codigoMoneda: typed, cotizacionMoneda: 1200 }),
      },
      jsonText: true,
      rows: ['', 'XX', 'dolar'].map((value) => ({
        hoy: {
          config: `\`moneda\` no acepta "${value}": tiene que ser un código de moneda de 3 caracteres, como PES o DOL. Los ves con \`arcli parametros monedas\`.`,
        },
        motivo: CURRENCY_LENGTH,
        value,
      })),
      subject: /La moneda|Moneda/,
    },
    'moneda (E), escrita si ARCA no devuelve la tabla': {
      entries: {
        asistente: (typed) => {
          sdk.wsfex.getParamMon.mockResolvedValue(emptyTable('FEXGetPARAM_MON'));

          return throughAssistant([...EXPORT_SERVICES, [/Moneda del comprobante/, typed]]);
        },
        flag: (typed) => throughFlags(['fe', ...FE_RECEIVER, ...FE_ITEM, `--moneda=${typed}`]),
        json: (typed) => json('fe', { ...JSON_FE, codigoMoneda: typed }),
      },
      jsonText: true,
      rows: ['XX', 'XXXX'].map((value) => ({
        hoy: {
          asistente: 'La moneda va con su código de tres caracteres: el ISO, como EUR, o el de ARCA, como 060.',
          flag: `La moneda ${value} no está en la tabla de monedas de ARCA: la rechaza al emitir (error 1590).`,
          json: `La moneda ${value} no está en la tabla de monedas de ARCA: la rechaza al emitir (error 1590).`,
        },
        motivo: CURRENCY_LENGTH,
        value,
      })),
      subject: /La moneda|Moneda/,
    },
    'alícuota (A, B), una lista cerrada en el asistente': {
      entries: {
        config: (typed) => throughConfig('alicuota', typed),
        flag: (typed) => throughFlags([...FB, `--alicuota=${typed}`]),
        json: (_typed, value) => json('fb', { ...JSON_FC, alicuotaIva: value }),
      },
      jsonText: true,
      rows: [22, -21, '', 'abc', '21,0'].map((value) => ({
        hoy: {
          flag: 'Alícuota de IVA tiene un valor no soportado. Valores válidos: 0, 5, 21, 27, 2.5, 10.5.',
          json: 'Alícuota de IVA tiene un valor no soportado. Valores válidos: 0, 5, 21, 27, 2.5, 10.5.',
        },
        motivo: IVA_RATES,
        value,
      })),
      subject: /La alícuota/,
    },
  };
}
