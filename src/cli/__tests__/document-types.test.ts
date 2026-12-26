import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { buildArcaQrUrl } from '../../../packages/pdf/src/qr';
import { CONSUMER_IDENTIFICATION_THRESHOLD } from '../../modules/billing/billing.iva-receptor';
import { CONSUMER_IDENTIFICATION_THRESHOLD_RULE } from '../../modules/billing/billing.rules';
import { documentTypeCode, documentTypeFromCode, documentTypeLabel } from '../../modules/catalog/arca-codes';
import { VOUCHER_KIND_MAP } from '../../modules/catalog/voucher-kind-map';
import { type BillingDocumentType, billingDocumentTypeSchema } from '../../modules/catalog/voucher-values';
import { receiverChoices } from '../../modules/interactive/choices';
import { consumerDocumentChoices, type ConsumerDocumentType } from '../../modules/interactive/consumer-identification';
import { copiedReceiverNotice } from '../../modules/interactive/invoice-copy';
import { PARAMETER_TABLE_HELP } from '../../modules/parameters/parameters.presenter';
import {
  capturePdfData,
  failure,
  json,
  useSavedClientFixture,
  warningsOf,
  wsfeSent,
} from '../commands/__tests__/saved-client.fixture';
import { DOCUMENT_PROMPTS } from '../interactive/receiver-padron';
import { VOUCHER_TOOLS } from '../mcp/mcp-voucher-tools';

/**
 * Cada tipo de documento del catálogo, en todos los lugares que lo nombran. Sumar uno a `billingDocumentTypeSchema` sin
 * llevarlo a alguno falla acá (o antes, en `NUMBERS`, que no compila sin él).
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('./clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const fixture = useSavedClientFixture();
const { run, writeInput } = fixture;

/** Un número válido de cada tipo y cómo se muestra. */
const NUMBERS: Readonly<Record<ConsumerDocumentType, readonly [number, string]>> = {
  cuil: [27222222228, '27-22222222-8'],
  cuit: [30711111111, '30-71111111-1'],
  dni: [30123456, '30.123.456'],
  pasaporte: [30123456, '30123456'],
};
const ALL = billingDocumentTypeSchema.options;
const IDENTIFIED = ALL.filter((type): type is ConsumerDocumentType => type !== 'consumidor-final');
const EMIT = ['--emitir', '--json'];
const SAVE = ['--guardar-cliente'];
const flagOf = (type: BillingDocumentType) => `--${type}`;

describe.each(IDENTIFIED)('el documento %s', (type) => {
  const [number, shown] = NUMBERS[type];
  const label = documentTypeLabel(documentTypeCode(type));

  it('tiene nombre en la tabla, en las dos direcciones', () => {
    expect(documentTypeFromCode(documentTypeCode(type))).toBe(type);
    expect(label).not.toMatch(/^\d+$/);
  });

  it('ARCA recibe lo mismo por su flag y por `--cargar`, y el PDF, el QR y los listados lo nombran', async () => {
    const pdfs = capturePdfData(fixture);
    const sale = { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 1000 };
    const path = writeInput('comprobante.json', { ...sale, numeroDocumento: number, tipoDocumento: type });

    json(await run('fc', '-m', '1000', '--cs', '--ir-cf', flagOf(type), String(number), ...EMIT));
    json(await run('fc', '--cargar', path, ...EMIT));

    const received = expect.objectContaining({ DocNro: number, DocTipo: documentTypeCode(type) });

    expect(wsfeSent()).toEqual([received, received]);

    const [pdf] = pdfs();
    const qr = JSON.parse(
      Buffer.from(new URL(buildArcaQrUrl(pdf!)).searchParams.get('p') ?? '', 'base64').toString(),
    ) as unknown;

    expect(pdf?.receptor).toMatchObject({ documentoNro: String(number), documentoTipo: label });
    expect(qr).toMatchObject({ nroDocRec: number, tipoDocRec: documentTypeCode(type) });
    expect((await run('comprobantes')).stdout).toContain(`${label} ${shown}`);
  });

  it('se elige en el asistente, como receptor y para identificar al consumidor final', () => {
    expect(receiverChoices('b').map(({ value }) => value)).toContain(type);
    expect(consumerDocumentChoices().map(({ value }) => value)).toContain(type);
    expect(DOCUMENT_PROMPTS[type].validate(String(number))).toBe(true);
  });

  it('`--guardar-cliente` lo guarda o avisa que no, y emite igual', async () => {
    const result = await run('fc', '-m', '1', '--cs', '--ir-cf', flagOf(type), String(number), ...EMIT, ...SAVE);
    const saved = (await fixture.store().list()).map(({ tipoDocumento }) => tipoDocumento);

    expect(json(result)).toHaveProperty('cae');
    expect(saved.length > 0 || warningsOf(result).includes('No se guardó el receptor como cliente')).toBe(true);
    expect(saved).toEqual(saved.length > 0 ? [documentTypeCode(type)] : []);
  });

  it('no va con otro receptor: el error lo nombra', async () => {
    const { error } = failure(await run('fc', '-m', '1', '--cs', flagOf(type), String(number), '--cfinal'));

    expect(error).toContain(`\`${flagOf(type)}\``);
  });

  it('con `--cliente` son dos receptores: el error nombra su flag', async () => {
    const { error } = failure(
      await run('fc', '-m', '1', '--cs', flagOf(type), String(number), '--cliente', 'acme', '--previsualizar'),
    );

    expect(error).toContain(`\`${flagOf(type)}\``);
  });
});

describe('los textos que enumeran los documentos', () => {
  const failureOfThreshold = CONSUMER_IDENTIFICATION_THRESHOLD_RULE.check(
    { documentType: 'consumidor-final', totalAmount: CONSUMER_IDENTIFICATION_THRESHOLD },
    { exchangeRate: 1, today: '20261111', voucherKind: VOUCHER_KIND_MAP.fb },
  );
  const threshold = typeof failureOfThreshold === 'object' ? failureOfThreshold.message : failureOfThreshold;
  const voucherHelp = async () => (await run('fc', '--ayuda')).stdout;

  it.each(IDENTIFIED)('%s está en todos', async (type) => {
    expect(threshold).toContain(`\`${flagOf(type)}\``);
    expect(PARAMETER_TABLE_HELP.documentos).toContain(`\`${flagOf(type)}\``);
    expect((await voucherHelp()).replace(/\s+/g, ' ')).toMatch(
      new RegExp(`Una sola identidad del receptor:[^.]*${flagOf(type)}\\b`),
    );
    expect(copiedReceiverNotice({ documentType: type }, VOUCHER_KIND_MAP.fcea) ?? 'admite un CUIT').not.toContain(
      'undefined',
    );
  });

  it('`arcli mcp` y docs/input-output.md dan todos los valores de `tipoDocumento`', () => {
    const schemas = JSON.stringify(VOUCHER_TOOLS.map(({ input }) => input.shape.comprobante.description));
    const row = readFileSync('docs/input-output.md', 'utf8')
      .split('\n')
      .find((line) => line.startsWith('| `tipoDocumento` ') && line.includes('string'));

    for (const type of ALL) {
      expect(schemas).toContain(type);
      expect(row).toContain(`\`${type}\``);
    }
  });
});
