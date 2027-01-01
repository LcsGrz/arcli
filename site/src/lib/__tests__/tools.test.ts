import { describe, expect, it } from 'vitest';

import { formatArgentineMoney, parseArgentineAmount } from '../../../../src/lib/numbers/argentine-amount';
import { resolveTaxAmounts } from '../../../../src/modules/billing/billing.amounts';
import { isIvaConditionAllowed } from '../../../../src/modules/billing/billing.iva-receptor';
import { issuedVoucherKind } from '../../../../src/modules/catalog/voucher-kind-map';
import { billingIvaConditionSchema, billingIvaRateSchema } from '../../../../src/modules/catalog/voucher-values';
import { lastMonotributoUpdateCutoff } from '../../../../src/modules/monotributo/monotributo';
import { BUNDLED_MONOTRIBUTO_TABLE } from '../../../../src/modules/monotributo/monotributo.bundled';
import { TOOL_FIELDS } from '../../../scripts/transforms/tools.mjs';
import { resultHtml } from '../docs/tools';
import { formatCents, parseCents } from '../docs/tools/amount';
import { cuitResult } from '../docs/tools/cuit';
import { IVA_RATES, type IvaRate, ivaResult, splitIva } from '../docs/tools/iva';
import { invoiceLetter, letterResult, type Seller } from '../docs/tools/letter';
import { categoryResult, isTableOld } from '../docs/tools/monotributo';

const SELLERS: readonly Seller[] = ['monotributo', 'responsable-inscripto', 'exento'];
const CONDITIONS = billingIvaConditionSchema.options;
const optionsOf = (html: string) => [...html.matchAll(/<option value="([^"]+)"/g)].map(([, value]) => value);

describe('qué factura te toca', () => {
  it.each(SELLERS.flatMap((seller) => CONDITIONS.map((buyer) => [seller, buyer] as const)))(
    '%s a %s: una letra que ARCLI acepta, y la única que le corresponde',
    (seller, buyer) => {
      const letter = invoiceLetter(seller, buyer);
      const accepted = (seller === 'responsable-inscripto' ? (['a', 'b'] as const) : (['c'] as const)).filter(
        (candidate) => isIvaConditionAllowed(candidate, buyer),
      );

      expect(accepted.map((candidate) => candidate.toUpperCase())).toEqual([letter]);
    },
  );

  it('afuera del país, E para todos', () => {
    expect(SELLERS.map((seller) => invoiceLetter(seller, 'exportacion'))).toEqual(['E', 'E', 'E']);
  });

  it('el formulario ofrece todas las condiciones de ARCLI', () => {
    expect(optionsOf(TOOL_FIELDS.letra).sort()).toEqual([...CONDITIONS, 'exportacion'].sort());
  });

  it('a un monotributista le toca A, con el motivo y el comando', () => {
    expect(letterResult('responsable-inscripto', 'responsable-monotributo')).toMatchObject({
      command: 'arcli fa -m 121000 --cs --cuit 20168598204',
      link: { href: 'comprobantes/factura-a/' },
      title: 'Te toca la Factura A',
    });
    expect(letterResult('monotributo', 'consumidor-final').command).toBe('arcli fc -m 15000 --cs --cfinal');
  });
});

describe('importes', () => {
  it.each(['15000', '15.000', '1500,5', '1.500,50', '$ 1.500,50', ' 7 ', '0,01'])('lee "%s" como ARCLI', (raw) => {
    const expected = parseArgentineAmount(raw);

    expect(expected.ok && Math.round(expected.value * 100)).toBe(parseCents(raw));
  });

  it.each(['', '0', '-5', '1500.50', '15 000', '1,234', 'mil', '1.50'])('no acepta "%s", como ARCLI', (raw) => {
    expect(parseArgentineAmount(raw).ok).toBe(false);
    expect(parseCents(raw)).toBeUndefined();
  });

  it('se escriben como en ARCLI', () => {
    for (const cents of [1, 100, 150_050, 1_200_941_045]) {
      expect(formatCents(cents)).toBe(formatArgentineMoney(cents / 100));
    }
  });
});

