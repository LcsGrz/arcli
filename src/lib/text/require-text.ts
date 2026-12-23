import { InputValidationError } from '../errors/app-error';

/** Un texto obligatorio, sin espacios de más; vacío o sin escribir, el error dice con qué flag va. */
export function requireText(value: string | undefined, description: string, flag: string): string {
  const trimmed = value?.trim();

  if (!trimmed) {
    throw new InputValidationError(`Falta ${description}. Usá ${flag}.`);
  }

  return trimmed;
}
