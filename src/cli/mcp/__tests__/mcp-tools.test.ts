import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { storedItem } from '../../../modules/items/__tests__/items.fixtures';
import { serializeItemList } from '../../../modules/items/items.presenter';
import type { StoredPending } from '../../../modules/pending/pending-store';
import { serializeScheduled } from '../../../modules/pending/scheduled.presenter';
import { commandAnswer } from '../mcp-answer';
import type { ArcliCall } from '../mcp-tool';
import { MCP_TOOLS } from '../mcp-tools';

const SCHEDULED = {
  contexto: {
    programada: {
      huella: 'x',
      para: '2027-01-31',
      serie: { id: 'serie', mes: 0, primero: { fecha: '2027-01-31' } },
      venta: 'x',
    },
  },
  creadoEl: '2026-11-18T15:00:00.000Z',
  enviadoAntes: false,
  estado: 'programado',
  id: '1a2b3c4d-0000-4000-8000-000000000001',
  intento: 0,
  moneda: 'PES',
  origen: 'cola',
  puntoVenta: 3,
  receptor: '30709965812',
  servicio: 'wsfe',
  tipo: 11,
  totalCentavos: 100_000,
} as const satisfies StoredPending;

const PREVIEW = { concepto: 'servicios', montoTotal: 1000, tipoDocumento: 'consumidor-final' };

/** Todas las herramientas de nivel directo, con el comando que corre cada una y un `--json` de verdad de ese comando. */
const TOOLS: ReadonlyArray<{
  readonly args: readonly string[];
  readonly file?: unknown;
  /** El caso de la salida dorada, o la salida. */
  readonly golden: object | string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly name: string;
  readonly saves?: true;
}> = [
  { args: ['resumen', '--anterior'], golden: 'resumen', input: { anterior: true }, name: 'resumen' },
  {
    args: [
      ...['comprobantes', 'fc', '--periodo=11/2026', '--desde=-7', '--hasta=hoy', '--pv=3', '--cliente=acme'],
      '--recibidos',
    ],
    golden: 'comprobantes',
    input: {
      cliente: 'acme',
      desde: '-7',
      hasta: 'hoy',
      periodo: '11/2026',
      puntoVenta: 3,
      recibidos: true,
      tipo: 'fc',
    },
    name: 'comprobantes',
  },
  {
    args: ['consultar', 'nca', '12', '--pv=3'],
    golden: 'consultar-nca',
    input: { numero: 12, puntoVenta: 3, tipo: 'nca' },
    name: 'consultar_comprobante',
    saves: true,
  },
  { args: ['padron', '30709965812'], golden: 'padron', input: { cuit: '30-70996581-2' }, name: 'consultar_cuit' },
  { args: ['monotributo'], golden: 'monotributo', input: {}, name: 'categorias_monotributo' },
  { args: ['estado'], golden: 'estado', input: {}, name: 'estado_arca' },
  {
    args: ['items', '@remera'],
    golden: serializeItemList([storedItem({ alias: 'remera' })]),
    input: { texto: 'remera' },
    name: 'items',
  },
  { args: ['pendientes'], golden: 'pendientes', input: { conDatosDeClientes: true }, name: 'pendientes' },
  {
    args: ['programadas'],
    golden: {
      avisos: [],
      programadas: [
        serializeScheduled({ environment: 'testing', issuer: { cuit: '20111111112' }, pending: SCHEDULED }),
      ],
      salenSolas: false,
    },
    input: { conDatosDeClientes: true },
    name: 'programadas',
  },
  {
    args: ['fc', '--previsualizar'],
    file: PREVIEW,
    golden: 'ncc-previsualizar',
    input: { comprobante: PREVIEW, tipo: 'fc' },
    name: 'previsualizar_comprobante',
  },
];

const tool = (name: string) => {
  const found = MCP_TOOLS.find((candidate) => candidate.name === name);

  if (found?.level !== 'directo') throw new Error(`No está la herramienta ${name}.`);

  return found;
};

