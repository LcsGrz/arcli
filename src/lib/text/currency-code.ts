/**
 * El motivo de un código de moneda de otro largo, o `undefined`: el ISO (`USD`) y el de ARCA (`DOL`, `060`) tienen 3
 * caracteres. Si el código existe, lo dice la tabla de ARCA.
 */
export function currencyCodeLengthReason(code: string): string | undefined {
  return code.length === 3 ? undefined : 'tiene que tener 3 caracteres';
}
