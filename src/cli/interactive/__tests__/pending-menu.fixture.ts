import { afterEach, beforeEach, expect, vi } from 'vitest';

import type { VoucherRequest } from '../../../modules/billing/voucher-request';
import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import { wsfeRow } from '../../../modules/pending/__tests__/voucher-match.fixtures';
import type { StoredPending } from '../../../modules/pending/pending-store';
import { checkForUpdate, type UpdateCheckResult } from '../../../modules/update-check/update-check.service';
import { arca, location, plain, rows, writeConfig } from '../../commands/__tests__/pendientes.fixture';
import { arcaLedger, emissions, useRetryCommand } from '../../commands/__tests__/pendientes.reintentar.fixture';
import type { GlobalCliOptions } from '../../types';

import {
  closeScreen,
  type Deferred,
  deferred,
  DOWN,
  ended,
  ENTER,
  ESCAPE,
  lines,
  marked,
  openScreen,
  pause,
  press,
  resize,
  running,
  screen,
  start,
  text,
  UP,
} from './assistant-screen';

/**
 * Lo común de los tests de los pendientes en el asistente: el asistente entero en una pantalla de verdad
 * (assistant-screen.ts), con los pendientes, el ARCA falso y la config aislada de `arcli pendientes reintentar`. Nada del
 * asistente se reemplaza: la persona aprieta teclas y elige por lo que dice cada opción. Todos los datos son ficticios.
 *
 * El archivo de tests reemplaza `checkForUpdate` con `vi.mock`: npm contesta cuando el test lo dice (`update`).
 */

const LOOKS = ['FECompConsultar', 'FEXGetCMP'];
const EMISSIONS = ['FECAESolicitar', 'FEXAuthorize'];
/** Más que de sobra: hay TLS, SQLite y varias vueltas de teclas, con la suite entera corriendo al lado. */
const WAIT = { interval: 10, timeout: 10_000 } as const;
const BUTTON_TIMEOUT_MS = 2000;
/** Más que las opciones de cualquier lista. */
const MAX_ROWS = 30;

let gates: Array<Deferred<void>> = [];
let update: Deferred<null | UpdateCheckResult>;
/** Los que ya estaban emitidos al abrir el asistente, y las emisiones que ya había recibido ARCA. */
let before = { issued: new Set<string>(), sent: 0 };

export const newVersion = () => update.resolve({ currentVersion: '2.8.1', latestVersion: '9.9.0' });
export const noNewVersion = () => update.resolve(null);

/** Lo que recibió ARCA para emitir desde que se abrió el asistente, aunque lo haya rechazado o cortado. */
export const sentByAssistant = () => emissions().slice(before.sent);

export const until = (check: () => unknown) => vi.waitFor(check, WAIT);
/** Todo lo que se vio, sin marcos y en una línea. */
export const seenText = () => plain(text());
/** Lo que se ve ahora, igual. */
export const shownText = () => plain(screen());

/** La pregunta abierta, con lo que tiene al lado. */
const question = () => lines().findLast((line) => line.startsWith('? '));

/** Hay una pregunta esperando una tecla. */
export async function asked(): Promise<void> {
  await until(() => expect(question(), `sin pregunta:\n${screen()}`).toBeDefined());
}

const isInMenu = () =>
  question() !== undefined && lines().some((line) => /^(❯ | {2})Emitir nota de crédito/.test(line));

/** El menú principal está abierto. */
export const inMenu = () => until(() => expect(isInMenu(), `no está el menú:\n${screen()}`).toBe(true));

/** Marca la primera opción que dice eso, con las flechas; devuelve si hay. */
async function mark(option: RegExp): Promise<boolean> {
  for (const arrow of [DOWN, UP]) {
    for (let row = 0; row < MAX_ROWS; row += 1) {
      const current = marked()[0];

      if (current !== undefined && option.test(current)) {
        return true;
      }

      await press(arrow);

      if (marked()[0] === current) {
        break;
      }
    }
  }

  return false;
}

/** Deja marcada la opción que dice eso, sin elegirla. */
export async function goTo(option: RegExp): Promise<void> {
  await asked();

  if (!(await mark(option))) {
    throw new Error(`Ninguna opción dice ${option}:\n${screen()}`);
  }
}

/** Elige la opción que dice eso, como una persona; si no hay ninguna, el test falla. */
export async function choose(...options: readonly RegExp[]): Promise<void> {
  for (const option of options) {
    await goTo(option);
    await press(ENTER);
  }
}

/** Si la lista abierta tiene una opción que dice eso. */
export async function offers(option: RegExp): Promise<boolean> {
  await asked();

  return mark(option);
}

/** Las filas del botón en el menú: lo que se ve entre la pregunta y la primera opción de siempre. */
export function aboveMenu(): readonly string[] {
  const shown = lines();
  const from = shown.findLastIndex((line) => line.startsWith('? '));
  const to = shown.findIndex((line, index) => index > from && /^(❯ | {2})Emitir factura/.test(line));

  return shown
    .slice(from + 1, to)
    .map((line) => line.replace(/^❯ /, '').trim())
    .filter(Boolean);
}

