import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect } from 'vitest';

import { answerAssociated, CLIENT_CUIT, sdk } from '../../__tests__/clock.fixture';

import { EMIT, FA_STEPS, FC_STEPS, FE_STEPS, NO_OPTIONALS, NOTE_E_STEPS, over, TO_INVOICE } from './one-path.fixture';
import type { Steps } from './one-path.prompts';

/**
 * Los flujos del asistente que emiten, desde el menú, para los tests de los pendientes: qué se contesta hasta mandarlo y
 * cuándo puede dejar de contestar ARCA.
 */

export const MENU = /Qué querés hacer/;
export const EXIT: Steps[number] = [MENU, 'Salir'];
const CBU = '0110599520000012345678';
export const BATCH_FILE = fileURLToPath(new URL('../../../../ejemplos/lote-facturas.json', import.meta.url));

let directory = '';

/** Registra los hooks de la carpeta de `inputFile`. */
export function useInputFiles(): void {
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'arcli-asistente-'));
  });

  afterEach(() => {
    rmSync(directory, { force: true, recursive: true });
  });
}

export function inputFile(content: unknown): string {
  const path = join(directory, 'entrada.json');

  writeFileSync(path, JSON.stringify(content), 'utf8');

  return path;
}

export const fileSteps = (path: string): Steps => [
  [MENU, 'Cargar un archivo'],
  [/Qué comprobante querés emitir/, 'Facturas'],
  [/Qué factura/, 'Factura C'],
  [/archivo/, path],
];

/** ARCA deja de contestar cuando el asistente llega a esa pregunta: antes contesta, y el flujo arma el comprobante. */
export interface Outage {
  readonly at: RegExp;
  readonly stop: () => void;
}

export const hangsUp = async (): Promise<never> => {
  throw new Error('socket hang up');
};
/** A, B y C: el último número se pide después de "¿Emitimos?". */
export const WITHOUT_NUMBER: Outage = {
  at: /Emitimos/,
  stop: () => sdk.wsfe.getLastVoucher.mockImplementation(hangsUp),
};
/** La E lo pide en la vista previa. */
const WITHOUT_EXPORT_NUMBER: Outage = {
  at: /Agregamos/,
  stop: () => sdk.wsfex.getLastCmp.mockImplementation(hangsUp),
};

export interface Flow {
  readonly atajo: string;
  readonly entrada: Record<string, unknown>;
  readonly outage: Outage;
  readonly prepare?: () => void;
  readonly steps: () => Steps;
}

export const FLOWS: ReadonlyArray<readonly [string, Flow]> = [
  [
    'Factura C',
    {
      atajo: 'fc',
      entrada: { concepto: 'servicios', montoTotal: 1000 },
      outage: WITHOUT_NUMBER,
      steps: () => [[MENU, 'Emitir factura'], ...FC_STEPS, EMIT],
    },
  ],
  [
    'FCE A',
    {
      atajo: 'fcea',
      entrada: { cbu: CBU, montoTotal: 5_000_000, numeroDocumento: CLIENT_CUIT },
      outage: WITHOUT_NUMBER,
      steps: () => [
        [MENU, 'Emitir factura'],
        [/comprobante/, 'Factura de crédito electrónica A'],
        ...FA_STEPS.slice(1, 5),
        [/Monto total/, '5000000'],
        [/^CBU/, CBU],
        [/Alias del CBU/, ''],
        NO_OPTIONALS,
        EMIT,
      ],
    },
  ],
  [
    'Recibo C',
    {
      atajo: 'rc',
      entrada: { montoTotal: 1000 },
      outage: WITHOUT_NUMBER,
      steps: () => [
        [MENU, 'Emitir recibo'],
        [/Qué recibo/, 'Recibo C'],
        [/A quién le hacés el recibo/, 'Consumidor final'],
        [/Qué estás cobrando/, 'Servicios'],
        [/Monto total/, '1000'],
        NO_OPTIONALS,
        EMIT,
      ],
    },
  ],
  [
    'Nota de crédito C',
    {
      atajo: 'ncc',
      entrada: { comprobanteAsociado: { numero: 41, puntoVenta: 3 }, montoTotal: 5000 },
      outage: WITHOUT_NUMBER,
      steps: () => [
        [MENU, 'Emitir nota de crédito'],
        ...over('Factura C', TO_INVOICE),
        [/Total o parcial/, 'Anular el total'],
        NO_OPTIONALS,
        EMIT,
      ],
    },
  ],
  [
    'Nota de débito C',
    {
      atajo: 'ndc',
      entrada: { comprobanteAsociado: { numero: 41, puntoVenta: 3 }, montoTotal: 100 },
      outage: WITHOUT_NUMBER,
      steps: () => [
        [MENU, 'Emitir nota de débito'],
        ...over('Factura C', TO_INVOICE),
        [/Monto de la nota de débito/, '100'],
        NO_OPTIONALS,
        EMIT,
      ],
    },
  ],
  [
    'Repetir una factura C',
    {
      atajo: 'fc',
      entrada: { montoTotal: 5000 },
      outage: WITHOUT_NUMBER,
      prepare: () => answerAssociated(),
      steps: () => [
        [MENU, 'Repetir un comprobante'],
        [/Qué comprobante querés repetir/, 'Factura C'],
        [/Cuál repetimos/, '00003-00000041'],
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Un solo día'],
        NO_OPTIONALS,
        EMIT,
      ],
    },
  ],
  [
    'Cargar un archivo con uno solo',
    {
      atajo: 'fc',
      entrada: { montoTotal: 1500 },
      outage: WITHOUT_NUMBER,
      steps: () => [
        ...fileSteps(
          inputFile({
            concepto: 'servicios',
            ivaReceptor: 'consumidor-final',
            montoTotal: 1500,
            tipoDocumento: 'consumidor-final',
          }),
        ),
        EMIT,
      ],
    },
  ],
  [
    'Factura E, en la vista previa',
    {
      atajo: 'fe',
      entrada: { paisDestino: expect.stringMatching(/^(212|ESTADOS UNIDOS)$/), receptorNombre: 'ACME LLC' },
      outage: WITHOUT_EXPORT_NUMBER,
      steps: () => [[MENU, 'Emitir factura'], ...FE_STEPS],
    },
  ],
  [
    'Nota de crédito E, en la vista previa',
    {
      atajo: 'nce',
      entrada: { comprobanteAsociado: { numero: 1, puntoVenta: 3 } },
      outage: WITHOUT_EXPORT_NUMBER,
      steps: () => [[MENU, 'Emitir nota de crédito'], ...NOTE_E_STEPS],
    },
  ],
];
