import type { Argument, Command, Option } from 'commander';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { AppError } from '../../lib/errors/app-error';
import { type ConfigPublicKey, configPublicKeySchema, storedKeyOf } from '../../modules/config/config-key-table';
import { createProgram } from '../program';

import { useFreshDataDirectory } from './fresh-data-directory.fixture';
import { commandVariants } from './required-arguments.fixture';

/**
 * El mismo dato se escribe igual en todos los comandos: este test recorre el árbol de comandos y las claves de config,
 * junta lo que recibe una fecha, un mes, una ruta, un documento, un importe o un número, y prueba los mismos valores en
 * cada uno corriendo el comando. Sin certificado en la config, ninguno llega a ARCA.
 *
 * Una opción, un argumento o una clave nueva se clasifica acá abajo; si no, el test falla y dice qué función usar.
 */

/** A mitad de mes: el último día, "mañana" cae en otro mes y ARCA no lo acepta en servicios. */
const NOW = new Date('2026-12-15T15:00:00Z');
const TODAY = formatArcaDateAsArgentineDate(formatDateAsArcaDate(NOW));

interface Kind {
  readonly accepts: readonly string[];
  /** Cada valor que no va, con el motivo que se tiene que leer: el de la función de `use`. */
  readonly rejects: ReadonlyArray<readonly [value: string, reason: string]>;
  /** Con qué se lee, para quien suma una opción. */
  readonly use: string;
}

const DATE_HINT = 'Usá D, DD, D-MM, D/MM, D-MM-YY, D/MM/YY, D-MM-YYYY o D/MM/YYYY';
// La ñ de macOS puede llegar como una n y su tilde aparte (NFD).
const DAY_WORDS = ['hoy', 'AYER', 'mañana', 'mañana'.normalize('NFD'), '+0'];
const BAD_DATES = [
  ['pasado', DATE_HINT],
  ['31/02/2026', DATE_HINT],
] as const;
const CUIT_LENGTH = 'debe tener 11 dígitos, con o sin guiones';
const COUNTRY_CUIT_LENGTH = 'tiene que tener 11 dígitos';
const INTEGER = 'tiene que ser un número entero positivo';
const SPREADSHEET_DATE = 'no es válida: escribila con el año, como 15/12/2026';

const KINDS = {
  'CUIT del país': {
    accepts: ['50000000166', '50-00000016-6', ' 50.00000016.6 '],
    rejects: [
      ['5000000016', COUNTRY_CUIT_LENGTH],
      ['brasil', COUNTRY_CUIT_LENGTH],
    ],
    use: '`countryCuitOption` (`parseCountryCuit`, src/lib/identity/country-cuit.ts)',
  },
  cuit: {
    accepts: ['20123456786', '20-12345678-6', '20.12345678.6', '20 12345678 6'],
    rejects: [
      ['2012345678', CUIT_LENGTH],
      ['ana', CUIT_LENGTH],
      ['20-12345678-5', 'el dígito verificador no coincide'],
    ],
    use: '`cuitOption` (`parseCuit`, src/lib/identity/cuit.ts)',
  },
  dni: {
    accepts: ['30111222', '30.111.222', '30 111 222', '30-111-222'],
    rejects: [
      ['12345', 'debe tener de 6 a 8 dígitos'],
      ['ana', 'debe tener de 6 a 8 dígitos'],
    ],
    use: '`documentNumberOption` con `parseDniNumber` (src/lib/identity/dni.ts)',
  },
  entero: {
    accepts: ['3', '003'],
    rejects: [
      ['3a', INTEGER],
      ['1.5', INTEGER],
    ],
    use: '`integerOption` (`parseStrictInteger`, src/lib/numbers/strict-integer.ts)',
  },
  'fecha de un día': {
    accepts: [...DAY_WORDS, TODAY],
    rejects: [...BAD_DATES, ['mes-pasado', 'es un mes y esta fecha es de un día']],
    use: '`parseDateInputAsArcaDate` con el rol `day` (src/lib/dates/relative-date.ts)',
  },
  'fecha de un rango': {
    accepts: [...DAY_WORDS, TODAY, 'mes-actual', 'mes-pasado'],
    rejects: BAD_DATES,
    use: '`parseDateInputAsArcaDate` con el rol `from` o `to` (src/lib/dates/relative-date.ts)',
  },
  importe: {
    accepts: ['15000', '15.000', '1500,50', '1.500,50', '$ 1.500,50'],
    rejects: [
      ['1500.50', 'usá coma para los decimales'],
      ['1500 50', 'no puede tener espacios entre los números'],
      ['mil', 'usá punto para miles y coma para decimales'],
      ['0', 'tiene que ser mayor a 0'],
    ],
    use: '`amountOption` (`parseArgentineAmount`, src/lib/numbers/argentine-amount.ts)',
  },
  mes: {
    accepts: ['11/2025', '2025-11', '202511', 'mes', 'mes-actual', 'mes-pasado', 'Mes-Pasado'],
    rejects: [
      ['13/2025', 'válido: usá'],
      ['noviembre', 'válido: usá'],
    ],
    use: '`parseMonthInput` (src/lib/dates/periods.ts)',
  },
  ruta: {
    // Se prueban aparte: lo que importa es a dónde van.
    accepts: [],
    rejects: [],
    use: '`pathOption` (`expandTypedPath`, src/lib/paths/dropped-path.ts)',
  },
} as const satisfies Record<string, Kind>;

