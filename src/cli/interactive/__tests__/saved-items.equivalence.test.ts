import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { stripVTControlCharacters } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { InvoicePdfData } from '../../../modules/pdf/pdf.types';
import { pdfRenderer } from '../../../services/pdf/pdf-renderer';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { CLOCK_ASSISTANT_CONFIG } from '../../__tests__/clock.fixture';
import { dataDirectory } from '../../data-directory';
import { openLocalItems } from '../../local-clients';
import { runFileLoadFlow } from '../file-load.flow';
import { createInteractiveSession } from '../session';

import { splitCommand } from './equivalent-command.parse';
import {
  EMIT_WITH_PDF,
  expectFinished,
  invoiceFlow,
  NO_EMAIL,
  NO_OPTIONALS,
  noteFlow,
  receiptFlow,
  runAssistant,
  runCommand,
  useOnePathFixture,
} from './one-path.fixture';
import type { Steps } from './one-path.prompts';
import { TAB } from './script';

/*
 * Con un ítem guardado elegido en el asistente, el comando equivalente (con `@`) tiene que mandar a ARCA la misma
 * solicitud, guardar el mismo registro y darle al PDF lo mismo. Se corre el programa entero, por las dos entradas.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});
vi.mock('../prompts', async (original) =>
  (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>()),
);

const profile = useOnePathFixture();
/** Con el emisor cargado, el PDF no lo pregunta. */
const CONFIG = {
  ...CLOCK_ASSISTANT_CONFIG,
  emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Ana Gomez' },
};

const ITEM = [
  [/^Ítem 1:/, 'Remera'],
  [/^Cantidad:/, '2'],
  [/^Ítem 2:/, 'Listo'],
  [/^Importe total de/, 'Confirmar'],
] as const satisfies Steps;
const PDF_QUESTIONS: Steps = [
  [/Nombre o razón social/, ''],
  [/Domicilio del receptor/, ''],
  [/Condición de venta/, 'Omitir'],
];
const AMOUNT = [/Monto total|Monto de la nota/, TAB] as const;
const RECEIVER: Steps = [
  [/A quién/, 'Con CUIT'],
  [/CUIT del receptor/, '30-70996581-2'],
  [/Condición frente al IVA/, 'Responsable inscripto'],
];

const FAMILIES: ReadonlyArray<
  readonly [
    string,
    {
      readonly flow: () => Promise<unknown>;
      readonly shortcut: string;
      readonly steps: Steps;
      readonly after?: Steps;
      readonly pdf?: Steps;
    },
  ]
> = [
  [
    'Factura A, con IVA',
    {
      flow: invoiceFlow,
      shortcut: 'fa',
      steps: [
        [/comprobante/, 'Factura A'],
        ...RECEIVER,
        [/Qué estás facturando/, 'Productos'],
        AMOUNT,
        ...ITEM,
        NO_OPTIONALS,
      ],
    },
  ],
  [
    'Factura C',
    {
      flow: invoiceFlow,
      shortcut: 'fc',
      steps: [
        [/comprobante/, 'Factura C'],
        [/A quién/, 'Consumidor final'],
        [/Qué estás facturando/, 'Productos'],
        AMOUNT,
        ...ITEM,
        NO_OPTIONALS,
      ],
    },
  ],
  [
    'Factura de crédito electrónica A',
    {
      flow: invoiceFlow,
      shortcut: 'fcea',
      after: [[/Guardamos el CBU/, 'No']],
      steps: [
        [/comprobante/, 'Factura de crédito electrónica A'],
        ...RECEIVER,
        [/Qué estás facturando/, 'Productos'],
        AMOUNT,
        [/^Ítem 1:/, 'Remera'],
        [/^Cantidad:/, '400'],
        [/^Ítem 2:/, 'Listo'],
        [/^Importe total de/, 'Confirmar'],
        [/^CBU/, '0110599520000012345678'],
        [/Alias del CBU/, ''],
        NO_OPTIONALS,
      ],
    },
  ],
  [
    'Recibo C',
    {
      flow: receiptFlow,
      shortcut: 'rc',
      steps: [
        [/Qué recibo/, 'Recibo C'],
        [/A quién le hacés el recibo/, 'Consumidor final'],
        [/Qué estás cobrando/, 'Productos'],
        AMOUNT,
        ...ITEM,
        NO_OPTIONALS,
      ],
    },
  ],
  [
    'Nota de crédito C por período',
    {
      flow: noteFlow('credito'),
      shortcut: 'ncc',
      steps: [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura C'],
        [/A qué la asociamos/, 'A un período'],
        [/Período desde/, '01/10/2026'],
        [/Período hasta/, '31/10/2026'],
        [/A quién va la nota/, 'Consumidor final'],
        [/Qué concepto ajusta la nota/, 'Productos'],
        AMOUNT,
        ...ITEM,
        NO_OPTIONALS,
      ],
    },
  ],
  [
    'Factura E',
    {
      flow: invoiceFlow,
      shortcut: 'fe',
      pdf: [], // La E ya tiene el nombre y el domicilio del cliente.
      steps: [
        [/comprobante/, 'Factura de exportación E'],
        [/cliente del exterior/, 'ACME LLC'],
        [/Domicilio/, '123 Main St'],
        [/País de destino/, '212'],
        [/ID impositivo/, ''],
        [/Qué exportás/, 'Servicios'],
        [/Moneda del comprobante/, 'Pesos'],
        ...ITEM,
        [/Forma de pago/, 'Transferencia Internacional'],
        [/Fecha de pago/, ''],
        NO_OPTIONALS,
      ],
    },
  ],
];