describe('IVA', () => {
  const rates = Object.keys(IVA_RATES) as IvaRate[];
  const invoice = issuedVoucherKind('fa', undefined);
  const arcli = (cents: number, ivaRate: IvaRate) => {
    const { ivaAmount, netAmount } = resolveTaxAmounts({ ivaRate, totalAmount: cents / 100 }, invoice, '20261231');

    return { iva: Math.round(ivaAmount * 100), net: Math.round(netAmount * 100), total: cents };
  };
  const amounts = [...Array.from({ length: 400 }, (_, index) => index + 1), 999_999, 12_345_678_901, 1_000_000_000_007];

  it('tiene las alícuotas de ARCLI, también en el formulario', () => {
    expect([...rates].sort()).toEqual(rates.filter((rate) => billingIvaRateSchema.safeParse(rate).success).sort());
    expect(optionsOf(TOOL_FIELDS.iva).sort()).toEqual([...rates].sort());
  });

  it.each(rates)('al %s%%, separa con los mismos centavos que ARCLI, y al revés vuelve al mismo total', (rate) => {
    for (const cents of amounts) {
      expect(splitIva(cents, rate, 'sacar')).toEqual(arcli(cents, rate));

      const added = splitIva(cents, rate, 'agregar');

      expect(added.net).toBe(cents);
      expect(splitIva(added.total, rate, 'sacar')).toEqual(added);
    }
  });

  it('un importe mal escrito dice cómo escribirlo', () => {
    expect(ivaResult('12.10', '21', 'sacar')).toMatchObject({ title: 'Revisá el importe', tone: 'aviso' });
    expect(ivaResult('12.100', '21', 'sacar').rows).toEqual([
      ['Neto', '$ 10.000'],
      ['IVA 21%', '$ 2.100'],
      ['Total', '$ 12.100'],
    ]);
  });
});

describe('categoría del monotributo', () => {
  const { categories, validFrom } = BUNDLED_MONOTRIBUTO_TABLE;
  const write = (pesos: number) => String(pesos).replace('.', ',');

  it.each(categories.map((category) => [category.letter, category] as const))(
    '%s: justo en el tope entra, con su cuota de servicios o de ventas',
    (letter, { grossIncomeLimit, monthlyFee }) => {
      for (const activity of ['sales', 'services'] as const) {
        const result = categoryResult(write(grossIncomeLimit), activity, validFrom);

        expect(result.title).toBe(`Categoría ${letter}`);
        expect(result.rows).toEqual(
          expect.arrayContaining([
            ['Cuota por mes', formatArgentineMoney(monthlyFee[activity])],
            ['Te queda', '$ 0'],
          ]),
        );
      }
    },
  );

  it('un centavo más pasa a la siguiente, y pasada la última queda afuera', () => {
    const titles = categories.map(
      ({ grossIncomeLimit }) =>
        categoryResult(write(Math.round(grossIncomeLimit * 100 + 1) / 100), 'services', validFrom).title,
    );

    expect(titles).toEqual([
      ...categories.slice(1).map(({ letter }) => `Categoría ${letter}`),
      'Con esa facturación quedás afuera del monotributo',
    ]);
  });

  it('avisa que la tabla puede ser vieja los mismos días que ARCLI', () => {
    for (const today of [
      '20260731',
      '20260801',
      '20260802',
      '20270131',
      '20270201',
      '20270202',
      '20270801',
      '20270802',
    ]) {
      expect([today, isTableOld(today)]).toEqual([today, validFrom < lastMonotributoUpdateCutoff(today)]);
    }
  });
});

describe('revisar un CUIT', () => {
  it('bien escrito: lo dice y aclara que no le preguntó a ARCA', () => {
    const result = cuitResult('20-16859820-4');

    expect(result.title).toBe('20-16859820-4 está bien escrito');
    expect(result.text).toContain('No le preguntamos a ARCA');
  });

  it.each([
    ['20-16859820-5', 'El dígito verificador no coincide; revisá que esté bien escrito.'],
    ['123', 'Debe tener 11 dígitos, con o sin guiones.'],
  ])('mal escrito (%s): dice por qué', (raw, text) => {
    expect(cuitResult(raw)).toEqual({ text, title: 'Ese CUIT está mal escrito', tone: 'aviso' });
  });
});

describe('resultHtml', () => {
  it('escapa todo lo que muestra', () => {
    const html = resultHtml({ command: '<a>', rows: [['<b>', '<c>']], text: '<d>', title: '<e>', tone: 'bien' });

    expect(html).not.toMatch(/<[abcde]>/);
  });
});
