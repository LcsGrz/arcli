import type { Command } from 'commander';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import type { VoucherShortcut } from '../../../modules/billing/billing.types';
import { VOUCHER_KIND_MAP } from '../../../modules/billing/voucher-kind-map';
import { EXPORT_VOUCHER_KINDS, isExportNote } from '../../../modules/export/export.kinds';
import { stripAnsi } from '../../../ui';
import { argsForKind } from '../../__tests__/voucher-args.fixture';
import { createProgram } from '../../program';

import {
  CLIENT_CUIT,
  E_NOTE,
  emissionCalls,
  FC,
  FE,
  type Run,
  runBilling,
  runExport,
  type RunOptions,
  useEmissionSequence,
  writeInput,
} from './emission-sequence.fixture';

/**
 * `--revisar` en cada comando de comprobante: revisa lo que se cargaría (un lote de `--cargar`, un objeto o los flags)
 * con la misma validación que antes de emitir, y no emite nada. Arriba, un resumen (válidos, con avisos, con errores);
 * después, cada comprobante con su índice, su código y su mensaje. Con `--json`:
 * `{ resumen: { validos, conAvisos, conErrores }, comprobantes: [{ indice, estado, avisos, errores }] }`. Sale con 0 si
 * no hay errores (los avisos no son errores) y, si los hay, con el exit code de un lote inválido (1).
 *
 * Lo marcado con `Propuesta:` lo aprobó quien mantiene el proyecto.
 */

vi.mock('../../spinner', () => ({ startSpinner: () => null }));
// Las preguntas: si `--revisar` preguntara algo, la secuencia falla con "el test no respondió".
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));
// La vista del lote es para elegir qué emitir: revisar no la abre.
vi.mock('../../interactive/batch-review', () => ({
  reviewBatch: async () => {
    throw new Error('--revisar no abre la vista del lote');
  },
  reviewBatchResult: async () => {
    throw new Error('--revisar no abre la vista del resultado');
  },
}));

useEmissionSequence();

const example = (file: string) => fileURLToPath(new URL(`../../../../ejemplos/${file}`, import.meta.url));

/** Propuesta: los estados, en kebab-case como los demás valores del `--json` (`consumidor-final`). */
type ReviewState = 'con-avisos' | 'con-errores' | 'valido';

interface ReviewError {
  readonly codigo: string;
  readonly error: string;
  readonly sugerencia: string | null;
}

interface Review {
  readonly comprobantes: ReadonlyArray<{
    readonly avisos: readonly string[];
    readonly errores: readonly ReviewError[];
    readonly estado: ReviewState;
    readonly indice: number;
  }>;
  readonly resumen: { readonly conAvisos: number; readonly conErrores: number; readonly validos: number };
}

const program = createProgram();

/** Los comandos de comprobante: los que cargan un archivo. */
const voucherCommands = program.commands.filter((command) =>
  command.options.some((option) => option.long === '--cargar'),
);

function revisarOf(command: Command | undefined) {
  return command?.options.find((option) => option.long === '--revisar');
}

/** Sin el flag, commander corta el proceso: que el test diga por qué falla. */
function expectRevisarFlag(name: string): void {
  const command = program.commands.find((candidate) => candidate.name() === name);

  expect(revisarOf(command), `\`arcli ${name}\` no tiene --revisar`).toBeDefined();
}

async function reviewBilling(
  args: readonly string[],
  options: NonNullable<Parameters<typeof runBilling>[1]> = {},
): Promise<Run> {
  expectRevisarFlag('fc');

  return runBilling([...args, '--revisar'], options);
}

const exitOf = (run: Run) => run.events.at(-1);

