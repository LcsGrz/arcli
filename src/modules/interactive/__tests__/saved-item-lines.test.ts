import { describe, expect, it } from 'vitest';

import type { StoredItem } from '../../items/item-store';
import { voucherItemsOf } from '../../items/saved-items';
import { formatItemArgument, type VoucherItemInput } from '../../vouchers/voucher-item';
import { lineFromSaved, linkedToSaved, relinkedLine, savedItemsFor, savedTwin } from '../saved-item-lines';

const item = (values: Partial<StoredItem>): StoredItem => ({
  createdAt: '2026-01-01T00:00:00.000Z',
  descripcion: 'Remera lisa',
  id: '7b0c7f0e-6d0b-4a53-9a5c-1c0f8f1b2a10',
  moneda: 'PES',
  precio: 15000,
  unidad: 'unidad',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...values,
});

const REMERA = item({ alias: 'remera' });
const unitKey = (line: VoucherItemInput) => line.unit ?? 'unidad';
const asIs = (line: VoucherItemInput) => line;

describe('los ítems guardados al cargar un comprobante', () => {
  it('ofrece los de la moneda del comprobante, escrita como sea, y cuenta los demás', () => {
    const usd = item({ id: 'usd', moneda: 'DOL' });

    expect(savedItemsFor([REMERA, usd], 'USD')).toEqual({ hidden: 1, shown: [usd] });
    expect(savedItemsFor([REMERA, usd], 'ARS')).toEqual({ hidden: 1, shown: [REMERA] });
  });

  it('el renglón es el de `--item "@…"`, con cómo nombrarlo', () => {
    const [fromCommand] = voucherItemsOf([{ cantidad: 1, item: 'remera' }], [REMERA]);
    const line = lineFromSaved(REMERA, [REMERA]);

    expect(line).toEqual({ ...fromCommand, savedItem: { ...fromCommand?.savedItem, commandRef: 'remera' } });
    expect(formatItemArgument({ ...line, quantity: 2 })).toBe('@remera|2');
  });

  it('sin alias lo nombra la descripción y, si es de varios, el id', () => {
    const lisa = item({});
    const other = item({ id: 'otro', moneda: 'DOL' });

    expect(lineFromSaved(lisa, [lisa]).savedItem?.commandRef).toBe('Remera lisa');
    expect(lineFromSaved(lisa, [lisa, other]).savedItem?.commandRef).toBe(lisa.id);
  });

  it('otra cantidad u otro precio conservan el vínculo; otra descripción o unidad, no', () => {
    const start = lineFromSaved(REMERA, [REMERA]);
    const written: VoucherItemInput = {
      description: start.description,
      quantity: 3,
      unit: start.unit,
      unitPrice: 18000,
    };

    expect(formatItemArgument(relinkedLine(written, start, 'ARS'))).toBe('@remera|3|18000');
    expect(relinkedLine({ ...written, description: 'Otra' }, start, 'ARS').savedItem).toBeUndefined();
    expect(relinkedLine({ ...written, unit: 'kg' }, start, 'ARS').savedItem).toBeUndefined();
  });

  it('con otra moneda, el precio escrito es el del comprobante aunque sea el mismo número', () => {
    const start = lineFromSaved(REMERA, [REMERA]);
    const written: VoucherItemInput = {
      description: start.description,
      quantity: 1,
      unit: start.unit,
      unitPrice: 15000,
    };

    expect(relinkedLine(written, start, 'USD').savedItem).not.toHaveProperty('storedPrice');
  });

  it('el recién guardado usa `@` solo si lo guardado dice lo mismo', () => {
    const line = { description: 'Yerba', quantity: 2, unit: 'kilos', unitPrice: 100 };
    const saved = item({ descripcion: 'Yerba', precio: 100, unidad: 'kg' });
    const link = (written: VoucherItemInput) =>
      linkedToSaved(written, saved, { fromSaved: asIs, stored: [saved], unitKey }).savedItem;

    expect(link({ ...line, unit: 'kg' })?.commandRef).toBe('Yerba');
    expect(link(line)).not.toHaveProperty('commandRef');
    expect(link(line)?.id).toBe(saved.id);
  });

  it('el recién guardado con otro precio va escrito en el comando, sin `@`', () => {
    const saved = item({ descripcion: 'Yerba', precio: 100, unidad: 'kg' });
    const argument = (unitPrice: number) =>
      formatItemArgument(
        linkedToSaved({ description: 'Yerba', quantity: 2, unit: 'kg', unitPrice }, saved, {
          fromSaved: asIs,
          stored: [saved],
          unitKey,
        }),
      );

    expect(argument(100)).toBe('@Yerba|2');
    expect(argument(120)).toBe('Yerba|2|120|kg');
  });
});

describe('el ya guardado con la misma descripción y moneda', () => {
  const line: VoucherItemInput = { description: 'remera  LISA', quantity: 1, unit: 'u', unitPrice: 15000 };
  const twin = (values: Partial<VoucherItemInput>, currency = 'PES') =>
    savedTwin([REMERA], { ...line, ...values }, { currency, unit: String(values.unit ?? 'unidad') });

  it('lo encuentra sin mirar mayúsculas ni espacios, con la unidad escrita de cualquier forma', () => {
    expect(twin({})).toEqual({ item: REMERA, same: true });
    expect(twin({ unit: 'unidades' }, 'ARS')).toEqual({ item: REMERA, same: true });
  });

  it.each([{ unitPrice: 1 }, { unit: 'kg' }, { code: 'R-1' }])(
    'con %o es el mismo nombre con otros datos',
    (values) => {
      expect(twin(values)).toEqual({ item: REMERA, same: false });
    },
  );

  it('otra descripción o moneda no es el mismo', () => {
    expect(twin({ description: 'Remera' })).toBeUndefined();
    expect(twin({}, 'USD')).toBeUndefined();
  });

  it('entre dos del mismo nombre prefiere el que dice lo mismo', () => {
    const other = item({ id: 'otro', precio: 1 });

    expect(savedTwin([other, REMERA], line, { currency: 'PES', unit: 'unidad' })).toEqual({ item: REMERA, same: true });
  });
});
