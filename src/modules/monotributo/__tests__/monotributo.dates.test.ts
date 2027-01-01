import { describe, expect, it } from 'vitest';

import {
  findMonotributoReminders,
  homeReminder,
  monotributoDueDates,
  type MonotributoRemindersInput,
  monotributoReminderText,
} from '../monotributo.dates';
import { MemoryMonotributoStore, type SavedOwnCategory } from '../monotributo.store';

/** Los avisos de la cuota y la recategorización, según el día en la Argentina. */

const noon = (day: string) => new Date(`${day}T15:00:00Z`);
const textsAt = (now: Date) => monotributoDueDates(now).map(monotributoReminderText);
const textsOn = (day: string) => textsAt(noon(day));

const quota = (day: string) => `La cuota del monotributo vence el ${day}.`;
const movableQuota = (day: string) => `La cuota del monotributo vence el ${day} y puede pasar al día hábil siguiente.`;
const recategorization = (day: string) => `Hasta el ${day} podés recategorizarte.`;
const movableRecategorization = (day: string) =>
  `Podés recategorizarte hasta el ${day}, que puede pasar al día hábil siguiente.`;

describe('la cuota, del 15 al 20', () => {
  it.each([
    ['2026-10-14', []],
    ['2026-10-15', [quota('20/10')]],
    ['2026-10-20', [quota('20/10')]],
    ['2026-10-21', []],
  ])('el %s', (day, expected) => expect(textsOn(day)).toEqual(expected));

  // El 20/02/2027 es sábado y el 20/12/2026, domingo.
  it.each([
    ['2027-02-15', [movableQuota('20/02')]],
    ['2027-02-20', [movableQuota('20/02')]],
    ['2027-02-22', [movableQuota('20/02')]],
    ['2027-02-23', []],
    ['2026-12-21', [movableQuota('20/12')]],
    ['2026-12-22', []],
  ])('si cae en fin de semana sigue hasta el lunes: el %s', (day, expected) => expect(textsOn(day)).toEqual(expected));
});

describe('la recategorización, del 15/01 al 05/02 y del 15/07 al 05/08', () => {
  it.each([
    ['2027-01-14', []],
    ['2027-01-15', [quota('20/01'), recategorization('05/02')]],
    ['2027-01-20', [quota('20/01'), recategorization('05/02')]],
    ['2027-01-21', [recategorization('05/02')]],
    ['2027-02-01', [recategorization('05/02')]],
    ['2027-02-05', [recategorization('05/02')]],
    ['2027-02-06', []],
    ['2026-07-14', []],
    ['2026-07-31', [recategorization('05/08')]],
    ['2026-08-05', [recategorization('05/08')]],
    ['2026-08-06', []],
  ])('el %s', (day, expected) => expect(textsOn(day)).toEqual(expected));

  // El 05/02/2028 es sábado y el 05/08/2029, domingo.
  it.each([
    ['2028-01-31', [movableRecategorization('05/02')]],
    ['2028-02-07', [movableRecategorization('05/02')]],
    ['2028-02-08', []],
    ['2029-08-06', [movableRecategorization('05/08')]],
    ['2029-08-07', []],
  ])('si cae en fin de semana sigue hasta el lunes: el %s', (day, expected) => expect(textsOn(day)).toEqual(expected));
});

it('el día es el de la Argentina, no el de UTC', () => {
  expect(textsAt(new Date('2026-10-15T02:59:59Z'))).toEqual([]);
  expect(textsAt(new Date('2026-10-15T03:00:00Z'))).toEqual([quota('20/10')]);
  expect(textsAt(new Date('2026-10-21T02:59:59Z'))).toEqual([quota('20/10')]);
  expect(textsAt(new Date('2026-10-21T03:00:00Z'))).toEqual([]);
});

describe('el de Inicio', () => {
  it('entra en una línea de 80 columnas, con los 3 espacios de la barra', () => {
    for (const day of ['2026-12-20', '2027-01-20', '2027-02-01', '2028-02-05']) {
      expect(homeReminder(monotributoDueDates(noon(day)))?.text.length).toBeLessThanOrEqual(77);
    }
  });

  it('uno solo, el que vence antes; el de la recategorización dice dónde mirar lo facturado', () => {
    expect(homeReminder(monotributoDueDates(noon('2026-10-01')))).toBeUndefined();
    expect(homeReminder(monotributoDueDates(noon('2027-01-16')))).toEqual({ text: quota('20/01') });
    expect(homeReminder(monotributoDueDates(noon('2027-01-25')))).toEqual({
      hint: 'Mirá cuánto facturaste en Consultas.',
      text: recategorization('05/02'),
    });
  });
});

describe('a quién', () => {
  const CUIT = 20111111112;
  const own = (changes: Partial<SavedOwnCategory> = {}): SavedOwnCategory => ({
    consultedOn: '20261001',
    cuit: String(CUIT),
    environment: 'produccion',
    letter: 'D',
    ...changes,
  });
  const remindersOf = ({
    category,
    ...changes
  }: { readonly category?: SavedOwnCategory } & Partial<MonotributoRemindersInput> = {}) =>
    findMonotributoReminders({
      config: { emisor: { condicionIva: 'responsable-monotributo' } },
      cuit: CUIT,
      environment: 'produccion',
      now: noon('2026-10-16'),
      openCategories: () => new MemoryMonotributoStore(category ? { ownCategory: category } : {}),
      ...changes,
    }).length;

  it('a quien figura como monotributista en la config, o con su categoría o su tope guardados', () => {
    expect(remindersOf()).toBe(1);
    expect(remindersOf({ category: own(), config: {} })).toBe(1);
    expect(remindersOf({ config: { monotributo: { tope: 1_000_000 } } })).toBe(1);
  });

  it('a nadie más: otra condición, sin saberlo o si el padrón dijo que no tiene categoría', () => {
    expect(remindersOf({ category: own(), config: { emisor: { condicionIva: 'responsable-inscripto' } } })).toBe(0);
    expect(remindersOf({ config: {} })).toBe(0);
    expect(remindersOf({ category: own({ letter: null }) })).toBe(0);
    expect(remindersOf({ category: own({ cuit: '20222222223' }), config: {} })).toBe(0);
  });

  it('lo que acaba de contestar ARCA le gana a la config', () => {
    expect(remindersOf({ isMonotributista: false })).toBe(0);
    expect(remindersOf({ config: {}, isMonotributista: true })).toBe(1);
  });

  it('en testing, apagado o si no se puede leer lo guardado, nada', () => {
    const config = { emisor: { condicionIva: 'responsable-monotributo' } } as const;

    expect(remindersOf({ environment: 'testing' })).toBe(0);
    expect(remindersOf({ config: { ...config, monotributo: { avisos: false } } })).toBe(0);
    expect(remindersOf({ config: { ...config, monotributo: { avisos: true } } })).toBe(1);
    expect(
      remindersOf({
        openCategories: () => {
          throw new Error('sin permisos');
        },
      }),
    ).toBe(0);
  });
});
