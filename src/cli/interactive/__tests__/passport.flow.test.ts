import { describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';

import { EDIT, WHAT_TO_EDIT } from './emission-edit.harness';
import { throughAssistant } from './input-parity.fixture';
import {
  EMIT,
  expectFinished,
  invoiceFlow,
  NO_OPTIONALS,
  noteFlow,
  type OnePathRun,
  receiptFlow,
  runAssistant,
  useOnePathFixture,
} from './one-path.fixture';
import type { Steps } from './one-path.prompts';

/** El receptor con pasaporte en el asistente: lo que recibe ARCA y el comando equivalente. */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../prompts', async (original) =>
  (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>()),
);

useOnePathFixture();

const PASSPORT: Steps = [
  [/A quién/, 'Con pasaporte'],
  [/^Pasaporte del receptor/, '123456'],
];
const FINAL_CONSUMER = [/Condición frente al IVA/, 'Consumidor final'] as const;
const NAME = /^Nombre o razón social del receptor/;
const issue = (voucher: string, ...name: Steps): Steps => [
  [/Qué (comprobante|recibo)/, voucher],
  ...PASSPORT,
  FINAL_CONSUMER,
  [/Qué estás (facturando|cobrando)/, 'Servicios'],
  [/Monto total/, '1000'],
  NO_OPTIONALS,
  ...name,
  EMIT,
];
const noteOn = (invoice: string, afterReceiver: Steps = [], name: Steps = []): Steps => [
  [/Sobre qué comprobante/, 'Facturas'],
  [/Qué factura\?/, invoice],
  [/A qué la asociamos/, 'A un período'],
  [/Período desde/, '1/11/2026'],
  [/Período hasta/, '10/11/2026'],
  ...PASSPORT,
  [/Qué concepto/, 'Servicios'],
  [/Monto de la nota/, '1000'],
  FINAL_CONSUMER,
  ...afterReceiver,
  NO_OPTIONALS,
  ...name,
  EMIT,
];

describe('el pasaporte en el asistente', () => {
  it.each([
    ['fc', 11, invoiceFlow, issue('Factura C')],
    ['fb', 6, invoiceFlow, issue('Factura B', [NAME, 'Hans Ficticio'])],
    ['rc', 15, receiptFlow, issue('Recibo C')],
    ['ncc', 13, noteFlow('credito'), noteOn('Factura C')],
    ['ncb', 8, noteFlow('credito'), noteOn('Factura B', [[/Alícuota de IVA/, '21%']], [[NAME, 'Hans Ficticio']])],
  ] as const)('%s: ARCA recibe el 94 y el comando equivalente lo escribe', async (shortcut, type, flow, steps) => {
    const result = await runAssistant(flow, { steps });

    expectFinished(result, steps);
    expect(result.requests).toEqual([expect.objectContaining({ CbteTipo: type, DocNro: 123456, DocTipo: 94 })]);
    expect(result.before.join('\n')).toMatch(new RegExp(`arcli ${shortcut} [\\s\\S]*--pasaporte\\s+123456\\s+--ir-cf`));
  });

  it('identifica a un consumidor final desde el tope', async () => {
    const steps: Steps = [
      [/comprobante/, 'Factura B'],
      [/A quién/, 'Consumidor final'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '10.000.000'],
      [/Documento del consumidor final/, 'Pasaporte'],
      [/^Pasaporte del consumidor final/, '123456'],
      NO_OPTIONALS,
      [NAME, 'Hans Ficticio'],
      EMIT,
    ];
    const result = await runAssistant(invoiceFlow, { steps });

    expectFinished(result, steps);
    expect(result.requests).toEqual([
      expect.objectContaining({ CondicionIVAReceptorId: 5, DocNro: 123456, DocTipo: 94 }),
    ]);
  });

  it('con letras lo dice en la pregunta', async () => {
    const steps: Steps = [
      [/comprobante/, 'Factura C'],
      [/A quién/, 'Con pasaporte'],
      [/^Pasaporte del receptor/, 'AAB123456'],
    ];

    expect(await throughAssistant(steps)).toBe(
      'El pasaporte no es válido: ARCA solo recibe los números del pasaporte, sin letras.',
    );
  });

  const shown = (result: OnePathRun) => stripAnsi(result.before.join('\n')).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

  it('en la B pregunta el nombre, y va en el comando equivalente', async () => {
    const steps = issue('Factura B', [NAME, 'Hans Ficticio']);
    const result = await runAssistant(invoiceFlow, { steps });

    expectFinished(result, steps);
    expect(shown(result)).toMatch(/--receptor-nombre ["']Hans Ficticio["']/);
    expect(shown(result)).not.toContain('Libro IVA');
  });

  it('sin el nombre avisa, sin nombrar el flag, y emite igual', async () => {
    const steps = issue('Factura B', [NAME, '']);
    const result = await runAssistant(invoiceFlow, { steps });

    expectFinished(result, steps);
    expect(shown(result)).toContain('no vas a poder armar el Libro IVA de ese mes. Agregalo antes de emitir.');
    expect(shown(result)).not.toContain('--receptor-nombre');
    expect(result.requests).toHaveLength(1);
  });

  it('el nombre se agrega con "No, editar datos"', async () => {
    const steps: Steps = [
      ...issue('Factura B', [NAME, '']).slice(0, -1),
      EDIT,
      [WHAT_TO_EDIT, ['Nombre del receptor']],
      [NAME, 'Hans Ficticio'],
      EMIT,
    ];
    const result = await runAssistant(invoiceFlow, { steps });

    expectFinished(result, steps);
    expect(shown(result)).toMatch(/--receptor-nombre ["']Hans Ficticio["']/);
  });

  it('con otro pasaporte lo vuelve a preguntar: el nombre era de otra persona', async () => {
    const steps: Steps = [
      ...issue('Factura B', [NAME, 'Hans Ficticio']).slice(0, -1),
      EDIT,
      [WHAT_TO_EDIT, ['Receptor']],
      [/A quién/, 'Con pasaporte'],
      [/^Pasaporte del receptor/, '654321'],
      FINAL_CONSUMER,
      [NAME, 'Eva Ficticia'],
      EMIT,
    ];
    const result = await runAssistant(invoiceFlow, { steps });

    expectFinished(result, steps);
    expect(result.requests).toEqual([expect.objectContaining({ DocNro: 654321 })]);
    expect(shown(result)).toMatch(/--receptor-nombre ["']Eva Ficticia["']/);
  });

  it('el pasaporte de "Datos del consumidor final" también lo pregunta, y si cambia, de nuevo', async () => {
    const consumer = (number: string): Steps => [
      [/Documento del consumidor final/, 'Pasaporte'],
      [/^Pasaporte del consumidor final/, number],
    ];
    const steps: Steps = [
      [/comprobante/, 'Factura B'],
      [/A quién/, 'Consumidor final'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '1000'],
      [/Agregamos/, ['Datos del consumidor final']],
      ...consumer('123456'),
      [NAME, 'Hans Ficticio'],
      EDIT,
      [WHAT_TO_EDIT, ['Opcionales']],
      [/Agregamos/, ['Datos del consumidor final']],
      ...consumer('654321'),
      [NAME, 'Eva Ficticia'],
      EMIT,
    ];
    const result = await runAssistant(invoiceFlow, { steps });

    expectFinished(result, steps);
    expect(result.requests).toEqual([expect.objectContaining({ DocNro: 654321, DocTipo: 94 })]);
    expect(shown(result)).toMatch(/--receptor-nombre ["']Eva Ficticia["']/);
  });
});