/** Lo que quedó guardado de lo emitido, leído de la base del entorno; después se borra, para la otra corrida. */
function takeRecords(): unknown[] {
  const directory = dataDirectory();

  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((name) => /comprobantes[^/]*\.db$/.test(name))
    .flatMap((name) => {
      const path = join(directory, name);
      const database = new DatabaseSync(path);
      const tables = database
        .prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name")
        .all() as Array<{ name: string }>;
      const rows = tables.map(({ name: table }) => [table, database.prepare(`select * from "${table}"`).all()]);

      database.close();
      rmSync(path);

      return rows;
    });
}

/** Sin cuándo se guardó ni los ids, que cambian en cada corrida. */
const withoutTimes = (records: unknown): unknown =>
  JSON.parse(JSON.stringify(records, (key, value: unknown) => (/_at$|^id$|^fecha_hora/.test(key) ? undefined : value)));

const render = vi.fn<(data: InvoicePdfData) => Promise<{ bytes: Uint8Array; missingCharacters: [] }>>(async () => ({
  bytes: new Uint8Array([1]),
  missingCharacters: [],
}));

beforeEach(() => {
  render.mockClear();
  profile.writeConfig(profile.configWith(profile.healthy, CONFIG));
});

describe('un ítem guardado y su comando equivalente', () => {
  it.each(FAMILIES)(
    '%s: misma solicitud, registro y PDF',
    async (_name, { after = [], flow, pdf = PDF_QUESTIONS, shortcut, steps }) => {
      vi.spyOn(pdfRenderer, 'render').mockImplementation(render as never);
      await openLocalItems({ copias: false, cuit: PROFILE_CUIT }).store.create({
        alias: 'remera',
        descripcion: 'Remera lisa',
        moneda: 'PES',
        precio: 15000,
        unidad: 'unidad',
      });

      const all = [...steps, EMIT_WITH_PDF, ...pdf, NO_EMAIL, ...after];
      const assistant = await runAssistant(flow, { steps: all });

      expectFinished(assistant, all);

      const assistantRecords = takeRecords();
      const line = stripVTControlCharacters([...assistant.before, ...assistant.after].join(''))
        .split('\n')
        .findLast((candidate) => candidate.includes(`arcli ${shortcut} `))
        ?.trim();

      expect(line).toContain('@remera|');

      const [, ...args] = splitCommand(line?.slice(line.indexOf('arcli ')) ?? '', 'linux');
      // El comando que se ofrece es el de emitir: el PDF se pide con `--pdf`.
      const command = await runCommand([...args, '--pdf'], { steps: [] });

      expectFinished(command, []);
      expect(assistant.requests).toHaveLength(1);
      expect(command.requests).toEqual(assistant.requests);
      expect(JSON.stringify(assistantRecords)).toContain('Remera lisa');
      expect(withoutTimes(takeRecords())).toEqual(withoutTimes(assistantRecords));
      expect(render).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(render.mock.calls[0]?.[0])).toContain('Remera lisa');
      expect(render.mock.calls[1]?.[0]).toEqual(render.mock.calls[0]?.[0]);
    },
  );
});

describe('"Cargar un archivo" con un ítem guardado', () => {
  it('elegido al editar, otra edición de otro dato conserva el vínculo y se anota el último uso', async () => {
    const items = openLocalItems({ copias: false, cuit: PROFILE_CUIT }).store;

    await items.create({ descripcion: 'Remera lisa', moneda: 'PES', precio: 15000, unidad: 'unidad' });

    const path = join(profile.temporaryDirectory('arcli-archivo-'), 'factura.json');

    writeFileSync(path, JSON.stringify({ concepto: 'productos', ivaReceptor: 'consumidor-final', montoTotal: 1500 }));

    const steps: Steps = [
      [/Qué comprobante querés emitir/, 'Facturas'],
      [/Qué factura/, 'Factura C'],
      [/archivo/i, path],
      [/Emitimos/, 'No, editar datos'],
      [/^¿Qué datos cambiamos/, ['Monto total']],
      AMOUNT,
      ...ITEM,
      [/Emitimos/, 'No, editar datos'],
      [/^¿Qué datos cambiamos/, ['Concepto']],
      [/Qué estás facturando/, 'Servicios'],
      [/Emitimos/, 'Sí, emitir ahora'],
    ];
    const run = await runAssistant(() => runFileLoadFlow(createInteractiveSession({})), { steps });

    expectFinished(run, steps);
    expect(run.requests).toEqual([expect.objectContaining({ Concepto: 2, ImpTotal: 30000 })]);
    expect((await items.list())[0]?.lastUsedAt).toEqual(expect.any(String));
  });
});
