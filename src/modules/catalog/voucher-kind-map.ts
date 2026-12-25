import type { VoucherFamily, VoucherKindDefinition, VoucherLetter, VoucherShortcut } from './voucher-kind.types';
import type { FacturaA } from './voucher-values';

export const VOUCHER_KIND_MAP: Record<VoucherShortcut, VoucherKindDefinition> = {
  fa: {
    arcaType: 1,
    displayName: 'Factura A',
    family: 'factura',
    isElectronicCredit: false,
    letter: 'a',
    shortcut: 'fa',
  },
  fb: {
    arcaType: 6,
    displayName: 'Factura B',
    family: 'factura',
    isElectronicCredit: false,
    letter: 'b',
    shortcut: 'fb',
  },
  fc: {
    arcaType: 11,
    displayName: 'Factura C',
    family: 'factura',
    isElectronicCredit: false,
    letter: 'c',
    shortcut: 'fc',
  },
  nca: {
    arcaType: 3,
    displayName: 'Nota de crédito A',
    family: 'nota-credito',
    isElectronicCredit: false,
    letter: 'a',
    shortcut: 'nca',
  },
  ncb: {
    arcaType: 8,
    displayName: 'Nota de crédito B',
    family: 'nota-credito',
    isElectronicCredit: false,
    letter: 'b',
    shortcut: 'ncb',
  },
  ncc: {
    arcaType: 13,
    displayName: 'Nota de crédito C',
    family: 'nota-credito',
    isElectronicCredit: false,
    letter: 'c',
    shortcut: 'ncc',
  },
  nda: {
    arcaType: 2,
    displayName: 'Nota de débito A',
    family: 'nota-debito',
    isElectronicCredit: false,
    letter: 'a',
    shortcut: 'nda',
  },
  ndb: {
    arcaType: 7,
    displayName: 'Nota de débito B',
    family: 'nota-debito',
    isElectronicCredit: false,
    letter: 'b',
    shortcut: 'ndb',
  },
  ndc: {
    arcaType: 12,
    displayName: 'Nota de débito C',
    family: 'nota-debito',
    isElectronicCredit: false,
    letter: 'c',
    shortcut: 'ndc',
  },
  fcea: {
    arcaType: 201,
    displayName: 'Factura de crédito electrónica A',
    family: 'factura-credito-electronica',
    isElectronicCredit: true,
    letter: 'a',
    shortcut: 'fcea',
  },
  fceb: {
    arcaType: 206,
    displayName: 'Factura de crédito electrónica B',
    family: 'factura-credito-electronica',
    isElectronicCredit: true,
    letter: 'b',
    shortcut: 'fceb',
  },
  fcec: {
    arcaType: 211,
    displayName: 'Factura de crédito electrónica C',
    family: 'factura-credito-electronica',
    isElectronicCredit: true,
    letter: 'c',
    shortcut: 'fcec',
  },
  ncea: {
    arcaType: 203,
    displayName: 'Nota de crédito electrónica A',
    family: 'nota-credito-electronica',
    isElectronicCredit: true,
    letter: 'a',
    shortcut: 'ncea',
  },
  nceb: {
    arcaType: 208,
    displayName: 'Nota de crédito electrónica B',
    family: 'nota-credito-electronica',
    isElectronicCredit: true,
    letter: 'b',
    shortcut: 'nceb',
  },
  ncec: {
    arcaType: 213,
    displayName: 'Nota de crédito electrónica C',
    family: 'nota-credito-electronica',
    isElectronicCredit: true,
    letter: 'c',
    shortcut: 'ncec',
  },
  ndea: {
    arcaType: 202,
    displayName: 'Nota de débito electrónica A',
    family: 'nota-debito-electronica',
    isElectronicCredit: true,
    letter: 'a',
    shortcut: 'ndea',
  },
  ndeb: {
    arcaType: 207,
    displayName: 'Nota de débito electrónica B',
    family: 'nota-debito-electronica',
    isElectronicCredit: true,
    letter: 'b',
    shortcut: 'ndeb',
  },
  ndec: {
    arcaType: 212,
    displayName: 'Nota de débito electrónica C',
    family: 'nota-debito-electronica',
    isElectronicCredit: true,
    letter: 'c',
    shortcut: 'ndec',
  },
  ra: {
    arcaType: 4,
    displayName: 'Recibo A',
    family: 'recibo',
    isElectronicCredit: false,
    letter: 'a',
    shortcut: 'ra',
  },
  rb: {
    arcaType: 9,
    displayName: 'Recibo B',
    family: 'recibo',
    isElectronicCredit: false,
    letter: 'b',
    shortcut: 'rb',
  },
  rc: {
    arcaType: 15,
    displayName: 'Recibo C',
    family: 'recibo',
    isElectronicCredit: false,
    letter: 'c',
    shortcut: 'rc',
  },
};

/**
 * Los A de quien emite "operación sujeta a retención": el mismo comprobante con otro código, que ARCA numera aparte
 * (RG 5762/2025, art. 10; "Tipos de Comprobantes" de ARCA, 51 a 54). Se piden con el atajo de siempre: cuál sale lo dice
 * `emisor.facturaA` o, en una nota sobre un comprobante, su asociado. La FCE A no tiene uno propio.
 */
const WITHHELD_KINDS: Partial<Record<VoucherShortcut, VoucherKindDefinition>> = {
  fa: { ...VOUCHER_KIND_MAP.fa, arcaType: 51, displayName: 'Factura A sujeta a retención' },
  nca: { ...VOUCHER_KIND_MAP.nca, arcaType: 53, displayName: 'Nota de crédito A sujeta a retención' },
  nda: { ...VOUCHER_KIND_MAP.nda, arcaType: 52, displayName: 'Nota de débito A sujeta a retención' },
  ra: { ...VOUCHER_KIND_MAP.ra, arcaType: 54, displayName: 'Recibo A sujeto a retención' },
};