type KindName = keyof typeof KINDS;

/** Un dato propio de esa opción (un texto, una lista cerrada, un nombre guardado): no hay otra con la que coincidir. */
const OWN = 'propio';

type Classification = KindName | typeof OWN;

function classify(names: Readonly<Partial<Record<Classification, string>>>): ReadonlyMap<string, Classification> {
  return new Map(
    Object.entries(names).flatMap(([kind, list]) =>
      list
        .trim()
        .split(/\s+/)
        .map((name) => [name, kind as Classification] as const),
    ),
  );
}

// `--item` tiene su lector: en la E, el precio de un descuento o una seña es negativo, que `amountOption` no acepta.
const OPTIONS = classify({
  'CUIT del país': '--cuit-pais',
  cuit: '--cuit --cuil --acuit',
  dni: '--dni',
  entero:
    '--punto-venta --pv --apv --asociado-punto-venta --dia --ar --at --numero --id-solicitud --cantidad --actividad --idioma',
  'fecha de un día': '--fecha --vencimiento --vto --afecha --fecha-pago --programar',
  'fecha de un rango':
    '--servicio-desde --sd --servicio-hasta --sh --periodo-desde --pd --periodo-hasta --ph --desde --hasta',
  importe: '--monto --exento --nogravado --cm --cotizacion-moneda --precio --redondear',
  mes: '--periodo',
  propio: `
    --ac --alias --alicuota --asunto --cae --caea --categoria --cbu --cliente --codigo --concepto --condicion-venta
    --contacto --copiar-de --cuenta --cv --descripcion --domicilio --domicilio-cliente --email --emisor --estado --forma-pago
    --guardar-cliente --id-impositivo --incoterm --incoterms-desc --ir --item --iva-receptor --mda --moneda --nombre
    --nombre-fantasia --notas --obs-comerciales --observaciones --pais-destino --pasaporte --permiso --qr
    --repetir --receptor-domicilio --receptor-nombre --telefono --tipo-expo --transferencia --unidad`,
  ruta: '--cargar --carpeta --exportar',
});

/** La misma palabra con otro dato en ese comando. */
const OPTIONS_OF_COMMAND: Readonly<Record<string, Classification>> = {
  // El CUIT de quien emitió; en el resto, `--emisor` elige uno de los configurados, también por alias.
  'constatar --emisor': 'cuit',
  // Los mismos valores que al facturar, con los códigos de los idiomas en la sugerencia.
  'clientes agregar --idioma': OWN,
  'clientes editar --idioma': OWN,
};

const ARGUMENTS = classify({
  cuit: 'cuit',
  entero: 'numero',
  propio: `
    alias cbu clave cliente comprobante copia cuenta descripcion emisor id item items letra moneda
    porcentaje shell tabla tema texto tipo valor`,
  ruta: 'archivo ruta',
});

