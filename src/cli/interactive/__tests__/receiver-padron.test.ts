import { describe, expect, it, vi } from 'vitest';

import { askDocumentNumber, askReceiverIvaCondition } from '../receiver-padron';
import type { InteractiveSession } from '../session';

import { createScript, rejecting } from './script';

let script = createScript([]);

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
}));

// REV-65: una condicion recordada que la letra ya no admite no queda marcada; arranca en la de la config.
describe('askReceiverIvaCondition', () => {
  const session = { runtime: { config: { consultarPadron: false } } } as unknown as InteractiveSession;

  it('lo elegido antes arranca marcado si la letra lo admite', async () => {
    script = createScript([[/Condición frente al IVA/, 'Responsable monotributo']]);

    await askReceiverIvaCondition(session, {}, 'a', 'responsable-inscripto', 'responsable-monotributo');

    expect(script.chooseStep.mock.calls[0]?.[2]).toBe('responsable-monotributo');
  });

  it('si la letra ya no lo admite, arranca en la de la config', async () => {
    script = createScript([[/Condición frente al IVA/, 'Responsable inscripto']]);

    await askReceiverIvaCondition(session, {}, 'a', 'responsable-inscripto', 'consumidor-final');

    expect(script.chooseStep.mock.calls[0]?.[2]).toBe('responsable-inscripto');
  });
});

// El error de un CUIT o CUIL mal escrito es una sola oración, sin doble sujeto ("El CUIL el dígito…").
describe('askDocumentNumber', () => {
  it.each([
    [
      'cuil',
      /CUIL del receptor/,
      '20123456786',
      '20123456780',
      /^El CUIL no es válido: el dígito verificador no coincide; revisá que esté bien escrito\.$/,
    ],
    [
      'cuit',
      /CUIT del receptor/,
      '20333333334',
      '20333333335',
      /^El CUIT no es válido: el dígito verificador no coincide; revisá que esté bien escrito\.$/,
    ],
  ] as const)('un %s con el dígito verificador mal', async (documentType, prompt, valid, wrong, exact) => {
    script = createScript([[prompt, rejecting(valid, [wrong, exact])]]);

    await expect(askDocumentNumber(documentType)).resolves.toBe(valid);
  });

  it('un CUIL corto', async () => {
    script = createScript([
      [
        /CUIL del receptor/,
        rejecting('20123456786', ['20123', /^El CUIL no es válido: debe tener 11 dígitos, con o sin guiones\.$/]),
      ],
    ]);

    await expect(askDocumentNumber('cuil')).resolves.toBe('20123456786');
  });
});