const prepare = (name: string, input: object): ArcliCall => tool(name).prepare({ entorno: 'testing', ...input });

/** La salida estándar de un caso de la salida dorada del `--json`. */
function golden(name: object | string): unknown {
  if (typeof name === 'object') return name;

  const text = readFileSync(join('src/cli/__tests__/__golden__', `${name}.txt`), 'utf8');

  return JSON.parse(text.slice(text.indexOf('--- stdout ---') + 14, text.indexOf('--- stderr ---')));
}

const answered = (call: ArcliCall, output: unknown): string =>
  commandAnswer(call, { code: 0, stderr: '', stdout: JSON.stringify(output) }).content[0]?.text ?? '';

describe('la lista', () => {
  it('es exactamente esta, y las que emiten o guardan piden confirmación', () => {
    expect(MCP_TOOLS.map(({ level, name }) => ({ level, name }))).toEqual([
      ...TOOLS.map(({ name }) => ({ level: 'directo', name })),
      { level: 'emite', name: 'emitir_comprobante' },
      { level: 'emite', name: 'reintentar_pendiente' },
      { level: 'emite', name: 'editar_programada' },
      ...[
        'cancelar_programada',
        'importar_comprobantes',
        'agregar_cliente',
        'editar_cliente',
        'cambiar_configuracion',
        'agregar_item',
        'editar_item',
        'cambiar_precios',
      ].map((name) => ({
        level: 'con-confirmacion',
        name,
      })),
    ]);
    expect(MCP_TOOLS.flatMap((each) => (each.level === 'directo' && each.saves ? [each.name] : []))).toEqual(
      TOOLS.filter(({ saves }) => saves).map(({ name }) => name),
    );
  });

  // Los argumentos exactos: un comando o un flag que emita, guarde o exporte se ve acá.
  it.each(TOOLS)('$name corre `arcli $args`', ({ args, file, input, name }) => {
    expect(prepare(name, input)).toMatchObject({ args: [...args, '--testing', '--json'], environment: 'testing' });
    expect(prepare(name, input).file).toEqual(file);
    expect(prepare(name, { ...input, entorno: 'produccion' }).args).toContain('--produccion');
  });

  it.each(TOOLS)('$name pide el entorno y no acepta otras claves', ({ input, name }) => {
    expect(() => tool(name).prepare(input)).toThrow(/entorno/);
    expect(() => prepare(name, { ...input, todoImportado: true })).toThrow('La clave "todoImportado" no existe.');
    expect(() => prepare(name, { ...input, exportar: 'x.csv' })).toThrow('La clave "exportar" no existe.');
  });
});

describe('un valor no puede ser un flag', () => {
  const VALUES = ['--emitir', '-m', '-', '--', 'acme\n--emitir', 'acme\r', 'a\u2028b', 'a\0b', '', 'x'.repeat(101)];

  it.each(['cliente', 'desde', 'hasta', 'periodo'].flatMap((key) => VALUES.map((value) => ({ key, value }))))(
    'comprobantes: $key $value',
    ({ key, value }) => {
      expect(() => prepare('comprobantes', { [key]: value })).toThrow('tiene que ser un texto de una línea');
    },
  );

  it.each([
    ['comprobantes', { tipo: '--exportar' }],
    ['comprobantes', { puntoVenta: '3' }],
    ['consultar_comprobante', { numero: -1, tipo: 'fc' }],
    ['consultar_comprobante', { numero: 1.5, tipo: 'fc' }],
    ['consultar_cuit', { cuit: '--emitir' }],
    ['previsualizar_comprobante', { comprobante: PREVIEW, tipo: 'fe' }],
    ['previsualizar_comprobante', { comprobante: PREVIEW, tipo: 'fcea' }],
  ])('%s con %j', (name, input) => {
    expect(() => prepare(name, input)).toThrow();
  });

  it.each([
    'aliasCbu',
    'anulacion',
    'asunto',
    'cbu',
    'cuenta',
    'email',
    'emitir',
    'guardarCliente',
    'pdf',
    'previsualizar',
    'transferencia',
  ])('la vista previa no acepta `%s`', (key) => {
    expect(() =>
      prepare('previsualizar_comprobante', { comprobante: { ...PREVIEW, [key]: true }, tipo: 'fc' }),
    ).toThrow(`La clave "comprobante.${key}" no existe`);
  });
});