const CONFIG_KEYS: Readonly<Record<ConfigPublicKey, Classification>> = {
  alicuota: OWN,
  'asistente.comandoEquivalente': OWN,
  'asistente.ofrecerGuardarCliente': OWN,
  bruto: OWN,
  'cert.produccion': 'ruta',
  'cert.testing': 'ruta',
  concepto: OWN,
  condicionVenta: OWN,
  consultarPadron: OWN,
  copias: OWN,
  cotizacion: 'importe',
  cuenta: OWN,
  cuit: 'cuit',
  'email.asunto': OWN,
  'email.claveArchivo': 'ruta',
  'email.copia': OWN,
  'email.cuerpo': OWN,
  'whatsapp.mensaje': OWN,
  'email.puerto': OWN,
  'email.remitente': OWN,
  'email.servidor': OWN,
  'email.usuario': OWN,
  'emisor.condicionIva': OWN,
  'emisor.domicilio': OWN,
  'emisor.facturaA': OWN,
  'emisor.iibb': OWN,
  // Pide la fecha completa: es vieja, y sin año o con `hoy` quedaría una equivocada.
  'emisor.inicioActividades': OWN,
  'emisor.logo': 'ruta',
  'emisor.razonSocial': OWN,
  emitir: OWN,
  entorno: OWN,
  'exportacion.actividad': 'entero',
  'exportacion.cert.produccion': 'ruta',
  'exportacion.cert.testing': 'ruta',
  'exportacion.key.produccion': 'ruta',
  'exportacion.key.testing': 'ruta',
  filasPorLista: OWN,
  ivaReceptor: OWN,
  json: OWN,
  'key.produccion': 'ruta',
  'key.testing': 'ruta',
  moneda: OWN,
  'mcp.confirmacion': OWN,
  'monotributo.avisos': OWN,
  'monotributo.tope': 'importe',
  pdf: OWN,
  pdfCarpeta: 'ruta',
  pdfCuenta: OWN,
  pdfNavegador: 'ruta',
  puntoVenta: 'entero',
  tema: OWN,
  ticketPath: 'ruta',
  verificarFce: OWN,
};

/** Los mismos valores, con otro texto. */
const REASON_OF_PLACE: Readonly<Record<string, string>> = {
  'config establecer exportacion.actividad': 'tiene que ser un entero positivo',
  'config establecer puntoVenta': 'tiene que ser un entero positivo',
  // Sin los formatos cortos: sin el año, Excel cambia la fecha.
  'fc --cargar x.csv "Fecha"': SPREADSHEET_DATE,
  'fc --cargar x.csv "Servicio desde"': SPREADSHEET_DATE,
  'fc --cargar x.csv "Servicio hasta"': SPREADSHEET_DATE,
  'fc --cargar x.csv "Vencimiento"': SPREADSHEET_DATE,
};

/** Lo que un comando acepta distinto a propósito, con el motivo: el valor que en el resto no va. */
const ACCEPTED_ANYWAY: Readonly<Record<string, readonly [value: string, why: string]>> = {
  'constatar --monto': ['0', 'WSCDC acepta un ImpTotal de 0: se consulta, no se emite'],
  'items agregar --precio': ['0', 'un ítem guardado puede ser sin cargo'],
  'items editar --precio': ['0', 'un ítem guardado puede ser sin cargo'],
};

/** Lo que otro control rechaza antes, con el motivo: ese valor no se prueba ahí. */
const READ_LATER: Readonly<Record<string, readonly [value: string, why: string]>> = {
  'fc --cargar x.csv "Cliente"': ['ana', 'ahí un texto es el alias de un cliente guardado'],
  'nde --fecha': ['31/02/2026', 'en una nota E se lee después del asociado, que sale de ARCA'],
};

/**
 * Los errores de después de leer el dato: con uno de estos, el valor vale. Cualquier otro en un valor que tiene que
 * valer hace fallar el test, también uno nuevo: si es de otro control, se suma acá.
 */