export const VOUCHER_SHORTCUTS = Object.freeze(Object.keys(VOUCHER_KIND_MAP) as VoucherShortcut[]);
const ALL_KINDS: readonly VoucherKindDefinition[] = [
  ...Object.values(VOUCHER_KIND_MAP),
  ...Object.values(WITHHELD_KINDS),
];
export const VOUCHER_FAMILIES = Object.freeze(
  Array.from(new Set(VOUCHER_SHORTCUTS.map((shortcut) => VOUCHER_KIND_MAP[shortcut].family))),
) as readonly VoucherFamily[];
export const VOUCHER_LETTERS = Object.freeze(['a', 'b', 'c'] as const);

export function getVoucherKindByShortcut(shortcut: string): VoucherKindDefinition | null {
  return VOUCHER_KIND_MAP[shortcut as VoucherShortcut] ?? null;
}

export function getVoucherKindByFamilyAndLetter(
  family: VoucherFamily,
  letter: VoucherLetter,
): VoucherKindDefinition | null {
  return (
    VOUCHER_SHORTCUTS.map((shortcut) => VOUCHER_KIND_MAP[shortcut]).find(
      (definition) => definition.family === family && definition.letter === letter,
    ) ?? null
  );
}

/** Las letras que tiene una familia: A, B y C (la E de exportacion va aparte, por WSFEX). */
export function getVoucherFamilyLetters(family: VoucherFamily): readonly VoucherLetter[] {
  return VOUCHER_LETTERS.filter((letter) => getVoucherKindByFamilyAndLetter(family, letter));
}

export function getVoucherKindByArcaType(arcaType: number): VoucherKindDefinition | null {
  return ALL_KINDS.find((definition) => definition.arcaType === arcaType) ?? null;
}

/** Los comprobantes que se piden con un atajo: el de siempre y, en los A, el sujeto a retención. */
export function voucherKindsOf(shortcut: string | undefined): readonly VoucherKindDefinition[] {
  return ALL_KINDS.filter((definition) => definition.shortcut === shortcut);
}

/** El que sale con un atajo según `emisor.facturaA`. */
export function issuedVoucherKind(shortcut: VoucherShortcut, facturaA: FacturaA | undefined): VoucherKindDefinition {
  return (facturaA === 'sujeta-a-retencion' && WITHHELD_KINDS[shortcut]) || VOUCHER_KIND_MAP[shortcut];
}

/** Un A "operación sujeta a retención". */
export function isWithheld(kind: null | Pick<VoucherKindDefinition, 'arcaType' | 'shortcut'> | undefined): boolean {
  return kind ? WITHHELD_KINDS[kind.shortcut]?.arcaType === kind.arcaType : false;
}

/** El mismo atajo, sujeto a retención o no como `reference`; el que está, si no tiene los dos. */
export function likeWithheld(
  kind: VoucherKindDefinition,
  reference: null | VoucherKindDefinition,
): VoucherKindDefinition {
  return voucherKindsOf(kind.shortcut).find((one) => isWithheld(one) === isWithheld(reference)) ?? kind;
}

/**
 * Si el atajo no alcanza para decir cuál es: un sujeto a retención, siempre; un A común, solo si `emisor.facturaA` está
 * configurada, porque ahí `fa` puede ser cualquiera de los dos.
 */
export function isAmbiguousShortcut(arcaType: number, facturaA?: FacturaA): boolean {
  const kind = getVoucherKindByArcaType(arcaType);

  return isWithheld(kind) || (facturaA !== undefined && voucherKindsOf(kind?.shortcut).length > 1);
}

/** El mismo atajo: 1 y 51 son los dos `fa`. */
export function haveSameShortcut(left: number, right: number): boolean {
  return (
    left === right || (getVoucherKindByArcaType(left)?.shortcut ?? left) === getVoucherKindByArcaType(right)?.shortcut
  );
}

/*
 * Qué es cada comprobante, en un solo lugar: no compares `family` ni `letter` a mano. Reciben un comprobante o nada
 * (un estado del asistente sin elegir todavía) y, sin comprobante, responden que no. `voucher-families.test.ts`
 * clasifica cada familia: una familia nueva tiene que pasar por el `switch` de `noteSide`.
 */
type VoucherKindLike = Pick<VoucherKindDefinition, 'family'> | null | undefined;

export type NoteSide = 'credito' | 'debito';

/** De qué lado es una nota, común o FCE; `undefined` si no es nota. */
export function noteSide(kind: VoucherKindLike): NoteSide | undefined {
  if (!kind) {
    return undefined;
  }

  switch (kind.family) {
    case 'nota-credito':
    case 'nota-credito-electronica':
      return 'credito';
    case 'nota-debito':
    case 'nota-debito-electronica':
      return 'debito';
    case 'factura':
    case 'factura-credito-electronica':
    case 'recibo':
      return undefined;
  }
}

/** Nota de crédito o de débito, común o FCE: ajusta un comprobante asociado. */
export function isNote(kind: VoucherKindLike): boolean {
  return noteSide(kind) !== undefined;
}

export function isReceipt(kind: VoucherKindLike): boolean {
  return kind?.family === 'recibo';
}

/** La factura FCE, sin sus notas (que también son `isElectronicCredit`). */
export function isFceInvoice(kind: VoucherKindLike): boolean {
  return kind?.family === 'factura-credito-electronica';
}

/** A y B discriminan IVA; la C no informa IVA (10071) ni exento o no gravado (10043, 10044), WSFEv1 v4.7. */
export function discriminatesIva(letter: VoucherLetter): boolean {
  return letter !== 'c';
}
