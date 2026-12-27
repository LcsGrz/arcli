import { Separator } from '@inquirer/core';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, vi } from 'vitest';

import { listSelect } from '../../interactive/list-select';

import { arca, location, plain, rows, type Run, run, usePendingCommands, writeConfig } from './pendientes.fixture';

/**
 * Lo común de los tests de dejar pendiente lo que no se llegó a mandar: el programa entero contra el ARCA falso, con una
 * `pendientes.db` de verdad (pendientes.fixture.ts) y las preguntas respondidas en `listSelect`, que es donde terminan
 * todas: no importa con qué función pregunte el comando.
 *
 * El archivo de tests reemplaza `interactive/list-select` y `spinner` con `vi.mock`.
 */

export const LEAVE = '--dejar-pendiente';
export const YES = 'Sí, dejarlo pendiente';
export const NO = 'No';
export const LEAVE_ONE = '¿Lo dejamos pendiente?';
export const leaveMany = (count: number) => `¿Dejamos pendientes los ${count} que faltan?`;

export const CLIENT_CUIT = '30709965812';
export const FC = ['fc', '-m', '1000', '--cs', '--cfinal'];
export const FC_IN_DOLLARS = [...FC, '--moneda', 'DOL', '--misma-moneda'];
export const FA = ['fa', '-m', '1210', '--cs', '--cuit', CLIENT_CUIT, '--ir-ri'];
export const FE = [
  ...['fe', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
  ...['--item', 'Consultoría|1|1500', '--moneda', 'PES'],
];
export const NCE = ['nce', '--item', 'Consultoría|1|500', '--ar', '1', '--apv', '3'];

export interface ErrorJson {
  readonly codigo: string;
  readonly detalles: Record<string, unknown> | null;
  readonly error: string;
  readonly sugerencia: string | null;
}

/** El error de un script: el JSON de stderr, aunque antes haya un aviso. */
export const errorOf = ({ stderr }: Pick<Run, 'stderr'>): ErrorJson =>
  JSON.parse(stderr.slice(stderr.indexOf('{'), stderr.lastIndexOf('}') + 1)) as ErrorJson;

/** Lo que quedó pendiente sin mandarse, en el orden en que se guardó. */
export const unsent = () => rows().filter(({ estado }) => estado === 'sin-enviar');
export const unsentIds = () => unsent().map(({ id }) => id);

/** Un `--cargar` con ese contenido, en la carpeta del test. */
export function inputFile(content: unknown): string {
  const path = join(location().dataDirectory, 'entrada.json');

  writeFileSync(path, JSON.stringify(content), 'utf8');

  return path;
}

/** Un lote de facturas C de $ 1.000, $ 2.000…, con lo que se cambie en cada una. */
export const batchArgs = (...changes: ReadonlyArray<Readonly<Record<string, unknown>>>) => [
  ...['fc', '--cfinal', '--cargar'],
  inputFile(changes.map((change, index) => ({ concepto: 'servicios', montoTotal: 1000 * (index + 1), ...change }))),
];

export interface Question {
  readonly labels: readonly string[];
  /** La opción marcada al abrirla: la que elige un Enter. */
  readonly marked: string | undefined;
  readonly message: string;
  /** Lo que ya se había visto en la terminal. */
  readonly seenBefore: string;
}

const seenSoFar = () =>
  plain(
    [process.stdout, process.stderr]
      .flatMap(({ write }) => vi.mocked(write).mock.calls.map(([chunk]) => String(chunk)))
      .join(''),
  );

/**
 * Hay una terminal. Contesta las preguntas en orden: el texto de un botón (o cómo empieza, con una expresión), `Esc` o
 * `Ctrl+C`. Una de más corta el comando, y queda anotada igual.
 */
export function inTerminal(...answers: ReadonlyArray<RegExp | string>): Question[] {
  const asked: Question[] = [];
  const queue = [...answers];

  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
  vi.mocked(listSelect).mockImplementation(async ({ choices, default: initial, message }) => {
    const buttons = choices.flatMap((choice) =>
      Separator.isSeparator(choice) ? [] : [{ label: choice.short ?? choice.name, value: choice.value }],
    );
    const answer = queue.shift();

    asked.push({
      labels: buttons.map(({ label }) => label),
      marked: (initial === undefined ? buttons[0] : buttons.find(({ value }) => value === initial))?.label,
      message,
      seenBefore: seenSoFar(),
    });

    if (answer === 'Ctrl+C') {
      throw Object.assign(new Error('User force closed the prompt'), { name: 'ExitPromptError' });
    }

    if (answer === 'Esc') {
      process.stdin.emit('keypress', '', { name: 'escape' });
      throw Object.assign(new Error('Prompt was aborted'), { name: 'AbortPromptError' });
    }

    const button = buttons.find(({ label }) => (answer instanceof RegExp ? answer.test(label) : label === answer));

    if (!button) {
      throw new Error(`el test no respondió "${message}"`);
    }

    return button.value as never;
  });

  return asked;
}

/** Corre lo mismo en un script sin `--dejar-pendiente` y con él. */
export async function withAndWithout(args: readonly string[]) {
  const script = [...args, '--emitir', '--json'];
  const without = await run(...script);
  const savedWithout = unsent().length;

  return { savedWithout, with: await run(...script, LEAVE), without };
}

/** El comprobante 12 que ajustan las notas: sin él, ARCA no puede decir su fecha. */
export function keepAssociated(isElectronicCredit: boolean, letter: string, number = 12, changes: object = {}): void {
  arca().keep('FECAESolicitar', number, {
    CbteDesde: number,
    CbteFch: '20261105',
    CodAutorizacion: '75123456789000',
    Concepto: 2,
    DocNro: isElectronicCredit || letter === 'a' ? Number(CLIENT_CUIT) : 0,
    DocTipo: isElectronicCredit || letter === 'a' ? 80 : 99,
    FchVto: '20261115',
    ImpIVA: 0,
    ImpNeto: 5_000_000,
    ImpOpEx: 0,
    ImpTotConc: 0,
    ImpTotal: 5_000_000,
    ImpTrib: 0,
    MonCotiz: 1,
    MonId: 'PES',
    Resultado: 'A',
    ...changes,
  });
}

/** La factura E 1 que ajustan sus notas. Salió con otra actividad que la de la config (620100). */
export const ASSOCIATED_ACTIVITY = 620900;

export function keepExportInvoice(number = 1, activity = ASSOCIATED_ACTIVITY): void {
  arca().keep('FEXAuthorize', number, {
    Actividades: { Actividad: { Id: activity } },
    Cae: '75123456789001',
    Cbte_nro: number,
    Cbte_tipo: 19,
    Cliente: 'ACME LLC',
    Cuit_pais_cliente: 55000002126,
    Domicilio_cliente: '123 Main St',
    Dst_cmp: 212,
    Fecha_cbte: '20261030',
    Forma_pago: 'Transferencia Internacional',
    Idioma_cbte: 1,
    Imp_total: 1500,
    Moneda_Id: 'PES',
    Moneda_ctz: 1,
    Punto_vta: 3,
    Resultado: 'A',
    Tipo_expo: 2,
  });
}

/** Registra los hooks, con lo que hace falta en la config para la E. */
export function useUnsentCommands(): void {
  usePendingCommands({ emits: true });

  beforeEach(() => {
    if (vi.isMockFunction(listSelect)) {
      vi.mocked(listSelect).mockReset();
    }

    writeConfig({ exportacion: { actividad: 620100 }, pdf: 'nunca' });
    // Una señal de un test no tiene que matar al worker.
    vi.spyOn(process, 'kill').mockImplementation(() => true);
  });
}

/** Un script que falla: sin nada en stdout y con exit 1. */
export function expectFailed(result: Run): void {
  expect(result, result.stderr).toMatchObject({ code: 1, stdout: '' });
}