/** La revisión del `--json`: un solo objeto en stdout, también si hay errores. */
function reviewOf(run: Run): Review {
  expect(run.stdout, `stdout no trae un objeto JSON (${run.events.join(' | ')})`).toMatch(/^\s*\{/);

  return JSON.parse(run.stdout) as Review;
}

const arcaCalls = (run: Run) => run.events.filter((text) => text.startsWith('ARCA '));

/** El texto sin colores, sin los bordes de los recuadros y con los espacios y saltos de línea de a uno. */
const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎╭╮╰╯─━┌┐└┘\s]+/g, ' ');
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Lo que tiene mal cada uno de `ejemplos/lote-con-errores.json` (el #1 y el #5 son válidos), como en example-batches. */
const EXPECTED_ERRORS: ReadonlyArray<readonly [indice: number, fragmento: string]> = [
  [2, 'el dígito verificador no coincide'],
  [3, 'El monto debe ser mayor a 0'],
  [4, 'El monto debe ser mayor a 0'],
  [6, 'La factura C requiere documento del receptor'],
  [7, 'Tipo de documento tiene un valor no soportado'],
  [8, 'está fuera de rango para la factura C'],
  [9, 'La clave "importe" no existe'],
  [10, 'IVA receptor tiene un valor no soportado'],
];

const VALID = { estado: 'valido', avisos: [], errores: [] } as const;

const C_INVOICE = {
  concepto: 'servicios',
  ivaReceptor: 'consumidor-final',
  montoTotal: 1000,
  tipoDocumento: 'consumidor-final',
};
/** Una semana después del reloj de la secuencia (18/11/2026): ARCA la acepta, y ARCLI avisa que es futura. */
const FUTURE_DATE = { fechaComprobante: '25/11/2026' };

describe('--revisar con ejemplos/lote-con-errores.json', () => {
  it('con --json: el resumen y cada comprobante con su estado y sus errores, sin emitir, y sale con 1', async () => {
    const run = await reviewBilling(['--cargar', example('lote-con-errores.json')], { json: true });
    const errors = new Map(EXPECTED_ERRORS);

    expect(reviewOf(run)).toEqual({
      comprobantes: Array.from({ length: 10 }, (_, position) => {
        const indice = position + 1;
        const fragment = errors.get(indice);

        return fragment === undefined
          ? { indice, ...VALID }
          : {
              avisos: [],
              errores: [
                expect.objectContaining({
                  codigo: 'INPUT_VALIDATION_ERROR',
                  error: expect.stringContaining(fragment),
                }),
              ],
              estado: 'con-errores',
              indice,
            };
      }),
      resumen: { conAvisos: 0, conErrores: 8, validos: 2 },
    });
    expect(emissionCalls(run)).toEqual([]);
    expect(exitOf(run)).toBe('fin: exit 1');
  });

  it('con --json: las claves son contrato (docs/input-output.md)', async () => {
    const { comprobantes, ...rest } = reviewOf(
      await reviewBilling(['--cargar', example('lote-con-errores.json')], { json: true }),
    );
    const keys = (value: object) => Object.keys(value).sort();

    expect(keys({ comprobantes, ...rest })).toEqual(['comprobantes', 'resumen']);
    expect(keys(rest.resumen)).toEqual(['conAvisos', 'conErrores', 'validos']);
    expect(comprobantes.map(keys)).toEqual(comprobantes.map(() => ['avisos', 'errores', 'estado', 'indice']));
    // Propuesta: cada error con las claves de un ítem de BATCH_VALIDATION_ERROR, sin `indice` (ya está afuera).
    expect(comprobantes.flatMap(({ errores }) => errores.map(keys))).toEqual(
      EXPECTED_ERRORS.map(() => ['codigo', 'error', 'sugerencia']),
    );
  });

  it('en texto, en una terminal: arriba el resumen y después cada error con su índice, código y mensaje, sin preguntar ni emitir', async () => {
    const run = await reviewBilling(['--cargar', example('lote-con-errores.json')], { tty: true });
    const text = plain(run.stdout);
    // Propuesta: el resumen con las palabras del resultado del lote.
    const summary = ['2 de 10 son válidos.', '8 tienen errores: #2 a #4 y #6 a #10.'];

    for (const line of summary) {
      expect(text).toContain(line);
    }

    const details = text.slice(Math.max(...summary.map((line) => text.indexOf(line) + line.length)));

    for (const [indice, fragment] of EXPECTED_ERRORS) {
      // El índice, después el código y el mensaje, sin otro `#n` en el medio.
      expect(details).toMatch(
        new RegExp(`#${indice}\\b(?:(?!#\\d).)*?INPUT_VALIDATION_ERROR(?:(?!#\\d).)*?${escapeRegExp(fragment)}`),
      );
    }

    expect(emissionCalls(run)).toEqual([]);
    expect(run.events.filter((text) => text.startsWith('pregunta'))).toEqual([]);
    expect(exitOf(run)).toBe('fin: exit 1');
  });
});

describe('--revisar con un lote sin errores', () => {
  it('ejemplos/lote-facturas.json: los 3 válidos, sin emitir, y sale con 0', async () => {
    const run = await reviewBilling(['--cargar', example('lote-facturas.json')], { json: true });

    expect(reviewOf(run)).toEqual({
      comprobantes: [1, 2, 3].map((indice) => ({ indice, ...VALID })),
      resumen: { conAvisos: 0, conErrores: 0, validos: 3 },
    });
    expect(emissionCalls(run)).toEqual([]);
    expect(exitOf(run)).toBe('fin: exit 0');
  });

  it('un aviso no es un error: cuenta en conAvisos (no en validos) y sale con 0', async () => {
    const file = writeInput([C_INVOICE, { ...C_INVOICE, ...FUTURE_DATE }, C_INVOICE]);
    const run = await reviewBilling(['--cargar', file], { json: true });

    expect(reviewOf(run)).toEqual({
      comprobantes: [
        { indice: 1, ...VALID },
        { avisos: [expect.stringContaining('es futura')], errores: [], estado: 'con-avisos', indice: 2 },
        { indice: 3, ...VALID },
      ],
      // Propuesta: los tres grupos no se pisan y suman el total, como `estado`.
      resumen: { conAvisos: 1, conErrores: 0, validos: 2 },
    });
    expect(exitOf(run)).toBe('fin: exit 0');
  });

  it('en texto: el resumen dice cuántos tienen avisos y el aviso sale con su índice', async () => {
    const file = writeInput([C_INVOICE, { ...C_INVOICE, ...FUTURE_DATE }, C_INVOICE]);
    const text = plain((await reviewBilling(['--cargar', file], {})).stdout);

    expect(text).toContain('2 de 3 son válidos.');
    expect(text).toContain('1 tiene avisos: #2.');
    expect(text.slice(text.indexOf('1 tiene avisos: #2.') + 1)).toMatch(/#2\b(?:(?!#\d).)*?es futura/);
  });
});

describe('--revisar nunca emite', () => {
  it('aunque cada comprobante del archivo diga "emitir": true', async () => {
    const file = writeInput([1, 2].map(() => ({ ...C_INVOICE, emitir: true })));
    const run = await reviewBilling(['--cargar', file], { json: true });

    expect(reviewOf(run).resumen).toEqual({ conAvisos: 0, conErrores: 0, validos: 2 });
    expect(emissionCalls(run)).toEqual([]);
    expect(exitOf(run)).toBe('fin: exit 0');
  });

  it('con emitir por defecto en la config y en una terminal: no pregunta ni emite', async () => {
    const run = await reviewBilling(['--cargar', example('lote-facturas.json')], {
      config: { output: { emitirPorDefecto: true } },
      tty: true,
    });

    expect(plain(run.stdout)).toContain('3 de 3 son válidos.');
    expect(emissionCalls(run)).toEqual([]);
    expect(run.events.filter((text) => text.startsWith('pregunta'))).toEqual([]);
    expect(exitOf(run)).toBe('fin: exit 0');
  });
});

describe('--revisar con un solo comprobante (un objeto, no un array)', () => {
  it('válido: la misma forma, con un comprobante en el índice 1, y sale con 0', async () => {
    const run = await reviewBilling(['--cargar', writeInput(C_INVOICE)], { json: true });

    // Propuesta: la misma forma que un lote, para que un script lea siempre lo mismo.
    expect(reviewOf(run)).toEqual({
      comprobantes: [{ indice: 1, ...VALID }],
      resumen: { conAvisos: 0, conErrores: 0, validos: 1 },
    });
    expect(exitOf(run)).toBe('fin: exit 0');
  });

  it('con un error: el error del comprobante en `errores`, no como error del comando, y sale con 1', async () => {
    const run = await reviewBilling(['--cargar', writeInput({ ...C_INVOICE, montoTotal: -500 })], { json: true });

    expect(reviewOf(run)).toEqual({
      comprobantes: [
        {
          avisos: [],
          errores: [
            expect.objectContaining({
              codigo: 'INPUT_VALIDATION_ERROR',
              error: expect.stringContaining('El monto debe ser mayor a 0'),
            }),
          ],
          estado: 'con-errores',
          indice: 1,
        },
      ],
      resumen: { conAvisos: 0, conErrores: 1, validos: 0 },
    });
    expect(emissionCalls(run)).toEqual([]);
    expect(exitOf(run)).toBe('fin: exit 1');
  });

  it('con un error, en texto: el título es el de un comprobante, no el de un lote', async () => {
    const run = await reviewBilling(['--cargar', writeInput({ ...C_INVOICE, montoTotal: -500 })], { tty: true });
    const text = plain(run.stdout);

    expect(text).toContain('REVISIÓN DEL COMPROBANTE');
    expect(text).not.toContain('REVISIÓN DEL LOTE');
  });
});

describe('--revisar con flags que no van juntos', () => {
  // Propuesta: `--revisar` es otro modo, como `--emitir` y `--previsualizar`: no se combina con ninguno de los dos.
  const CONFLICTS = [
    ['fc', '--emitir'],
    ['fc', '--previsualizar'],
    ['fe', '--emitir'],
    ['fe', '--previsualizar'],
    // Los que solo sirven al emitir: tampoco se ignoran.
    ['fc', '--exportar-pdf'],
    ['fc', '--pdf'],
    ['fc', '--guardar-cliente'],
    ['fe', '--exportar-pdf'],
    ['fe', '--pdf'],
    ['fe', '--guardar-cliente'],
  ] as const;

  it.each(CONFLICTS)(
    '%s --revisar %s: error de entrada que nombra los dos, sin llamar a ARCA',
    async (shortcut, flag) => {
      expectRevisarFlag(shortcut);

      const run =
        shortcut === 'fc'
          ? await runBilling([...FC, '--revisar', flag], { json: true })
          : await runExport([...FE, '--revisar', flag], { json: true });

      expect(run.events).toContain('error: INPUT_VALIDATION_ERROR');

      const { error } = JSON.parse(run.stderr) as { readonly error: string };

      expect(error).toContain('`--revisar`');
      expect(error).toContain(`\`${flag}\``);
      expect(arcaCalls(run)).toEqual([]);
      expect(run.stdout).toBe('');
    },
  );
});

describe('paridad: cada comando de comprobante tiene --revisar', () => {
  it('todo comando con --cargar muestra --revisar en su ayuda', () => {
    expect(voucherCommands.length).toBeGreaterThan(10);
    expect(
      voucherCommands.filter((command) => revisarOf(command)?.hidden !== false).map((command) => command.name()),
    ).toEqual([]);
  });

  interface Family {
    readonly name: string;
    readonly run: (extra: readonly string[], options: RunOptions) => Promise<Run>;
  }

  /** Un comprobante válido de cada tipo de A, B, C, FCE y E, notas incluidas (como preview-never-emits). */
  const FAMILIES: readonly Family[] = [
    ...Object.values(VOUCHER_KIND_MAP).map((kind) => {
      const [shortcut, ...args] = argsForKind(kind, CLIENT_CUIT);
      const issued =
        kind.isElectronicCredit || kind.letter === 'a' ? { documentNumber: CLIENT_CUIT, documentTypeCode: 80 } : {};

      return {
        name: kind.shortcut,
        run: (extra: readonly string[], options: RunOptions) =>
          runBilling([...args, ...extra], { ...options, issued, shortcut: shortcut as VoucherShortcut }),
      };
    }),
    ...EXPORT_VOUCHER_KINDS.map((kind) => ({
      name: kind.shortcut,
      run: (extra: readonly string[], options: RunOptions) =>
        runExport([...(isExportNote(kind) ? E_NOTE : FE), ...extra], { ...options, kind }),
    })),
  ];

  describe.each(FAMILIES)('$name', ({ name, run }) => {
    it('válido: un comprobante válido, sin emitir, y sale con 0', async () => {
      expectRevisarFlag(name);

      const result = await run(['--revisar'], { json: true });

      expect(reviewOf(result)).toEqual({
        comprobantes: [{ indice: 1, ...VALID }],
        resumen: { conAvisos: 0, conErrores: 0, validos: 1 },
      });
      expect(emissionCalls(result)).toEqual([]);
      expect(exitOf(result)).toBe('fin: exit 0');
    });

    it('con una fecha que ARCA no acepta: un comprobante con errores, sin emitir, y sale con 1', async () => {
      expectRevisarFlag(name);

      const result = await run(['--fecha', '01/01/2026', '--revisar'], { json: true });

      expect(reviewOf(result)).toMatchObject({
        comprobantes: [{ estado: 'con-errores', indice: 1 }],
        resumen: { conAvisos: 0, conErrores: 1, validos: 0 },
      });
      expect(emissionCalls(result)).toEqual([]);
      expect(exitOf(result)).toBe('fin: exit 1');
    });
  });
});

describe('docs/input-output.md', () => {
  const doc = readFileSync(new URL('../../../../docs/input-output.md', import.meta.url), 'utf8');

  it('documenta la salida --json de --revisar', () => {
    const missing = ['--revisar', 'resumen', 'validos', 'conAvisos', 'conErrores', 'con-avisos', 'con-errores'].filter(
      (word) => !new RegExp(`(?<![\\w-])${escapeRegExp(word)}(?![\\w-])`).test(doc),
    );

    expect(missing).toEqual([]);
  });
});

/** La E de `ejemplos/`, en pesos: el ARCA falso no informa la cotización del dólar. */
const E_FILE = {
  ...(JSON.parse(readFileSync(example('factura-exportacion-e.json'), 'utf8')) as Record<string, unknown>),
  codigoMoneda: 'PES',
  mismaMoneda: undefined,
};

describe('--revisar: avisos que no son de un comprobante', () => {
  const CERTIFICATE = 'Tu certificado de testing vence en 5 días.';

  it('el del certificado va una vez arriba, en `avisos`, y no cambia el estado de ninguno', async () => {
    const run = await reviewBilling(['--cargar', example('lote-facturas.json')], {
      certificateNotices: [CERTIFICATE],
      json: true,
    });

    expect(reviewOf(run)).toEqual({
      avisos: [CERTIFICATE],
      comprobantes: [1, 2, 3].map((indice) => ({ indice, ...VALID })),
      resumen: { conAvisos: 0, conErrores: 0, validos: 3 },
    });
  });

  it('en la E, igual', async () => {
    expectRevisarFlag('fe');

    const review = reviewOf(await runExport([...FE, '--revisar'], { certificateNotices: [CERTIFICATE], json: true }));

    expect(review.resumen).toEqual({ conAvisos: 0, conErrores: 0, validos: 1 });
    expect((review as Review & { readonly avisos?: readonly string[] }).avisos).toHaveLength(1);
  });
});

describe('--revisar: lo del entorno corta, lo del comprobante va en la revisión', () => {
  const socketHangUp = (failing: string) => (method: string) => {
    if (method === failing) {
      throw new Error('socket hang up');
    }
  };

  it('A, B y C: el padrón sin red es un error de ese comprobante, con su codigoCausa, en stdout', async () => {
    const run = await reviewBilling(['-m', '1000', '--cs', '--cuit', String(CLIENT_CUIT)], {
      config: { consultarPadron: true },
      json: true,
      onArcaCall: socketHangUp('getTaxpayer'),
      shortcut: 'fa',
    });

    expect(reviewOf(run)).toMatchObject({
      comprobantes: [
        {
          errores: [{ codigo: 'INPUT_VALIDATION_ERROR', codigoCausa: 'UNEXPECTED_ERROR' }],
          estado: 'con-errores',
          indice: 1,
        },
      ],
      resumen: { conAvisos: 0, conErrores: 1, validos: 0 },
    });
    expect(run.stderr).toBe('');
    expect(exitOf(run)).toBe('fin: exit 1');
    expect(emissionCalls(run)).toEqual([]);
  });

  it('la E: sin red (el error del entorno en sí), el error del comando en stderr y nada en stdout', async () => {
    expectRevisarFlag('fe');

    const run = await runExport([...FE, '--revisar'], {
      json: true,
      onArcaCall: socketHangUp('getDestinationCountries'),
    });

    expect(run.stdout).toBe('');
    expect(JSON.parse(run.stderr)).toMatchObject({ codigo: 'UNEXPECTED_ERROR' });
    expect(exitOf(run)).toBe('fin: exit 1');
  });

  it('con errores del comprobante, stderr queda vacío', async () => {
    const run = await reviewBilling(['--cargar', example('lote-con-errores.json')], { json: true });

    expect(run.stderr).toBe('');
    expect(exitOf(run)).toBe('fin: exit 1');
  });

  it.each([
    ['fc', (file: string) => reviewBilling(['--cargar', file], { json: true }), C_INVOICE],
    ['fe', (file: string) => runExport(['--cargar', file, '--revisar'], { json: true }), E_FILE],
  ] as const)(
    '%s: "cliente" con "guardarCliente" en el archivo corta con su error, como al emitir',
    async (_name, review, voucher) => {
      const run = await review(writeInput({ ...voucher, cliente: 'acme', guardarCliente: true }));

      expect(run.stdout).toBe('');
      expect(JSON.parse(run.stderr)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
      expect(exitOf(run)).toBe('fin: exit 1');
    },
  );
});

describe('--revisar con el régimen FCE (verificarFce)', () => {
  const FA = {
    concepto: 'servicios',
    ivaReceptor: 'responsable-inscripto',
    montoTotal: 1000,
    numeroDocumento: CLIENT_CUIT,
    tipoDocumento: 'cuit',
  };
  const options = (extra: RunOptions = {}): RunOptions & { readonly shortcut: VoucherShortcut } => ({
    config: { verificarFce: true },
    fceObligated: true,
    json: true,
    shortcut: 'fa',
    ...extra,
  });

  it('un receptor obligado a recibir FCE: con-avisos, y sale con 0', async () => {
    const run = await reviewBilling(['--cargar', writeInput(FA)], options());

    expect(reviewOf(run)).toEqual({
      comprobantes: [{ avisos: [expect.any(String)], errores: [], estado: 'con-avisos', indice: 1 }],
      resumen: { conAvisos: 1, conErrores: 0, validos: 0 },
    });
    expect(exitOf(run)).toBe('fin: exit 0');
  });

  it('en un lote con uno inválido, el válido sigue mostrando su aviso FCE', async () => {
    const run = await reviewBilling(['--cargar', writeInput([{ ...FA, montoTotal: -1 }, FA])], options());

    expect(reviewOf(run)).toMatchObject({
      comprobantes: [
        { estado: 'con-errores', indice: 1 },
        { avisos: [expect.any(String)], estado: 'con-avisos', indice: 2 },
      ],
      resumen: { conAvisos: 1, conErrores: 1, validos: 0 },
    });
  });
});

describe('--revisar en la E', () => {
  it('un array: la E no acepta lotes, error en stderr y nada en stdout', async () => {
    const run = await runExport(['--cargar', writeInput([E_FILE]), '--revisar'], { json: true });

    expect(run.stdout).toBe('');
    expect(JSON.parse(run.stderr)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(exitOf(run)).toBe('fin: exit 1');
  });

  it('nunca emite, aunque el archivo diga "emitir": true', async () => {
    const run = await runExport(['--cargar', writeInput({ ...E_FILE, emitir: true }), '--revisar'], { json: true });

    // Válido, quizás con avisos (la clave `cliente` con un nombre está deprecada).
    expect(reviewOf(run).resumen).toMatchObject({ conErrores: 0 });
    expect(arcaCalls(run).filter((call) => call.startsWith('ARCA authorize'))).toEqual([]);
    expect(exitOf(run)).toBe('fin: exit 0');
  });

  it('en texto: el banner de testing y la revisión, sin preguntar', async () => {
    const run = await runExport([...FE, '--revisar'], { tty: true });
    const text = plain(run.stdout);

    expect(text).toContain('TESTING');
    expect(text).toContain('REVISIÓN DEL COMPROBANTE');
    expect(text).toContain('1 de 1 es válido.');
    expect(run.events.filter((event) => event.startsWith('pregunta'))).toEqual([]);
    expect(exitOf(run)).toBe('fin: exit 0');
  });
});

describe('--revisar: lo del entorno en la cotización y en WSFEX', () => {
  it('fc en dólares con la cotización sin red: corta el comando, con el error en stderr', async () => {
    const run = await reviewBilling([...FC, '--mda', 'DOL'], {
      json: true,
      onArcaCall: (method) => {
        if (method === 'getQuotation') {
          throw new Error('socket hang up');
        }
      },
    });

    expect(run.stdout).toBe('');
    expect(JSON.parse(run.stderr)).toMatchObject({ codigo: expect.stringMatching(/^(TRANSIENT|UNEXPECTED)_ERROR$/) });
    expect(exitOf(run)).toBe('fin: exit 1');
    expect(emissionCalls(run)).toEqual([]);
  });

  it('la E con un token que WSFEX no acepta: corta el comando, como sin red', async () => {
    expectRevisarFlag('fe');

    const run = await runExport([...FE, '--revisar'], {
      json: true,
      onArcaCall: (method) => {
        if (method === 'getDestinationCountries') {
          throw new AppError(
            'ARCA devolvió un error al consultar los países de destino: ValidacionDeToken: No validaron las firmas digitales.',
            { code: 'ARCA_EXPORT_ERROR' },
          );
        }
      },
    });

    expect(run.stdout).toBe('');
    expect(JSON.parse(run.stderr)).toMatchObject({ codigo: 'ARCA_EXPORT_ERROR' });
    expect(exitOf(run)).toBe('fin: exit 1');
  });
});