const LATER_ERRORS: readonly RegExp[] = [
  // El certificado ficticio: era el turno de ARCA.
  /^Invalid PEM formatted message/,
  // Contra lo guardado.
  /^Ya hay un cliente /,
  /^No hay un (cliente|ítem) guardado con /,
  /^Todavía no guardaste ítems/,
  /^El CUIT .* ya está configurado/,
  // Contra otra fecha.
  /^El \S+ ya pasó: `--programar` lleva la fecha de hoy o una posterior/,
  /^`--desde` \(.*\) es posterior a /,
  /^La fecha de inicio de servicio no puede ser posterior a la fecha de fin/,
  /^El vencimiento de pago \(.*\) no puede ser anterior al /,
  /^La fecha de pago \(.*\) no puede ser anterior a la del comprobante /,
  /^La fecha del comprobante asociado \(.*\) no puede ser posterior a /,
  /^En el período asociado, `--periodo-desde` no puede ser posterior a /,
  /^El período asociado no puede terminar después de /,
  /^\S+ de \d{4} todavía no terminó/,
  // Contra el resto de la venta.
  /^El receptor no puede ser el mismo CUIT que emite/,
  /^La .* no usa comprobante asociado/,
  /^La .* no discrimina IVA ni importes exentos o no gravados/,
  /^En pesos la cotización tiene que ser 1/,
  /^La suma de los ítems \(.*\) no coincide con `--monto`/,
  /^Usá `--ac` o `--at` para identificar el comprobante asociado/,
  /^El comprobante asociado de una nota E tiene que ser otro comprobante E/,
  /son el mismo dato y llegaron con valores distintos/,
  // Contra lo que falta.
  /^Para programarlo sin que te preguntemos falta `--emitir`/,
  /^Falta el punto de venta/,
];

/** Los flags de las notas en una factura: el comando los rechaza por eso, antes de leer el dato. */
const NOTES_ONLY = /^--(periodo-(desde|hasta)|p[dh]|afecha)$/;

const RANGE_PAIRS: Readonly<Record<string, string>> = {
  '--hasta': '--desde',
  '--pd': '--ph',
  '--periodo-desde': '--periodo-hasta',
  '--periodo-hasta': '--periodo-desde',
  '--ph': '--pd',
  '--sd': '--sh',
  '--servicio-desde': '--servicio-hasta',
  '--servicio-hasta': '--servicio-desde',
  '--sh': '--sd',
};

const EXPORT_SALE = [
  ...['--receptor-nombre', 'Ficticia Inc.', '--receptor-domicilio', 'Calle 1', '--pais-destino', '203'],
  ...['--id-impositivo', '1', '--tipo-expo', '2', '--item', 'Servicio|1|10', '--pv', '4', '--previsualizar'],
];

/** Lo que hace falta además de lo obligatorio para que el comando llegue a leer ese dato. */
function contextOf(command: string, flag: string): readonly string[] {
  // No van juntos: sin él, la fecha se lee y después falta `--emitir`.
  return flag === '--programar'
    ? saleOf(command, flag).filter((arg) => arg !== '--previsualizar')
    : saleOf(command, flag);
}

function saleOf(command: string, flag: string): readonly string[] {
  const pair = RANGE_PAIRS[flag];
  const withPair = pair ? [pair, TODAY] : [];

  if (/^(fe|nce|nde)$/.test(command)) {
    return [...EXPORT_SALE, ...(command === 'fe' ? [] : ['--ac', 'fe', '--apv', '4', '--ar', '12'])];
  }

  if (command === 'fc' || command === 'ncc') {
    const receiver = /^--(cuit|cuil|dni)$/.test(flag) ? '--ir-cf' : '--cfinal';
    const isPeriod = NOTES_ONLY.test(flag) && flag !== '--afecha';

    return [
      ...['-m', '1000', '--cs', receiver, '--pv', '3', '--previsualizar', ...withPair],
      ...(command === 'ncc' && !isPeriod ? ['--ac', 'fc', '--apv', '3', '--ar', '12'] : []),
    ];
  }

  if (command.startsWith('clientes ')) {
    return flag === '--cuit-pais' ? ['--nombre', 'Ficticia', '--pais-destino', '203'] : [];
  }

  return withPair;
}

interface Place {
  /** Los argumentos de una corrida con ese valor. */
  readonly argv: (value: string) => readonly string[];
  readonly kind: Classification | undefined;
  readonly name: string;
  /** Lo que lee commander, si la opción o el argumento tiene con qué. */
  readonly parse?: (value: string) => unknown;
}

/** Los que no usa una persona. */
const INTERNAL_COMMAND = /^(__.*|storybook)$/;

function parserOf({ parseArg }: Argument | Option): Place['parse'] {
  return parseArg ? (value) => parseArg(value, undefined as never) as unknown : undefined;
}

const takesValue = (option: Option) => option.required || option.optional;

