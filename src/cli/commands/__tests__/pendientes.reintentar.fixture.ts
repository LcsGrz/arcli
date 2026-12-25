import { beforeEach, expect, vi } from 'vitest';

import { formatDateAsArcaDate } from '../../../lib/dates/arca-date';
import type { VoucherRequest } from '../../../modules/billing/voucher-request';
import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import type { ExportVoucherPayload } from '../../../modules/export/export.types';
import { exportRow, wsfeRow } from '../../../modules/pending/__tests__/voucher-match.fixtures';
import type { StoredPending } from '../../../modules/pending/pending-store';
import { type ArcaLedger, LAST_NUMBER } from '../../../testing/arca-ledger';
import { stripAnsi } from '../../../ui';
import { askText, askTextStep, chooseOne, chooseStep, confirm } from '../../interactive/prompts';

import {
  arca,
  EXPIRED,
  MINUTE,
  mustRecord,
  queue,
  resend,
  rowOf,
  rows,
  type Run,
  run,
  usePendingCommands,
  writeConfig,
} from './pendientes.fixture';

/**
 * Lo común de los tests de `arcli pendientes reintentar`: sobre pendientes.fixture.ts, el ARCA falso que numera y rechaza
 * como el de verdad (`ArcaLedger`). Las ventas las manda antes `arcli` con sus comandos, y ARCA corta: así la entrada y la
 * solicitud guardadas son las de verdad. Todos los datos son ficticios.
 *
 * Lo que importa está en `authorized()`: lo que ARCA autorizó, mirado del lado de ARCA.
 *
 * El archivo de tests reemplaza las preguntas de src/cli/interactive/prompts con `vi.mock`. Se supone que el comando
 * pregunta con ellas, no con cuál.
 */

/** El número que le toca al primero de cada tipo y punto de venta. */
export const NEXT = LAST_NUMBER + 1;
export const DAY = 24 * 60 * MINUTE;
/** Una venta del 6/11, mirada el 18/11: ARCA ya no acepta su fecha, ni de productos ni de servicios. */
export const TOO_OLD = 12 * DAY;

