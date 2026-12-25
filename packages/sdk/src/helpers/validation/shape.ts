const CHECK_DIGIT_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;

/** Un CUIT o CUIL de 11 números, con su dígito verificador. */
export function isCuit(digits: string): boolean {
  if (!/^\d{11}$/.test(digits)) {
    return false;
  }

  const sum = CHECK_DIGIT_WEIGHTS.reduce((total, weight, index) => total + weight * Number(digits[index]), 0);

  // Si la cuenta da 10, ARCA no asigna ese número: ningún dígito lo cumple.
  return (11 - (sum % 11)) % 11 === Number(digits[10]);
}

/** `AAAA-MM-DD`, de un día que existe. */
export function isDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);

  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