/**
 * Los comandos que registran sus opciones con la misma función que otro: solo se prueban las que ese no tiene. Va
 * escrita: un comando nuevo se prueba entero, aunque sus opciones se llamen igual.
 */
const SAME_OPTIONS_AS: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
  ...'fa fb fcea fceb fcec ra rb rc'.split(' ').map((name) => [name, ['fc']] as const),
  ...'nca ncb ncea nceb ncec nda ndb ndc ndea ndeb ndec'.split(' ').map((name) => [name, ['ncc']] as const),
  ['nce', ['nde']],
  ...'factura factura-credito-electronica recibo'.split(' ').map((name) => [name, ['fc', 'fe']] as const),
  ...'nota-credito nota-debito nota-credito-electronica nota-debito-electronica'
    .split(' ')
    .map((name) => [name, ['ncc', 'nde']] as const),
  ['programadas editar', ['fc', 'ncc', 'fe', 'nde']],
]);

/** Las opciones y los argumentos de todos los comandos. */
function placesOf(program: Command): Place[] {
  const isSame = (left: Option, right: Option) => left.flags === right.flags && left.description === right.description;

  const optionsOf = (command: Command, path: string, args: readonly string[]): Place[] => {
    const tested = (SAME_OPTIONS_AS.get(path) ?? []).flatMap(
      (name) => program.commands.find((other) => other.name() === name)?.options ?? [],
    );
    const own = command.options.filter(
      (option) => takesValue(option) && !tested.some((other) => isSame(option, other)),
    );

    return own
      .filter(({ long }) => !(NOTES_ONLY.test(long ?? '') && /^f/.test(path)))
      .map((option) => {
        const flag = option.long ?? option.flags;
        const name = `${path} ${flag}`.trim();

        return {
          argv: (value) => [...path.split(' '), ...args, ...contextOf(path, flag), flag, value],
          kind: OPTIONS_OF_COMMAND[name] ?? OPTIONS.get(flag),
          name,
          parse: parserOf(option),
        };
      });
  };

  const walk = (command: Command, path: string): Place[] => {
    const [args = []] = path === '' ? [] : commandVariants(command, path);

    return [
      ...optionsOf(command, path, args),
      ...command.registeredArguments.map((argument, index): Place => ({
        argv: (value) => [...path.split(' '), ...args.slice(0, index), value, ...args.slice(index + 1)],
        kind: ARGUMENTS.get(argument.name()),
        name: `${path} <${argument.name()}>`,
        parse: parserOf(argument),
      })),
      ...command.commands
        .filter((sub) => !INTERNAL_COMMAND.test(sub.name()))
        .flatMap((sub) => walk(sub, `${path} ${sub.name()}`.trim())),
    ];
  };

  return walk(program, '');
}

/** Las celdas de la planilla de `--cargar` que reciben un dato con más de una forma de escribirlo. */
const SPREADSHEET_CELLS: ReadonlyArray<readonly [column: string, kind: KindName]> = [
  ['Cliente', 'cuit'],
  ['Cliente', 'dni'],
  ['Monto', 'importe'],
  ['Fecha', 'fecha de un día'],
  ['Servicio desde', 'fecha de un rango'],
  ['Servicio hasta', 'fecha de un rango'],
  ['Vencimiento', 'fecha de un día'],
];

const spreadsheetPlace = ([column, kind]: (typeof SPREADSHEET_CELLS)[number]): Place => ({
  argv: (value) => {
    const row: Record<string, string> = {
      Cliente: 'consumidor final',
      Monto: '1000',
      ...(column.startsWith('Servicio') && { 'Servicio desde': TODAY, 'Servicio hasta': TODAY }),
      [column]: value,
    };
    const path = join(homedir(), 'planilla.csv');

    writeFileSync(path, `${Object.keys(row).join(';')}\r\n${Object.values(row).join(';')}`);

    return ['fc', '--cargar', path, '--cs', '--ir-cf', '--pv', '3', '--previsualizar'];
  },
  kind,
  name: `fc --cargar x.csv "${column}"`,
});

const PLACES: readonly Place[] = [
  ...SPREADSHEET_CELLS.map(spreadsheetPlace),
  ...placesOf(createProgram()),
  ...configPublicKeySchema.options.map((key): Place => ({
    argv: (value) => ['config', 'establecer', key, value],
    kind: CONFIG_KEYS[key],
    name: `config establecer ${key}`,
  })),
];

