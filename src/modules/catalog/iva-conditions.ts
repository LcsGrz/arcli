import type { VoucherLetter } from './voucher-kind.types';
import type { BillingIvaCondition } from './voucher-values';

/**
 * Condiciones IVA del receptor admitidas por letra, segun la tabla del manual (WSFEv1 v4.8, p. 203), que marca
 * consumidor final en B, C y 49. ARCA rechaza las demas combinaciones con el error 10243. `bun run test:arca` la compara
 * con la de FEParamGetCondicionIvaReceptor de testing, que trae consumidor final solo como "C/49" aunque aprueba la B.
 */
const IVA_CONDITIONS_BY_LETTER: Record<VoucherLetter, readonly BillingIvaCondition[]> = {
  a: [
    'responsable-inscripto',
    'responsable-monotributo',
    'monotributista-social',
    'monotributo-trabajador-independiente-promovido',
  ],
  b: [
    'sujeto-exento',
    'consumidor-final',
    'sujeto-no-categorizado',
    'proveedor-del-exterior',
    'cliente-del-exterior',
    'iva-liberado',
    'iva-no-alcanzado',
  ],
  c: [
    'responsable-inscripto',
    'responsable-monotributo',
    'monotributista-social',
    'monotributo-trabajador-independiente-promovido',
    'sujeto-exento',
    'consumidor-final',
    'sujeto-no-categorizado',
    'proveedor-del-exterior',
    'cliente-del-exterior',
    'iva-liberado',
    'iva-no-alcanzado',
  ],
};

export function listAllowedIvaConditions(letter: VoucherLetter): readonly BillingIvaCondition[] {
  return IVA_CONDITIONS_BY_LETTER[letter];
}
