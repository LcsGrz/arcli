import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { addClientsFromVouchers, type ClientCandidate } from '../../../modules/clients/client-from-vouchers';
import type { ClientData } from '../../../modules/clients/client-store';
import { LocalDataError } from '../../../modules/local-data/local-data-error';
import { memoryClientStore } from '../../../testing/client-stores';
import { stripAnsi, uiSymbol, visibleWidth } from '../../../ui';
import {
  clientCandidateChoice,
  clientsFromVouchersPadronWarnings,
  failureReason,
  formatClientsFailedFromVouchers,
} from '../client-from-vouchers.presenter';
import { multiSelect } from '../multi-select';

/*
 * "Agregar desde tus comprobantes": el motivo de lo que no se guardó no nombra flags (los errores de `addClient` son
 * los de `clientes agregar`), y las filas de la lista entran en 40 columnas como las dibuja `multiSelect`.
 */

const candidate = (data: ClientData, cantidad = 1): ClientCandidate => ({
  cantidad,
  data,
  ultimo: { cae: '76100000000001', fecha: '2026-12-01', numero: 1, puntoVenta: 2, servicio: 'wsfe', tipo: 1 },
});

const NO_PADRON = {
  clock: { now: () => new Date('2026-12-09T15:00:00.000Z') },
  enabled: false,
  environment: 'produccion' as const,
  gateway: () => {
    throw new Error('No se consulta.');
  },
};

/** Lo que `addClient` rechaza de lo que puede traer un comprobante: un caso por dato. */
const REJECTED: readonly ClientData[] = [
  { nombre: 'CUIT mal', numeroDocumento: '30700000009', tipoDocumento: 80 },
  { nombre: 'CUIL mal', numeroDocumento: '20111111111', tipoDocumento: 86 },
  { nombre: 'DNI mal', numeroDocumento: '1', tipoDocumento: 96 },
  { nombre: 'Ya guardado', numeroDocumento: '20201797064', tipoDocumento: 80 },
  { nombre: '   ', numeroDocumento: '30700000008', tipoDocumento: 80 },
  { domicilio: '   ', nombre: 'Domicilio vacío', numeroDocumento: '20111111112', tipoDocumento: 80 },
  { cuitPais: '123', nombre: 'CUIT del país mal', pais: 212 },
  { idImpositivo: '   ', nombre: 'ID vacío', pais: 203 },
];

describe('lo que no se guardó, sin flags', () => {
  it('ningún motivo de un error de addClient nombra un flag ni un comando', async () => {
    const store = memoryClientStore([{ nombre: 'Ya está', numeroDocumento: '20201797064', tipoDocumento: 80 }]);

    const { results } = await addClientsFromVouchers(
      store,
      REJECTED.map((data) => candidate(data)),
      { countries: async () => [{ code: 212, name: 'ESTADOS UNIDOS' }], padron: NO_PADRON },
    );
    const reasons = results.flatMap((result) => (result.kind === 'failed' ? [failureReason(result.error)] : []));

    // Todos fallan: si uno pasara, el test dejaría de mirar su error.
    expect(results.map(({ kind }) => kind)).toEqual(REJECTED.map(() => 'failed'));
    expect(reasons.filter((reason) => /--|`|arcli /.test(reason))).toEqual([]);
  });
});

/** Dibuja la lista de verdad y devuelve las líneas de las opciones. */
async function renderedRows(choices: ReadonlyArray<{ readonly name: string; readonly value: number }>) {
  const input = new PassThrough();
  const output = new PassThrough();
  let screen = '';

  output.on('data', (chunk: Buffer) => {
    screen += chunk.toString();
  });

  const answer = multiSelect(
    {
      backLabel: '← Volver',
      choices,
      message: '¿A cuáles agregamos como clientes?',
      pageSize: 12,
      selected: [],
      theme: { style: { description: (text: string) => text, keysHelpTip: () => '' } },
    },
    { input, output },
  );

  await new Promise((resolve) => setTimeout(resolve, 5));
  input.write('\r');
  await answer;

  const lines = stripAnsi(screen).split('\n');

  return lines.filter((line) => line.includes(uiSymbol('unselected')));
}

describe('las filas de la lista', () => {
  it('con un nombre de hasta 32 letras, cada fila entra en 40 columnas con el cursor y la marca', async () => {
    const names = ['Panadería La Espiga SRL', 'Distribuidora del Litoral S.A.', 'Juan Pérez', 'CUIT 30-70000000-8'];
    const choices = names.map((nombre, index) => ({
      name: clientCandidateChoice(candidate({ nombre, numeroDocumento: '30700000008', tipoDocumento: 80 }, 128)).name,
      value: index,
    }));
    const rows = await renderedRows(choices);

    expect(rows).toHaveLength(names.length);
    expect(rows.filter((row) => visibleWidth(row.trimEnd()) > 40)).toEqual([]);
  });
});

describe('los textos de lo que pasó', () => {
  it('con el padrón sin autorizar no manda a "Actualizar desde el padrón"; si no respondió, sí', () => {
    const notAuthorized = clientsFromVouchersPadronWarnings({
      padronFailure: new AppError('El certificado no está autorizado.', { code: 'PADRON_SERVICE_NOT_AUTHORIZED' }),
      results: [],
    });
    const unavailable = clientsFromVouchersPadronWarnings({
      padronFailure: new AppError('ARCA no respondió.', { code: 'ARCA_UNAVAILABLE' }),
      results: [],
    });

    expect(notAuthorized.join('')).not.toContain('Actualizar desde el padrón');
    expect(unavailable.join('')).toContain('desde la ficha de cada cliente');
    expect(unavailable.join('')).toContain('reemplaza');
  });

  it('la base que no deja guardar el último no dice "No se siguió con los demás"', () => {
    const error = new LocalDataError('locked', 'database is locked');
    const last = stripAnsi(
      formatClientsFailedFromVouchers({
        baseFailure: error,
        results: [
          {
            candidate: candidate({ nombre: 'Solo', numeroDocumento: '20111111112', tipoDocumento: 80 }),
            error,
            kind: 'failed',
          },
        ],
      }) ?? '',
    );

    expect(last).toContain('No se pudo guardar en tus clientes');
    expect(last).not.toContain('No se siguió');
  });
});
