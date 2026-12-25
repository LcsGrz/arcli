import { describe, expect, it } from 'vitest';

import { pdfDescriptionError } from '../pdf-description';

/*
 * La pregunta de la descripción del asistente: lo que escribe la persona pasa si entra en los 200 caracteres del
 * flag. Los espacios de los costados no cuentan (se recortan al guardar).
 */

describe('pdfDescriptionError', () => {
  it('200 caracteres pasan', () => {
    expect(pdfDescriptionError('a'.repeat(200))).toBeUndefined();
  });

  it('201 no, y el error dice el máximo', () => {
    expect(pdfDescriptionError('a'.repeat(201))).toBe('La descripción puede tener hasta 200 caracteres.');
  });

  it('los espacios de los costados no cuentan', () => {
    expect(pdfDescriptionError(`  ${'a'.repeat(200)}  `)).toBeUndefined();
  });
});