/** El archivo que acepta cada clave de config que es una ruta. */
const FILE_OF_KEY: ReadonlyArray<readonly [RegExp, string]> = [
  [/cert\./, 'cert.pem'],
  [/key\./, 'key.pem'],
  [/logo/, 'logo.png'],
];

const placesWith = (matches: (kind: KindName) => boolean) =>
  PLACES.flatMap((place) =>
    place.kind !== undefined && place.kind !== OWN && matches(place.kind) ? [{ ...place, kind: place.kind }] : [],
  );

const pem = (kind: string) => `-----BEGIN ${kind}-----\nficticio\n-----END ${kind}-----\n`;

const CONTENT: Readonly<Record<string, Buffer | string>> = {
  'cert.pem': pem('CERTIFICATE'),
  'key.pem': pem('PRIVATE KEY'),
  // La firma de un PNG, que es lo que se mira.
  'logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
};

const configPath = () => join(String(process.env.ARCLI_CONFIG_DIR), 'config.json');

/** El error del comando con esos argumentos, o vacío si anduvo. */
async function errorOf(argv: readonly string[]): Promise<string> {
  try {
    await createProgram().parseAsync(['node', 'arcli', ...argv]);

    return '';
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }

    // El de la única fila de una planilla, sin el del lote.
    const message = error.message.replace(/^[^]*\nFila 2: (columna "[^"]+": )?/, '');

    return `${message} ${error instanceof AppError ? JSON.stringify(error.details ?? '') : ''}`;
  }
}

useFreshDataDirectory();

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });

  const directory = String(process.env.ARCLI_CONFIG_DIR);
  const [cert, key] = [join(directory, 'cert.pem'), join(directory, 'key.pem')];

  writeFileSync(cert, pem('CERTIFICATE'));
  writeFileSync(key, pem('PRIVATE KEY'));
  writeFileSync(
    configPath(),
    JSON.stringify({
      cert: { testing: cert },
      cuit: '20123456786',
      email: { claveArchivo: key, servidor: 'smtp.ficticia.test', usuario: 'ana@ficticia.test' },
      key: { testing: key },
    }),
  );
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.spyOn(Socket.prototype, 'connect').mockImplementation(() => {
    throw new Error('Este test no sale a la red.');
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  process.exitCode = 0;
});

describe('cada opción, argumento y clave de config', () => {
  it('dice qué dato recibe', () => {
    const uses = Object.entries(KINDS).map(([kind, { use }]) => `- ${kind}: ${use}`);

    expect(
      PLACES.filter(({ kind }) => kind === undefined).map(({ name }) => name),
      [
        'Clasificalas en src/cli/__tests__/same-value.test.ts. Si el dato ya existe, se lee con su función:',
        ...uses,
        `Si es un dato propio (un texto, una lista cerrada), va en \`${OWN}\`.`,
      ].join('\n'),
    ).toEqual([]);
  });
});

describe('el mismo valor vale, o no, en todos los comandos', () => {
  it.each(placesWith((kind) => kind !== 'ruta'))('$name ($kind)', async ({ argv, kind, name }) => {
    const { accepts, rejects, use }: Kind = KINDS[kind];
    const [acceptedAnyway] = ACCEPTED_ANYWAY[name] ?? [];

    for (const value of accepts) {
      const error = await errorOf(argv(value));

      expect(
        LATER_ERRORS.some((later) => later.test(error)) ? '' : error,
        `\`${name}\` no acepta "${value}": leelo con ${use}. Si es de otro control, sumalo a LATER_ERRORS`,
      ).toBe('');
    }

    for (const [value, usual] of rejects.filter(([bad]) => bad !== READ_LATER[name]?.[0])) {
      const reason = REASON_OF_PLACE[name] ?? usual;
      const error = await errorOf(argv(value));

      if (value === acceptedAnyway) {
        expect(error, `\`${name}\` figura como excepción y no acepta "${value}"`).not.toContain(reason);
      } else {
        expect(error, `\`${name}\` con "${value}" no da el motivo de siempre: leelo con ${use}`).toContain(reason);
      }
    }
  });
});