describe('lo que sale', () => {
  /** El mismo JSON, con un campo nuevo en cada objeto. */
  const planted = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(planted);
    if (typeof value !== 'object' || value === null) return value;

    return {
      ...Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, planted(inner)])),
      campoNuevo: 'NO SALE',
      Opcionales: [{ Id: '2101', Valor: 'NO SALE' }],
      opcionales: [{ id: '2101', valor: 'NO SALE' }],
    };
  };

  it.each(TOOLS)('$name: un campo que no está en la lista no sale', ({ golden: name, input, name: toolName }) => {
    const call = prepare(toolName, input);
    const output = golden(name);

    expect(JSON.stringify(planted(output))).toContain('NO SALE');
    expect(answered(call, planted(output))).toBe(answered(call, output));
    expect(answered(call, output)).not.toContain('UNEXPECTED_ERROR');
  });

  it('comprobantes: de quién es cada uno, solo si se pide', () => {
    const output = golden('comprobantes');
    const hidden = answered(prepare('comprobantes', {}), output);
    const shown = answered(prepare('comprobantes', { conDatosDeClientes: true }), output);

    for (const key of ['receptor', 'numeroDocumento', 'tipoDocumento', 'cliente', 'emisor']) {
      expect(hidden).not.toContain(`"${key}"`);
    }

    expect(shown).toContain('"receptor"');
    expect(answered(prepare('comprobantes', { soloTotales: true }), output)).not.toContain('"comprobantes"');
  });

  it('resumen: la estimación pasa entera', () => {
    const proyeccion = {
      categoria: 'E',
      mesDelTope: '2026-11',
      mesesPromediados: 6,
      promedioMensual: 3_000_000,
      resultado: 'se-pasa',
      total: 36_000_000,
    };

    expect(JSON.parse(answered(prepare('resumen', {}), { completo: true, proyeccion }))).toMatchObject({ proyeccion });
  });

  it('resumen: contra un año antes pasa entero y el mejor cliente, sin decir quién es', () => {
    const comparacion = {
      aviso: 'Lo de un año antes sale de lo guardado.',
      clientesNuevos: 1,
      diferencia: 100,
      faltantes: [{ comando: 'arcli consultar fc 2 --pv 3', motivo: 'numeracion' }],
      motivo: null,
      periodo: { desde: '2025-01-01', hasta: '2025-11-18' },
      porcentaje: 50,
      total: 200,
    };
    const mejorCliente = {
      nombre: 'ACME S.A.',
      numeroDocumento: 30711111111,
      porcentaje: 75,
      tipoDocumento: 80,
      total: 225,
    };
    const shown = JSON.parse(answered(prepare('resumen', {}), { comparacion, completo: true, mejorCliente })) as object;

    expect(shown).toMatchObject({ comparacion });
    expect(shown).toHaveProperty('mejorCliente', { porcentaje: 75, total: 225 });
  });

  it('resumen: quien afirma que está todo importado es la persona', () => {
    const missing = { comando: 'arcli resumen --todo-importado', detalle: null, motivo: 'sin-confirmar' };
    const call = prepare('resumen', {});

    expect(answered(call, { completo: false, faltantes: [missing] })).toContain('lo afirma la persona, no la IA');
    expect(answered(call, { completo: true, faltantes: [] })).not.toContain('comoConfirmar');
  });
});
