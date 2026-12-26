import { EXPORT_OTHER_UNIT_CODE } from './export-values';

/*
 * Las unidades comunes de un ítem, en el orden en que se ofrecen. En A, B y C la unidad es un texto del PDF; en la E va
 * el código de ARCA (`FEXGetPARAM_UMed`, visto en testing el 25/12/2026), que no tiene horas: van como "otras unidades".
 */
export interface CommonUnit {
  readonly arcaCode: number;
  readonly singular: string;
  readonly plural: string;
  /** Otras formas de escribirla. */
  readonly aliases: readonly string[];
}

/** La de un ítem que no dice otra. */
export const DEFAULT_UNIT = 'unidad';

export const COMMON_UNITS: readonly CommonUnit[] = [
  { arcaCode: 7, singular: DEFAULT_UNIT, plural: 'unidades', aliases: ['u'] },
  { arcaCode: EXPORT_OTHER_UNIT_CODE, singular: 'hora', plural: 'horas', aliases: ['h', 'hs'] },
  { arcaCode: 1, singular: 'kg', plural: 'kg', aliases: ['kilo', 'kilos', 'kilogramo', 'kilogramos'] },
  { arcaCode: 14, singular: 'gramo', plural: 'gramos', aliases: ['g', 'gr'] },
  { arcaCode: 5, singular: 'litro', plural: 'litros', aliases: ['l', 'lt', 'lts'] },
  { arcaCode: 2, singular: 'metro', plural: 'metros', aliases: ['m', 'mts'] },
  { arcaCode: 3, singular: 'm²', plural: 'm²', aliases: ['m2', 'metro cuadrado', 'metros cuadrados'] },
  { arcaCode: 9, singular: 'docena', plural: 'docenas', aliases: [] },
  { arcaCode: 96, singular: 'pack', plural: 'packs', aliases: [] },
];

/** Los códigos de las comunes que la tabla de la E tiene como tales: todas menos la hora. */
export const EXPORT_COMMON_UNIT_CODES: readonly number[] = COMMON_UNITS.map(({ arcaCode }) => arcaCode).filter(
  (code) => code !== EXPORT_OTHER_UNIT_CODE,
);

const normalized = (text: string): string => text.trim().toLowerCase();

/** Las palabras con las que se la encuentra en una lista: todas sus formas. */
export const commonUnitKeywords = ({ singular, plural, aliases }: CommonUnit): string =>
  [...new Set([singular, plural, ...aliases])].join(' ');

/** La común que se escribió, en cualquiera de sus formas. */
export function findCommonUnit(text: string): CommonUnit | undefined {
  const wanted = normalized(text);

  return COMMON_UNITS.find(({ singular, plural, aliases }) => [singular, plural, ...aliases].includes(wanted));
}

/**
 * La unidad como va junto a una cantidad: el singular o el plural de una común concuerdan ("1 hora", "2 horas"). Lo
 * demás, también sus otras formas ("kilos"), sale como se escribió.
 */
export function unitForQuantity(unit: string, quantity: number): string {
  const common = findCommonUnit(unit);

  if (!common || ![common.singular, common.plural].includes(normalized(unit))) {
    return unit;
  }

  return quantity === 1 ? common.singular : common.plural;
}