describe('una ruta va a la misma carpeta en todos los comandos', () => {
  // `\\` en macOS y Linux es parte del nombre: la terminal ya sacó los escapes. En Windows separa.
  const PATHS = [
    ['~', homedir()],
    ['~/Mis archivos/x.csv', join(homedir(), 'Mis archivos/x.csv')],
    ["'~/x.csv'", join(homedir(), 'x.csv')],
    ['"/tmp/Mis archivos/x.csv"', '/tmp/Mis archivos/x.csv'],
    ['Mis\\ archivos/x.csv', 'Mis\\ archivos/x.csv'],
    ['x.csv', 'x.csv'],
  ] as const;
  const { use } = KINDS.ruta;
  const places = placesWith((kind) => kind === 'ruta').filter(({ name }) => !name.startsWith('config '));

  // Es un archivo que se arrastra: saca también los escapes, con `normalizeDroppedPath` (importar.command.test.ts).
  const DROPPED = 'comprobantes importar <archivo>';

  it.each(places.filter(({ name }) => name !== DROPPED))('$name', ({ name, parse }) => {
    expect(parse, `\`${name}\` recibe una ruta sin leerla: usá ${use}`).toBeDefined();
    expect(PATHS.map(([value]) => parse?.(value))).toEqual(PATHS.map(([, path]) => path));
  });

  it('comprobantes importar <archivo>', async () => {
    // En Windows la `\` separa carpetas: ahí no hay escapes.
    const escaped = process.platform === 'win32' ? [] : [String.raw`~/x\.csv`];

    for (const value of ['~/x.csv', "'~/x.csv'", ...escaped]) {
      expect(await errorOf(['comprobantes', 'importar', value, '--produccion'])).toMatch(
        new RegExp(`${basename(homedir())}.x\\.csv: no existe`),
      );
    }
  });

  it.each(configPublicKeySchema.options.filter((key) => CONFIG_KEYS[key] === 'ruta'))(
    'config establecer %s',
    async (key) => {
      const file = join(homedir(), 'Mis archivos', FILE_OF_KEY.find(([pattern]) => pattern.test(key))?.[1] ?? 'x');
      const saved = storedKeyOf(key).split('.');

      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, CONTENT[basename(file)] ?? '');

      for (const value of [`~/Mis archivos/${basename(file)}`, `'~/Mis archivos/${basename(file)}'`, `"${file}"`]) {
        expect(await errorOf(['config', 'establecer', key, value]), `\`${key}\` con ${value}: usá ${use}`).toBe('');

        const config = JSON.parse(readFileSync(configPath(), 'utf8')) as Record<string, unknown>;

        expect(saved.reduce<unknown>((data, part) => (data as Record<string, unknown>)[part], config)).toBe(file);
      }
    },
  );

  it('exporta en la carpeta personal y no crea una que se llama `~`', async () => {
    expect(await errorOf(['comprobantes', '--exportar', '~/ventas.csv'])).toBe('');
    expect(existsSync(join(homedir(), 'ventas.csv'))).toBe(true);
    expect(existsSync('~')).toBe(false);
  });

  it('planilla crea la suya en la carpeta personal, y --reemplazar la pisa ahí', async () => {
    const file = join(homedir(), 'modelo.csv');

    expect(await errorOf(['planilla', '~/modelo.csv'])).toBe('');
    writeFileSync(file, 'lo mío');
    expect(await errorOf(['planilla', "'~/modelo.csv'"])).not.toBe('');
    expect(await errorOf(['planilla', "'~/modelo.csv'", '--reemplazar'])).toBe('');
    expect(readFileSync(file, 'utf8')).toContain('EJEMPLO: ');
  });

  it('--cargar lee el archivo de la carpeta personal', async () => {
    writeFileSync(join(homedir(), 'venta.json'), JSON.stringify({ montoTotal: 1000 }));
    writeFileSync(join(homedir(), 'ventas.csv'), 'Cliente;Monto\r\nconsumidor final;1000');

    for (const [command, path] of [
      ['fc', '~/venta.json'],
      ['fe', '~/venta.json'],
      ['fc', '~/ventas.csv'],
      ['fc', "'~/ventas.csv'"],
    ] as const) {
      expect(await errorOf([command, '--cargar', path, '--previsualizar'])).not.toMatch(/No se pudo abrir|no existe/);
    }
  });
});