/** Una Factura C de $ 1.000 en el punto de venta 3. */
export const FC = ['fc', '-m', '1000', '--cs', '--cfinal'] as const;
/** Una de $ 2.000 en el punto de venta 4: ARCA la numera aparte. */
export const FC_ELSEWHERE = ['fc', '-m', '2000', '--cs', '--cfinal', '--pv', '4'] as const;
/** Una Factura E de USD 1.500. */
export const FE = [
  ...['fe', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
  ...['--item', 'Consultoría|1|1500', '--moneda', 'DOL', '--cotizacion-moneda', '1450'],
] as const;
/** Una nota de crédito C de $ 1.000, que en los totales va aparte. */
export const NCC = [
  'ncc',
  '-m',
  '1000',
  '--cs',
  '--cfinal',
  '--periodo-desde',
  '01/11/2026',
  '--periodo-hasta',
  '15/11/2026',
] as const;
/** Una por servicio de ARCA. */
export const SERVICES = [
  { args: FC, name: 'fc' },
  { args: FE, name: 'fe' },
] as const;

const EMISSIONS = ['FECAESolicitar', 'FEXAuthorize'];
const LOOKS = ['FECompConsultar', 'FEXGetCMP'];

let ledger: ArcaLedger;

export const arcaLedger = () => ledger;
/** Los números que ARCA autorizó, en orden. */
export const authorized = () => ledger.authorizations.map(({ number }) => number);
/** Las emisiones que recibió ARCA, también las que cortó o rechazó. */
export const emissions = () => arca().requests.filter(({ operation }) => EMISSIONS.includes(operation));

/** Corre `task` como si hubiera sido hace `ago`. */
export async function backThen<T>(ago: number, task: () => Promise<T>): Promise<T> {
  const now = Date.now();

  vi.setSystemTime(now - ago);

  try {
    return await task();
  } finally {
    vi.setSystemTime(now);
  }
}

interface SaleOptions {
  /** Cuánto hace que se mandó. Por defecto, un día. */
  readonly ago?: number;
  /** ARCA la autorizó, y se cortó antes de contestar. */
  readonly arrives?: boolean;
  readonly environment?: ArcliEnvironment;
}

/** `arcli` la mandó, ARCA cortó la conexión y tampoco contestó la consulta: `sin-confirmar`, con su número. */
export async function unconfirmed(
  args: readonly string[],
  { ago = DAY, arrives = false, environment = 'testing' }: SaleOptions = {},
): Promise<StoredPending> {
  const before = new Set(rows(environment).map(({ id }) => id));

  arca().respond((operation) => {
    if (LOOKS.includes(operation)) {
      return { corta: () => undefined };
    }

    return EMISSIONS.includes(operation) ? { corta: (voucher) => (arrives ? voucher : undefined) } : undefined;
  });

  const { stderr, stdout } = await backThen(ago, () => run(...args, '--emitir', '--json', `--${environment}`));

  arca().respond(() => undefined);

  const row = rows(environment).find(({ id }) => !before.has(id));

  expect(row, `no quedó pendiente: ${stdout}${stderr}`).toMatchObject({ estado: 'sin-confirmar' });

  return (await queue(0, environment).find(row!.id))!;
}

/** Otro programa había tomado su número: `sin-enviar`, sin número, con lo que se cargó. */
export async function unsent(args: readonly string[], options: SaleOptions = {}): Promise<StoredPending> {
  const pending = await unconfirmed(args, options);

  return mustRecord(queue(0, options.environment), pending, {
    hallazgo: { cae: '76000000000001' },
    hecho: 'numero-de-otro',
  });
}

/** ARCA tiene en su número uno con otra fecha, y ya se vio: `a-revisar (dudoso)`. */
export async function doubtful(args: readonly string[], options: SaleOptions = {}): Promise<StoredPending> {
  const pending = await unconfirmed(args, options);
  const cae = '76000000000002';

  if (pending.servicio === 'wsfe') {
    const sent = pending.solicitud as VoucherRequest;

    ledger.keep(
      'wsfe',
      { number: sent.CbteDesde, pointOfSale: sent.PtoVta, type: sent.CbteTipo },
      { ...wsfeRow(sent), CbteFch: '20261116', CodAutorizacion: cae },
    );
  } else {
    const sent = pending.solicitud as ExportVoucherPayload;

    ledger.keep(
      'wsfex',
      { number: sent.Cbte_nro, pointOfSale: sent.Punto_vta, type: sent.Cbte_Tipo },
      { ...exportRow(sent), Cae: cae, Fecha_cbte: '20261116' },
    );
  }

  return mustRecord(queue(), pending, {
    hallazgo: { cae, diferencias: ['date'], fecha: '2026-11-16' },
    hecho: 'dudoso',
  });
}

/** ARCA la rechazó en un reintento anterior, y su número sigue libre: `a-revisar (rechazado)`. */
export async function rejected(args: readonly string[], options: SaleOptions = {}): Promise<StoredPending> {
  const seen = await mustRecord(queue(EXPIRED), await unconfirmed(args, options), { hecho: 'numero-libre' });

  return mustRecord(queue(EXPIRED), await resend(seen, EXPIRED), {
    error: { codigo: '10048', texto: 'Rechazo anterior' },
    hecho: 'rechazado',
  });
}

/** ARCA procesa la emisión y la rechaza con ese código. */
export const arcaRejects = (code: number, operation = 'FECAESolicitar') =>
  arca().respond((name) => (name === operation ? { rechaza: code } : undefined));

/** `arcli pendientes reintentar …`. */
export const reintentar = (...args: readonly string[]) => run('pendientes', 'reintentar', ...args);

/** El `--json` que fija el plan. Puede traer más claves. */
export interface RetryJson {
  readonly emitidos: number;
  readonly resultados: ReadonlyArray<{
    readonly comprobante: null | Readonly<Record<string, unknown>>;
    readonly id: string;
    readonly motivo: string | null;
    readonly resultado: 'emitido' | 'sin-emitir' | 'ya-emitido';
  }>;
  readonly sinEmitir: number;
  readonly yaEmitidos: number;
}

export function jsonOf({ stderr, stdout }: Run): RetryJson {
  // En una terminal sale con colores.
  const text = stripAnsi(stdout);

  expect(text, stderr).toMatch(/^\s*\{/);

  return JSON.parse(text) as RetryJson;
}

/** `reintentar … --json`, sin `--emitir`. */
export async function retryJson(...args: readonly string[]): Promise<{ readonly json: RetryJson } & Run> {
  const result = await reintentar(...args, '--json');

  return { ...result, json: jsonOf(result) };
}

/** `resultado`, o `sin-emitir: motivo`, de cada uno. */
export const outcomesOf = ({ resultados }: RetryJson) =>
  resultados.map(({ motivo, resultado }) => (motivo === null ? resultado : `${resultado}: ${motivo}`));

/** `estado`, o `estado (motivo)`, y el número. */
export function savedState({ id }: StoredPending, environment?: ArcliEnvironment) {
  const { estado, motivo, numero } = rowOf(id, environment);

  return [motivo ? `${estado} (${motivo})` : estado, numero];
}

/** Una pregunta que se hizo: la de la fecha, o si se emite. */
interface Question {
  readonly about: 'emitir' | 'fecha';
  /** Todo lo que la persona tenía a la vista, con la pregunta y sus opciones. */
  readonly shown: string;
}

export interface Answers {
  /** Lo que se contesta a si se emite; un error, para Ctrl+C. */
  readonly emit?: boolean | Error;
  /** `hoy`, `dejar`, o lo que se escribe en "otra fecha", en orden. */
  readonly fecha?: 'dejar' | 'hoy' | readonly string[];
}

export const CTRL_C = Object.assign(new Error('User force closed the prompt'), { name: 'ExitPromptError' });

const written = () =>
  [process.stdout, process.stderr]
    .flatMap((stream) => vi.mocked(stream.write).mock.calls.map(([chunk]) => String(chunk)))
    .join('');

/**
 * Hay una terminal con alguien que contesta eso. Devuelve las preguntas que se le hicieron. Elige por lo que dice cada
 * opción, como una persona; si no hay ninguna que diga eso, el test falla.
 */
export function person({ emit = true, fecha = 'dejar' }: Answers = {}): readonly Question[] {
  const questions: Question[] = [];
  const typed = typeof fecha === 'string' ? [] : [...fecha];

  process.stdin.isTTY = true;
  process.stdout.isTTY = true;

  const ask = (about: Question['about'], ...texts: readonly string[]) =>
    questions.push({ about, shown: [written(), ...texts].join('\n') });
  const answerEmit = () => {
    if (emit instanceof Error) {
      throw emit;
    }

    return emit;
  };

  function choose(message: string, choices: ReadonlyArray<unknown>): unknown {
    const options = choices.filter(
      (choice): choice is { readonly name: string; readonly value: unknown } =>
        typeof choice === 'object' && choice !== null && 'name' in choice,
    );
    const pick = (matches: (name: string) => boolean) => {
      const option = options.find(({ name }) => matches(name));

      if (!option) {
        throw new Error(`Ninguna opción sirve en "${message}": ${options.map(({ name }) => name).join(' | ')}`);
      }

      return option.value;
    };

    if (options.some(({ name }) => /fecha/i.test(name))) {
      ask('fecha', message, ...options.map(({ name }) => name));

      return pick((name) =>
        typeof fecha !== 'string' ? /otra/i.test(name) : (fecha === 'hoy' ? /hoy/i : /dejar/i).test(name),
      );
    }

    ask('emitir', message, ...options.map(({ name }) => name));

    const emits = (name: string) => /emitir/i.test(name) && !/(sin|no) emitir/i.test(name);

    return pick(answerEmit() ? emits : (name) => !emits(name));
  }

  /** Escribe la próxima fecha que la pregunta acepte. Sin más para escribir, Ctrl+C. */
  function type(validate: ((value: string) => string | true) | undefined): string {
    for (let next = typed.shift(); next !== undefined; next = typed.shift()) {
      if (validate === undefined || validate(next) === true) {
        return next;
      }
    }

    throw CTRL_C;
  }

  vi.mocked(confirm).mockImplementation(async (message, yes, no = '') => {
    ask('emitir', message, yes, no);

    return answerEmit();
  });
  vi.mocked(chooseOne).mockImplementation(async (message, choices) => choose(message, choices) as never);
  vi.mocked(chooseStep).mockImplementation(async (message, choices) => choose(message, choices) as never);
  vi.mocked(askText).mockImplementation(async (_message, options) => type(options?.validate));
  vi.mocked(askTextStep).mockImplementation(async (_message, options) => type(options?.validate));

  return questions;
}

/** Los hooks de `usePendingCommands`, con la numeración de ARCA y la config para emitir. */
export function useRetryCommand(): void {
  usePendingCommands({ emits: true });

  beforeEach(() => {
    // En el asistente son las de verdad (src/cli/interactive/__tests__/pending-menu.fixture.ts).
    for (const prompt of [askText, askTextStep, chooseOne, chooseStep, confirm]) {
      if (vi.isMockFunction(prompt)) {
        vi.mocked(prompt).mockReset();
      }
    }

    ledger = arca().useLedger(() => formatDateAsArcaDate(new Date()));
    writeConfig({ exportacion: { actividad: 620_100 }, pdf: 'nunca', verificarFce: false });
  });
}