export const BUTTON = /comprobantes? pendientes?/;

/** El botón está en el menú. Sale solo de la base de esta computadora: no espera a ARCA. */
export const buttonShown = () =>
  vi.waitFor(() => expect(aboveMenu().join('\n'), `falta el botón de los pendientes:\n${screen()}`).toMatch(BUTTON), {
    interval: 10,
    timeout: BUTTON_TIMEOUT_MS,
  });

/** Lo que dice el botón, si está. */
export const button = () => aboveMenu().find((line) => BUTTON.test(line));

export const VERIFYING = /verificando/i;
/** El botón dice que se está verificando. */
export async function verifying(): Promise<void> {
  await buttonShown();
  await until(() => expect(button()).toMatch(VERIFYING));
}

/** Terminó lo que se verifica al abrir. */
export const verified = () => until(() => expect(button()).not.toMatch(VERIFYING));

/** Entra a los pendientes desde el menú, sin esperar lo que se verifica al abrir salvo con `isVerified`. */
export async function openPendings({ isVerified = false }: { readonly isVerified?: boolean } = {}): Promise<void> {
  await buttonShown();

  if (isVerified) {
    await verified();
  }

  await choose(BUTTON);
}

/** Con Esc, hasta el menú. */
export async function backToMenu(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) {
    await asked();

    if (isInMenu()) {
      return;
    }

    await press(ESCAPE);
  }

  throw new Error(`Con Esc no se vuelve al menú:\n${screen()}`);
}

/** Vuelve al menú y sale. */
export async function leave(): Promise<void> {
  await backToMenu();
  await choose(/^Salir$/);
  await running();
}

/** ARCA no contesta las consultas de un número hasta que se llama a lo que devuelve. `only`, cuáles, por lo que piden. */
export const holdLooks = (only: (body: string) => boolean = () => true) => hold(LOOKS, only);
/** ARCA no procesa las emisiones hasta que se llama a lo que devuelve. */
export const holdEmissions = () => hold(EMISSIONS, () => true);

function hold(operations: readonly string[], only: (body: string) => boolean): () => void {
  const gate = deferred<void>();

  gates.push(gate);
  arca().respond((operation, _call, body) =>
    operations.includes(operation) && only(body) ? { demora: gate.promise } : undefined,
  );

  return () => gate.resolve();
}

/** ARCA no contesta el login hasta que se llama a lo que devuelve. */
export const holdLogin = () => hold(['loginCms'], () => true);

/** En ARCA, su número lo tiene otro comprobante, o uno con esos cambios. */
export function otherInArca({ solicitud }: StoredPending, changes: Readonly<Record<string, unknown>>): void {
  const sent = solicitud as VoucherRequest;

  arcaLedger().keep(
    'wsfe',
    { number: sent.CbteDesde, pointOfSale: sent.PtoVta, type: sent.CbteTipo },
    { ...wsfeRow(sent), CodAutorizacion: '76000000000009', ...changes },
  );
}

/** Las consultas de un número que recibió ARCA. */
export const looks = () => arca().requests.filter(({ operation }) => LOOKS.includes(operation)).length;

export interface OpenOptions extends GlobalCliOptions {
  readonly columns?: number;
  readonly rows?: number;
}

/** Abre el asistente y espera el menú. */
export async function openAssistant({ columns = 100, rows: height = 45, ...options }: OpenOptions = {}): Promise<void> {
  before = {
    issued: new Set(allRows().flatMap(({ estado, id }) => (estado === 'emitido' ? [id] : []))),
    sent: emissions().length,
  };
  openScreen({ showsStderr: true });
  resize(columns, height);
  start(options);
  await inMenu();
}

/** Con la cola rota a propósito, ninguna. */
function rowsIn(environment: ArcliEnvironment) {
  try {
    return rows(environment);
  } catch {
    return [];
  }
}

const allRows = () => [...rowsIn('testing'), ...rowsIn('produccion')];

/**
 * Los hooks de `useRetryCommand` y el cierre del asistente. En todos los tests, lo que quedó emitido con el asistente
 * abierto se tiene que haber dicho con su CAE: si no, la persona lo volvería a cargar.
 */
export function usePendingAssistant(): void {
  vi.setConfig({ testTimeout: 40_000 });
  useRetryCommand();

  beforeEach(() => {
    gates = [];
    update = deferred();
    vi.mocked(checkForUpdate).mockImplementation(() => update.promise);
    writeConfig({ emisor: { razonSocial: 'Emisor de Prueba' } });
  });

  afterEach(async () => {
    const release = () => {
      update.resolve(null);
      gates.forEach((gate) => gate.resolve());
    };

    // Un turno para lo que quedó escribiéndose.
    await pause();
    await closeScreen(release);
    release();

    if (!ended()) {
      throw new Error(`El asistente no terminó:\n${screen()}`);
    }

    const silent = allRows().filter(
      ({ cae, estado, id }) => estado === 'emitido' && !before.issued.has(id) && !seenText().includes(cae ?? '?'),
    );

    expect(silent, `quedaron emitidos en ${location().dataDirectory} sin decirlo:\n${text()}`).toEqual([]);
  });
}
